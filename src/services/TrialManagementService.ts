import { Pool } from 'pg';
import axios from 'axios';
import { TrialCustomer, TrialStatus } from '../models/TrialCustomer.ts';
import type { CreateTrialCustomerData, TrialCustomerAttributes } from '../models/TrialCustomer.ts';
import { logger } from '../utils/logger.ts';
import { connectMongo } from '../config/mongo.ts';
import { EmailService } from './EmailService.ts';

export class TrialManagementService {
  private trialCustomer: TrialCustomer;
  private omsBackendUrl: string;

  constructor(db: Pool) {
    this.trialCustomer = new TrialCustomer(db);
    this.omsBackendUrl = String(process.env.OMS_BACKEND_URL || 'http://localhost:3003');
  }

  async createTrialCustomer(data: CreateTrialCustomerData): Promise<TrialCustomerAttributes> {
    try {
      logger.info('Creating trial customer', { customerId: data.customerId, orderId: data.orderId });
      
      const trialCustomer = await this.trialCustomer.create(data);
      
      // Publish event to OMS Backend (for audit logging)
      await this.publishTrialCreated({
        trialCustomerId: trialCustomer.id,
        customerId: data.customerId,
        orderId: data.orderId ?? '',
        trialStartDate: trialCustomer.trialStartDate.toISOString(),
        trialEndDate: trialCustomer.trialEndDate.toISOString(),
      });

      logger.info(`Trial customer created: ${trialCustomer.id}`);

      // Send welcome email immediately (best effort)
      try {
        logger.info('Attempting welcome email send', {
          to: trialCustomer.email,
          smtpHost: process.env.SMTP_HOST,
          smtpPort: process.env.SMTP_PORT,
          smtpSecure: process.env.SMTP_SECURE,
          from: process.env.SMTP_FROM,
        });
        await this.sendWelcomeEmail(trialCustomer);
        logger.info('Welcome email send attempted');
      } catch (e) {
        logger.warn('Welcome email failed:', e as any);
      }
      return trialCustomer;
    } catch (error) {
      logger.error('Failed to create trial customer:', error);
      throw error;
    }
  }

  async getTrialById(id: string): Promise<TrialCustomerAttributes | null> {
    return await this.trialCustomer.findById(id);
  }

  async getTrialByCustomerId(customerId: string): Promise<TrialCustomerAttributes | null> {
    return await this.trialCustomer.findByCustomerId(customerId);
  }

  async getTrialsByStatus(status: TrialStatus): Promise<TrialCustomerAttributes[]> {
    return await this.trialCustomer.findByStatus(status);
  }

  async getExpiringTrials(): Promise<TrialCustomerAttributes[]> {
    return await this.trialCustomer.findExpiringTrials();
  }

  async updateDaysRemaining(): Promise<void> {
    try {
      logger.info('Updating trial days remaining');
      await this.trialCustomer.updateDaysRemaining();
      
      // Check for newly expired trials and publish events
      const expiredTrials = await this.trialCustomer.findByStatus(TrialStatus.EXPIRED);
      for (const trial of expiredTrials) {
        await this.publishTrialExpired({
          trialCustomerId: trial.id,
          customerId: trial.customerId,
          orderId: trial.orderId,
          expiredAt: new Date().toISOString(),
        });
      }
      
      logger.info('Trial days remaining updated successfully');
    } catch (error) {
      logger.error('Failed to update trial days remaining:', error);
      throw error;
    }
  }

