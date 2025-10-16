import { Pool } from 'pg';
import axios from 'axios';
import { TrialCustomer, TrialStatus } from '../models/TrialCustomer.ts';
import { CampaignExecution, CampaignDay, CampaignStatus } from '../models/Campaign.ts';
import { logger } from '../utils/logger.ts';
import { connectMongo, getCampaignDays } from '../config/mongo.ts';
import { EmailService } from './EmailService.ts';

export interface CampaignConfig {
  day: CampaignDay;
  name: string;
  channels: string[];
  templateId: string;
}

export class CampaignEngine {
  private trialCustomer: TrialCustomer;
  private campaignExecution: CampaignExecution;
  private omsBackendUrl: string;
  private db: Pool;

  private campaigns: CampaignConfig[] = [];
  private emailService = new EmailService();

  constructor(db: Pool) {
    this.db = db;
    this.trialCustomer = new TrialCustomer(db);
    this.campaignExecution = new CampaignExecution(db);
    this.omsBackendUrl = process.env.OMS_BACKEND_URL || 'http://localhost:3000';
    // campaigns will be loaded dynamically from Mongo campaignDays
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.db.query('SELECT 1');
      return true;
    } catch (error) {
      console.error('Database connection test failed:', error);
      return false;
    }
  }

  async executeCampaignsForDay(campaignDay: CampaignDay): Promise<void> {
    try {
      console.log(`Executing campaigns for day ${campaignDay}`);

      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() - campaignDay);

      const startOfDay = new Date(targetDate);
      startOfDay.setHours(0, 0, 0, 0);
      
      const endOfDay = new Date(targetDate);
      endOfDay.setHours(23, 59, 59, 999);

      const eligibleTrials = await this.getEligibleTrialsForCampaign(campaignDay, startOfDay, endOfDay);

      // Ensure campaign configuration exists even if executeDailyCampaigns wasn't called
      let campaign = this.campaigns.find(c => c.day === campaignDay);
      if (!campaign) {
        const templateId = campaignDay === 1 ? 'trial_day1_onboarding' : 
                          campaignDay === 3 ? 'trial_day3_activation' :
                          campaignDay === 7 ? 'trial_day7_checkin' : 
                          campaignDay === 14 ? 'trial_day14_value' : 
                          campaignDay === 21 ? 'trial_day21_decision' : 
                          'trial_day28_final';
        campaign = { day: campaignDay, name: `Day ${campaignDay} Campaign`, channels: ['email'], templateId } as CampaignConfig;
        logger.warn(`Campaign config was empty; built default config for day ${campaignDay}`);
      }

      console.log(`Eligible trials for day ${campaignDay}: ${eligibleTrials.length}`);
      if (eligibleTrials.length > 0) {
        const sample = eligibleTrials.slice(0, 5).map((t: any) => ({ id: t.id, email: t.email, status: t.status, days_remaining: t.days_remaining }));
        console.log(`Sample recipients for day ${campaignDay}: ${JSON.stringify(sample)}`);
      }

      let successCount = 0;
      let failureCount = 0;

      for (const trial of eligibleTrials) {
        try {
          await this.executeCampaign(trial, campaign);
          successCount++;
        } catch (error) {
          logger.error(`Failed to execute campaign for trial ${trial.id}:`, error);
          failureCount++;
        }
      }

      console.log(`Campaign execution completed for day ${campaignDay}: ${successCount} successful, ${failureCount} failed`);
    } catch (error) {
      logger.error(`Failed to execute campaigns for day ${campaignDay}:`, error);
      throw error;
    }
  }

  async executeDailyCampaigns(): Promise<void> {
    console.log('Starting daily campaign execution');

    try {
      // Load days from Mongo settings; default [7,14,21,28]
      const days = await getCampaignDays();
      // Build dynamic campaign configs per day
      this.campaigns = days.map((d) => ({
        day: d as any,
        name: `Day ${d} Campaign`,
        channels: ['email'],
        templateId: d === 1 ? 'trial_day1_onboarding' : 
                    d === 3 ? 'trial_day3_activation' :
                    d === 7 ? 'trial_day7_checkin' : 
                    d === 14 ? 'trial_day14_value' : 
                    d === 21 ? 'trial_day21_decision' : 
                    'trial_day28_final'
      }));

      for (const d of days) {
        await this.executeCampaignsForDay(d as any);
      }

      console.log('Daily campaign execution completed');
    } catch (error) {
      logger.error('Daily campaign execution failed:', error);
      throw error;
    }
  }

  private async getEligibleTrialsForCampaign(
    campaignDay: CampaignDay, 
    startOfDay: Date, 
    endOfDay: Date
  ): Promise<any[]> {
    const testMode = String(process.env.CAMPAIGN_TEST_MODE || 'false') === 'true';
    let result;
    if (testMode) {
      // In test mode, treat campaign "days" as minutes since start
      const query = `
        SELECT * FROM trial_customers
        WHERE (EXTRACT(EPOCH FROM (NOW() - trial_start_date)) / 60) >= $1
          AND status IN ($2, $3)
          AND id NOT IN (
            SELECT trial_customer_id FROM campaign_executions
            WHERE campaign_day = $4 AND status IN ($5, $6)
          )
        ORDER BY trial_start_date ASC`;
      result = await this.trialCustomer['db'].query(query, [
        campaignDay, // interpreted as minutes
        TrialStatus.ACTIVE,
        TrialStatus.EXPIRING,
        campaignDay,
        CampaignStatus.SENT,
        CampaignStatus.SKIPPED
      ]);
    } else {
      // Real mode: trials started N days ago
      const query = `
        SELECT * FROM trial_customers 
        WHERE trial_start_date BETWEEN $1 AND $2
          AND status IN ($3, $4)
          AND id NOT IN (
            SELECT trial_customer_id 
            FROM campaign_executions 
            WHERE campaign_day = $5 AND status IN ($6, $7)
          )
        ORDER BY trial_start_date ASC`;
      result = await this.trialCustomer['db'].query(query, [
        startOfDay,
        endOfDay,
        TrialStatus.ACTIVE,
        TrialStatus.EXPIRING,
        campaignDay,
        CampaignStatus.SENT,
        CampaignStatus.SKIPPED
      ]);
    }

    return result.rows;
  }

  private async executeCampaign(trial: any, campaign: CampaignConfig): Promise<void> {
    try {
      const content = this.buildCampaignContent(trial, campaign);

      const executionData: CreateCampaignExecutionData = {
        trialCustomerId: trial.id,
        campaignDay: campaign.day,
        campaignName: campaign.name,
        channels: campaign.channels,
        content
      };

      const execution = await this.campaignExecution.create(executionData);

      // Prefer direct SMTP email using template from Mongo
      await this.sendEmailFromTemplate(trial, campaign, content);

      await this.campaignExecution.markAsSent(execution.id);

      console.log(`Campaign executed: ${campaign.name} for trial ${trial.id}`);
    } catch (error: any) {
      const emsg = error?.message || String(error);
      const ecode = error?.code ? ` code=${error.code}` : '';
      console.error(`Campaign execution failed for trial ${trial.id}:${ecode} msg=${emsg}`, error);
      logger.error(`Campaign execution failed for trial ${trial.id}:${ecode} msg=${emsg}`, error);
      
      // Find and mark the execution as failed
      const executions = await this.campaignExecution.findByTrialCustomerId(trial.id);
      const failedExecution = executions.find(e => e.campaignDay === campaign.day);
      
      if (failedExecution) {
        await this.campaignExecution.markAsFailed(failedExecution.id, emsg);
      }
      
      throw error;
    }
  }

  private buildCampaignContent(trial: any, campaign: CampaignConfig): Record<string, unknown> {
    const urgency = trial.days_remaining <= 3 ? 'HIGH' : 'MEDIUM';
    
    return {
      subject: this.getSubjectLine(campaign.day, trial.days_remaining),
      urgency,
      personalization: {
        name: trial.metadata?.name || 'Valued Customer',
        daysRemaining: trial.days_remaining,
        engagementLevel: trial.engagement_level,
        usageStats: {
          dataUsed: trial.total_data_usage_gb,
          loginCount: trial.login_count
        }
      },
      conversionUrl: `https://portal.isp.com/convert/${trial.id}`
    };
  }

  private getSubjectLine(day: number, daysRemaining: number): string {
    const subjects: Record<number, string> = {
      7: '🎉 Welcome! Let\'s get you started',
      14: '📊 You\'re doing great! Here\'s what you\'ve achieved',
      21: '⚡ Special offer inside - Don\'t miss out!',
      28: `⏰ Only ${daysRemaining} days left - Continue your journey`
    };
    
    return subjects[day] || 'Your trial update';
  }

  private async sendCampaignNotification(
    trial: any, 
    campaign: CampaignConfig, 
    content: Record<string, unknown>,
    executionId: string
  ): Promise<void> {
    try {
      const notificationData = {
        executionId,
        trialCustomerId: trial.id,
        customerId: trial.customer_id,
        email: trial.email,
        phone: trial.phone,
        channels: campaign.channels,
        templateId: campaign.templateId,
        data: content
      };

      await axios.post(`${this.omsBackendUrl}/notifications/send`, notificationData, {
        timeout: 10000,
        headers: { 'Content-Type': 'application/json' }
      });

      console.log(`Campaign notification sent for execution ${executionId}`);
    } catch (error) {
      logger.error(`Failed to send campaign notification for execution ${executionId}:`, error);
      throw error;
    }
  }

  private async sendEmailFromTemplate(
    trial: any,
    campaign: CampaignConfig,
    content: Record<string, unknown>
  ): Promise<void> {
    const { templates } = await connectMongo();
    const tpl = await templates.findOne({ key: campaign.templateId, channel: 'email' });
    if (!tpl) {
      // List available templates for debugging
      const availableTemplates = await templates.find({ channel: 'email' }).toArray();
      const templateKeys = availableTemplates.map(t => t.key);
      logger.error(`Template not found: ${campaign.templateId}. Available templates: ${templateKeys.join(', ')}`);
      throw new Error(`Template not found: ${campaign.templateId}. Available: ${templateKeys.join(', ')}`);
    }
    const subject = String(tpl.subject || content['subject'] || 'Trial Update');
    const html = String(tpl.html || '');
    const text = String(tpl.text || '');

    // Comprehensive token replacement with real customer data
    const replaceTokens = (s: string) => s
      .replace(/\{\{name\}\}/g, String(trial.metadata?.name || trial.metadata?.customer_name || 'Customer'))
      .replace(/\{\{daysRemaining\}\}/g, String(trial.days_remaining))
      .replace(/\{\{conversionUrl\}\}/g, `https://portal.isp.com/convert/${trial.id}`)
      .replace(/\{\{usageStats\.dataUsed\}\}/g, String(trial.total_data_usage_gb || 0))
      .replace(/\{\{usageStats\.loginCount\}\}/g, String(trial.login_count || 0))
      .replace(/\{\{usageStats\.deviceCount\}\}/g, String(trial.metadata?.device_count || '3'))
      .replace(/\{\{usageStats\.avgSpeed\}\}/g, String(trial.metadata?.avg_speed || '100'))
      .replace(/\{\{trialEndDate\}\}/g, new Date(trial.trial_end_date).toISOString().slice(0,10))
      .replace(/\{\{supportPhone\}\}/g, process.env.SUPPORT_PHONE || '+27 11 123 4567')
      .replace(/\{\{supportEmail\}\}/g, process.env.SUPPORT_EMAIL || 'support@xnext.co.za')
      .replace(/\{\{companyName\}\}/g, process.env.COMPANY_NAME || 'XNEXT ISP')
      .replace(/\{\{orderNumber\}\}/g, String(trial.order_id || trial.id))
      .replace(/\{\{serviceAddress\}\}/g, String(trial.metadata?.service_address || 'Your Address'))
      .replace(/\{\{packageName\}\}/g, String(trial.metadata?.package_name || 'Fiber Internet Package'));

    await this.emailService.sendEmail({
      to: String(trial.email),
      subject: replaceTokens(subject),
      html: html ? replaceTokens(html) : undefined,
      text: text ? replaceTokens(text) : undefined,
    });
  }

  async getCampaignStats(): Promise<{
    total: number;
    sent: number;
    failed: number;
    pending: number;
    successRate: string;
  }> {
    return await this.campaignExecution.getCampaignStats();
  }

  async getCampaignsByTrial(trialCustomerId: string): Promise<any[]> {
    return await this.campaignExecution.findByTrialCustomerId(trialCustomerId);
  }

  async getCampaignSummaryByTrial(trialCustomerId: string): Promise<{
    totalPlanned: number;
    sent: number;
    failed: number;
    pending: number;
    remaining: number;
    days: number[];
  }> {
    // Total planned equals number of campaign days configured
    const days = await getCampaignDays();
    const planned = days.length;
    const executions = await this.campaignExecution.findByTrialCustomerId(trialCustomerId);

    const sent = executions.filter(e => e.status === 'SENT').length;
    const failed = executions.filter(e => e.status === 'FAILED').length;
    const pending = executions.filter(e => e.status === 'PENDING').length;
    const remaining = Math.max(planned - sent - failed - pending, 0);

    return {
      totalPlanned: planned,
      sent,
      failed,
      pending,
      remaining,
      days
    };
  }

  async getCampaignSummaryByOrder(orderId: string): Promise<{
    trialId: string | null;
    summary: null | {
      totalPlanned: number;
      sent: number;
      failed: number;
      pending: number;
      remaining: number;
      days: number[];
    };
  }> {
    // Find trial by order
    // Accessing underlying pool to run a simple lookup
    const result = await (this.trialCustomer as any)['db'].query(
      'SELECT id FROM trial_customers WHERE order_id = $1 LIMIT 1',
      [orderId]
    );
    const trialId: string | null = result.rows?.[0]?.id || null;
    if (!trialId) {
      return { trialId: null, summary: null };
    }
    const summary = await this.getCampaignSummaryByTrial(trialId);
    return { trialId, summary };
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

  // Manual campaign execution methods
  async executeWelcomeCampaign(trialId: string): Promise<any> {
    try {
      console.log(`[CampaignEngine] Executing manual welcome campaign for trial ${trialId}`);
      
      // Get trial customer data
      const trial = await this.trialCustomer.getById(trialId);
      if (!trial) {
        throw new Error('Trial not found');
      }
      
      // Create welcome campaign execution
      const campaignData = {
        trial_customer_id: trialId,
        campaign_day: 1,
        campaign_name: 'Manual Welcome Campaign',
        status: 'PENDING',
        channels: ['email'],
        content: {
          subject: 'Welcome to Your Trial!',
          urgency: 'LOW',
          conversionUrl: `${this.omsBackendUrl}/trials/${trialId}/convert`,
          personalization: {
            name: trial.metadata?.firstName || 'Customer',
            usageStats: {
              dataUsed: trial.total_data_usage_gb || 0,
              loginCount: trial.login_count || 0
            },
            daysRemaining: trial.days_remaining || 30,
            engagementLevel: trial.engagement_level || 'COLD'
          }
        }
      };
      
      // Execute the campaign
      const result = await this.campaignExecution.create(campaignData);
      
      // Send email
      await this.emailService.sendTrialEmail({
        to: trial.email,
        subject: campaignData.content.subject,
        template: 'welcome',
        data: campaignData.content.personalization
      });
      
      // Update execution status
      await this.campaignExecution.updateStatus(result.id, 'SENT');
      
      return {
        success: true,
        campaignId: result.id,
        message: 'Welcome campaign sent successfully'
      };
    } catch (error) {
      console.error('Error executing welcome campaign:', error);
      throw error;
    }
  }

  async executeConversionCampaign(trialId: string): Promise<any> {
    try {
      console.log(`[CampaignEngine] Executing manual conversion campaign for trial ${trialId}`);
      
      // Get trial customer data
      const trial = await this.trialCustomer.getById(trialId);
      if (!trial) {
        throw new Error('Trial not found');
      }
      
      // Create conversion campaign execution
      const campaignData = {
        trial_customer_id: trialId,
        campaign_day: 7, // Use day 7 as conversion campaign
        campaign_name: 'Manual Conversion Campaign',
        status: 'PENDING',
        channels: ['email'],
        content: {
          subject: 'Ready to Convert? Special Offer Inside!',
          urgency: 'HIGH',
          conversionUrl: `${this.omsBackendUrl}/trials/${trialId}/convert`,
          personalization: {
            name: trial.metadata?.firstName || 'Customer',
            usageStats: {
              dataUsed: trial.total_data_usage_gb || 0,
              loginCount: trial.login_count || 0
            },
            daysRemaining: trial.days_remaining || 30,
            engagementLevel: trial.engagement_level || 'COLD'
          }
        }
      };
      
      // Execute the campaign
      const result = await this.campaignExecution.create(campaignData);
      
      // Send email
      await this.emailService.sendTrialEmail({
        to: trial.email,
        subject: campaignData.content.subject,
        template: 'conversion',
        data: campaignData.content.personalization
      });
      
      // Update execution status
      await this.campaignExecution.updateStatus(result.id, 'SENT');
      
      return {
        success: true,
        campaignId: result.id,
        message: 'Conversion campaign sent successfully'
      };
    } catch (error) {
      console.error('Error executing conversion campaign:', error);
      throw error;
    }
  }
}

