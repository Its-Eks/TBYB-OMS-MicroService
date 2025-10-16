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
  private db: Pool;

  constructor(db: Pool) {
    this.db = db;
    this.trialCustomer = new TrialCustomer(db);
    this.omsBackendUrl = String(process.env.OMS_BACKEND_URL || 'http://localhost:3003');
  }

  async createTrialCustomer(data: CreateTrialCustomerData): Promise<TrialCustomerAttributes> {
    try {
      console.log('Creating trial customer', { customerId: data.customerId, orderId: data.orderId });
      
      const trialCustomer = await this.trialCustomer.create(data);
      
      // Publish event to OMS Backend (for audit logging)
      await this.publishTrialCreated({
        trialCustomerId: trialCustomer.id,
        customerId: data.customerId,
        orderId: data.orderId ?? '',
        trialStartDate: trialCustomer.trialStartDate.toISOString(),
        trialEndDate: trialCustomer.trialEndDate.toISOString(),
      });

      console.log(`Trial customer created: ${trialCustomer.id}`);

      // Send onboarding email sequence (best effort)
      try {
        console.log('Attempting onboarding email sequence', {
          to: trialCustomer.email,
          smtpHost: process.env.SMTP_HOST,
          smtpPort: process.env.SMTP_PORT,
          smtpSecure: process.env.SMTP_SECURE,
          from: process.env.SMTP_FROM,
        });
        
        // Send welcome email immediately
        await this.sendWelcomeEmail(trialCustomer);
        console.log('Welcome email sent');
        
        // Send setup guide email after 5 minutes (in production)
        // For testing, we'll send it immediately
        setTimeout(async () => {
          try {
            await this.sendSetupGuideEmail(trialCustomer);
            console.log('Setup guide email sent');
          } catch (e) {
            logger.warn('Setup guide email failed:', e as any);
          }
        }, 1000); // 1 second delay for testing
        
      } catch (e) {
        logger.warn('Onboarding email sequence failed:', e as any);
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

  async getTrialByOrderId(orderId: string): Promise<TrialCustomerAttributes | null> {
    return await this.trialCustomer.findByOrderId(orderId);
  }

  async getTrialsByStatus(status: TrialStatus): Promise<TrialCustomerAttributes[]> {
    return await this.trialCustomer.findByStatus(status);
  }

  async getExpiringTrials(): Promise<TrialCustomerAttributes[]> {
    return await this.trialCustomer.findExpiringTrials();
  }

  async updateDaysRemaining(): Promise<void> {
    try {
      console.log('Updating trial days remaining');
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
      
      console.log('Trial days remaining updated successfully');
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

      console.log(`Trial expired: ${trialCustomerId}`);
    } catch (error) {
      logger.error('Failed to expire trial:', error);
      throw error;
    }
  }

  async updateTrialStatus(trialCustomerId: string, newStatus: string): Promise<void> {
    try {
      console.log(`Updating trial status: ${trialCustomerId} → ${newStatus}`);
      
      await this.trialCustomer.update(trialCustomerId, {
        status: newStatus as any,
        updatedAt: new Date()
      });
      
      console.log(`Trial ${trialCustomerId} status updated to ${newStatus}`);
    } catch (error) {
      logger.error('Failed to update trial status:', error);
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

      console.log(`Trial converted: ${trialCustomerId} to plan: ${planId}`);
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

      console.log(`Trial cancelled: ${trialCustomerId}, reason: ${reason}`);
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
    console.log('sendWelcomeEmail: start', { trialId: trial.id, to: trial.email });
    const { templates } = await connectMongo();
    const tpl = await templates.findOne({ key: 'trial_welcome', channel: 'email' });
    if (!tpl) {
      logger.warn('Welcome template not found: trial_welcome');
      return;
    }
    console.log('sendWelcomeEmail: template loaded');
    const emailService = new EmailService();

    const subject = String(tpl.subject || 'Welcome to your trial');
    const html = String(tpl.html || '');
    const text = String(tpl.text || '');

    const replaceTokens = (s: string) => s
      .replace(/\{\{name\}\}/g, String((trial as any).metadata?.name || (trial as any).metadata?.customer_name || 'Customer'))
      .replace(/\{\{trialEndDate\}\}/g, new Date(trial.trialEndDate).toISOString().slice(0,10))
      .replace(/\{\{conversionUrl\}\}/g, `https://portal.isp.com/convert/${trial.id}`)
      .replace(/\{\{supportPhone\}\}/g, process.env.SUPPORT_PHONE || '+27 11 123 4567')
      .replace(/\{\{supportEmail\}\}/g, process.env.SUPPORT_EMAIL || 'support@xnext.co.za')
      .replace(/\{\{companyName\}\}/g, process.env.COMPANY_NAME || 'XNEXT ISP')
      .replace(/\{\{orderNumber\}\}/g, String((trial as any).order_id || trial.id))
      .replace(/\{\{serviceAddress\}\}/g, String((trial as any).metadata?.service_address || 'Your Address'))
      .replace(/\{\{packageName\}\}/g, String((trial as any).metadata?.package_name || 'Fiber Internet Package'));

    await emailService.sendEmail({
      to: trial.email,
      subject: replaceTokens(subject),
      html: html ? replaceTokens(html) : undefined,
      text: text ? replaceTokens(text) : undefined,
    });
    console.log('sendWelcomeEmail: sendEmail call completed');
  }

  // Public trigger for testing SMTP/template delivery
  async sendWelcomeEmailPublic(trialCustomerId: string): Promise<void> {
    console.log('sendWelcomeEmailPublic: invoked', { trialCustomerId });
    const trial = await this.trialCustomer.findById(trialCustomerId);
    if (!trial) {
      throw new Error('Trial customer not found');
    }
    await this.sendWelcomeEmail(trial);
  }

  private async sendSetupGuideEmail(trial: TrialCustomerAttributes): Promise<void> {
    console.log('sendSetupGuideEmail: start', { trialId: trial.id, to: trial.email });
    const { templates } = await connectMongo();
    const tpl = await templates.findOne({ key: 'trial_setup_guide', channel: 'email' });
    if (!tpl) {
      logger.warn('Setup guide template not found: trial_setup_guide');
      return;
    }
    console.log('sendSetupGuideEmail: template loaded');
    const emailService = new EmailService();

    const subject = String(tpl.subject || 'Getting started with your fiber connection');
    const html = String(tpl.html || '');
    const text = String(tpl.text || '');

    const replaceTokens = (s: string) => s
      .replace(/\{\{name\}\}/g, String((trial as any).metadata?.name || (trial as any).metadata?.customer_name || 'Customer'))
      .replace(/\{\{trialEndDate\}\}/g, new Date(trial.trialEndDate).toISOString().slice(0,10))
      .replace(/\{\{conversionUrl\}\}/g, `https://portal.isp.com/convert/${trial.id}`)
      .replace(/\{\{supportPhone\}\}/g, process.env.SUPPORT_PHONE || '+27 11 123 4567')
      .replace(/\{\{supportEmail\}\}/g, process.env.SUPPORT_EMAIL || 'support@xnext.co.za')
      .replace(/\{\{companyName\}\}/g, process.env.COMPANY_NAME || 'XNEXT ISP')
      .replace(/\{\{orderNumber\}\}/g, String((trial as any).order_id || trial.id))
      .replace(/\{\{serviceAddress\}\}/g, String((trial as any).metadata?.service_address || 'Your Address'))
      .replace(/\{\{packageName\}\}/g, String((trial as any).metadata?.package_name || 'Fiber Internet Package'));

    await emailService.sendEmail({
      to: trial.email,
      subject: replaceTokens(subject),
      html: html ? replaceTokens(html) : undefined,
      text: text ? replaceTokens(text) : undefined,
    });
    console.log('sendSetupGuideEmail: sendEmail call completed');
  }

  // Workflow stage email methods
  async sendInstallationScheduledEmail(trialCustomerId: string, installationData: {
    installationDate: string;
    installationTime: string;
    technicianName: string;
    technicianPhone: string;
  }): Promise<void> {
    console.log('sendInstallationScheduledEmail: start', { trialCustomerId, installationData });
    const trial = await this.trialCustomer.findById(trialCustomerId);
    if (!trial) {
      throw new Error('Trial customer not found');
    }

    const { templates } = await connectMongo();
    const tpl = await templates.findOne({ key: 'installation_scheduled', channel: 'email' });
    if (!tpl) {
      logger.warn('Installation scheduled template not found');
      return;
    }

    const emailService = new EmailService();
    const subject = String(tpl.subject || 'Installation scheduled');
    const html = String(tpl.html || '');
    const text = String(tpl.text || '');

    const replaceTokens = (s: string) => s
      .replace(/\{\{name\}\}/g, String((trial as any).metadata?.name || (trial as any).metadata?.customer_name || 'Customer'))
      .replace(/\{\{installationDate\}\}/g, installationData.installationDate)
      .replace(/\{\{installationTime\}\}/g, installationData.installationTime)
      .replace(/\{\{technicianName\}\}/g, installationData.technicianName)
      .replace(/\{\{technicianPhone\}\}/g, installationData.technicianPhone)
      .replace(/\{\{serviceAddress\}\}/g, String((trial as any).metadata?.service_address || 'Your Address'))
      .replace(/\{\{supportPhone\}\}/g, process.env.SUPPORT_PHONE || '+27 11 123 4567')
      .replace(/\{\{companyName\}\}/g, process.env.COMPANY_NAME || 'XNEXT ISP');

    await emailService.sendEmail({
      to: trial.email,
      subject: replaceTokens(subject),
      html: html ? replaceTokens(html) : undefined,
      text: text ? replaceTokens(text) : undefined,
    });
    console.log('sendInstallationScheduledEmail: completed');
  }

  async sendInstallationCompletedEmail(trialCustomerId: string, connectionData: {
    wifiNetwork: string;
    wifiPassword: string;
  }): Promise<void> {
    console.log('sendInstallationCompletedEmail: start', { trialCustomerId, connectionData });
    const trial = await this.trialCustomer.findById(trialCustomerId);
    if (!trial) {
      throw new Error('Trial customer not found');
    }

    const { templates } = await connectMongo();
    const tpl = await templates.findOne({ key: 'installation_completed', channel: 'email' });
    if (!tpl) {
      logger.warn('Installation completed template not found');
      return;
    }

    const emailService = new EmailService();
    const subject = String(tpl.subject || 'Installation complete');
    const html = String(tpl.html || '');
    const text = String(tpl.text || '');

    const replaceTokens = (s: string) => s
      .replace(/\{\{name\}\}/g, String((trial as any).metadata?.name || (trial as any).metadata?.customer_name || 'Customer'))
      .replace(/\{\{wifiNetwork\}\}/g, connectionData.wifiNetwork)
      .replace(/\{\{wifiPassword\}\}/g, connectionData.wifiPassword)
      .replace(/\{\{packageName\}\}/g, String((trial as any).metadata?.package_name || 'Fiber Internet Package'))
      .replace(/\{\{trialEndDate\}\}/g, new Date(trial.trialEndDate).toISOString().slice(0,10))
      .replace(/\{\{conversionUrl\}\}/g, `https://portal.isp.com/convert/${trial.id}`)
      .replace(/\{\{supportPhone\}\}/g, process.env.SUPPORT_PHONE || '+27 11 123 4567')
      .replace(/\{\{companyName\}\}/g, process.env.COMPANY_NAME || 'XNEXT ISP');

    await emailService.sendEmail({
      to: trial.email,
      subject: replaceTokens(subject),
      html: html ? replaceTokens(html) : undefined,
      text: text ? replaceTokens(text) : undefined,
    });
    console.log('sendInstallationCompletedEmail: completed');
  }

  // Get campaign executions for a specific trial
  async getCampaignExecutionsByTrialId(trialId: string): Promise<any[]> {
    try {
      const result = await this.db.query(
        `SELECT * FROM campaign_executions
         WHERE trial_customer_id = $1
         ORDER BY created_at DESC`,
        [trialId]
      );
      return result.rows || [];
    } catch (error) {
      console.error('Failed to get campaign executions:', error);
      return [];
    }
  }

  // Update trial metadata
  async updateTrialMetadata(trialId: string, metadata: Record<string, unknown>): Promise<TrialCustomerAttributes> {
    try {
      const trial = await this.trialCustomer.updateMetadata(trialId, metadata);
      console.log(`Trial metadata updated for ${trialId}:`, metadata);
      return trial;
    } catch (error) {
      console.error('Failed to update trial metadata:', error);
      throw error;
    }
  }
}