  async expireTrial(trialCustomerId: string): Promise<void> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        throw new Error('Trial customer not found');
      }

      await this.trialCustomer.update(trialCustomerId, {
        status: TrialStatus.EXPIRED,
        daysRemaining: 0,
      });

      // Publish expiry event
      await this.publishTrialExpired({
        trialCustomerId: trial.id,
        customerId: trial.customerId,
        orderId: trial.orderId,
        expiredAt: new Date().toISOString(),
      });

      logger.info(`Trial expired: ${trialCustomerId}`);
    } catch (error) {
      logger.error('Failed to expire trial:', error);
      throw error;
    }
  }

  async convertTrial(trialCustomerId: string, planId: string): Promise<void> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        throw new Error('Trial customer not found');
      }

      await this.trialCustomer.update(trialCustomerId, {
        status: TrialStatus.CONVERTED,
        convertedAt: new Date(),
        convertedPlanId: planId,
      });

      // Publish conversion event
      await this.publishTrialConverted({
        trialCustomerId: trial.id,
        customerId: trial.customerId,
        orderId: trial.orderId,
        convertedAt: new Date().toISOString(),
        planId,
      });

      logger.info(`Trial converted: ${trialCustomerId} to plan: ${planId}`);
    } catch (error) {
      logger.error('Failed to convert trial:', error);
      throw error;
    }
  }

  async cancelTrial(trialCustomerId: string, reason: string): Promise<void> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        throw new Error('Trial customer not found');
      }

      await this.trialCustomer.update(trialCustomerId, {
        status: TrialStatus.CANCELLED,
        cancellationReason: reason,
      });

      logger.info(`Trial cancelled: ${trialCustomerId}, reason: ${reason}`);
    } catch (error) {
      logger.error('Failed to cancel trial:', error);
      throw error;
    }
  }

  async getTrialAnalytics(): Promise<{
    totalTrials: number;
    activeTrials: number;
    convertedTrials: number;
    expiredTrials: number;
    conversionRate: string;
    target: string;
  }> {
    const analytics = await this.trialCustomer.getAnalytics();
    return {
      ...analytics,
      target: '70%'
    };
  }

  private async publishTrialCreated(data: {
    trialCustomerId: string;
    customerId: string;
    orderId: string;
    trialStartDate: string;
    trialEndDate: string;
  }): Promise<void> {
    try {
      await axios.post(`${this.omsBackendUrl}/api/internal/events/trial-created`, data, {
        timeout: 5000,
        headers: { 'Content-Type': 'application/json' }
      });
    } catch (error) {
      logger.warn('Failed to publish trial created event:', error);
      // Don't throw - this is not critical
    }
  }

  private async publishTrialExpired(data: {
    trialCustomerId: string;
    customerId: string;
    orderId: string;
    expiredAt: string;
  }): Promise<void> {
    try {
      await axios.post(`${this.omsBackendUrl}/api/internal/events/trial-expired`, data, {
        timeout: 5000,
        headers: { 'Content-Type': 'application/json' }
      });
    } catch (error) {
      logger.warn('Failed to publish trial expired event:', error);
      // Don't throw - this is not critical
    }
  }

  private async publishTrialConverted(data: {
    trialCustomerId: string;
    customerId: string;
    orderId: string;
    convertedAt: string;
    planId: string;
  }): Promise<void> {
    try {
      await axios.post(`${this.omsBackendUrl}/api/internal/events/trial-converted`, data, {
        timeout: 5000,
        headers: { 'Content-Type': 'application/json' }
      });
    } catch (error) {
      logger.warn('Failed to publish trial converted event:', error);
      // Don't throw - this is not critical
    }
  }

  private async sendWelcomeEmail(trial: TrialCustomerAttributes): Promise<void> {
    logger.info('sendWelcomeEmail: start', { trialId: trial.id, to: trial.email });
    const { templates } = await connectMongo();
    const tpl = await templates.findOne({ key: 'trial_welcome', channel: 'email' });
    if (!tpl) {
      logger.warn('Welcome template not found: trial_welcome');
      return;
    }
    logger.info('sendWelcomeEmail: template loaded');
    const emailService = new EmailService();

    const subject = String(tpl.subject || 'Welcome to your trial');
    const html = String(tpl.html || '');
    const text = String(tpl.text || '');

    const replaceTokens = (s: string) => s
      .replace(/\{\{name\}\}/g, String((trial as any).metadata?.name || 'Customer'))
      .replace(/\{\{trialEndDate\}\}/g, new Date(trial.trialEndDate).toISOString().slice(0,10))
      .replace(/\{\{conversionUrl\}\}/g, `https://portal.isp.com/convert/${trial.id}`);

    await emailService.sendEmail({
      to: trial.email,
      subject: replaceTokens(subject),
      html: html ? replaceTokens(html) : undefined,
      text: text ? replaceTokens(text) : undefined,
    });
    logger.info('sendWelcomeEmail: sendEmail call completed');
  }

  // Public trigger for testing SMTP/template delivery
  async sendWelcomeEmailPublic(trialCustomerId: string): Promise<void> {
    logger.info('sendWelcomeEmailPublic: invoked', { trialCustomerId });
    const trial = await this.trialCustomer.findById(trialCustomerId);
    if (!trial) {
      throw new Error('Trial customer not found');
    }
    await this.sendWelcomeEmail(trial);
  }
}
