import type { Request, Response } from 'express';
import { Pool } from 'pg';
import { TrialManagementService } from '../services/TrialManagementService.ts';
import { AnalyticsService } from '../services/AnalyticsService.ts';
import { CampaignEngine } from '../services/CampaignEngine.ts';
import { TrialStatus } from '../models/TrialCustomer.ts';
import { logger } from '../utils/logger.ts';
import { getNextStates } from '../workflows/trialWorkflows.ts';

export class TrialController {
  private trialService: TrialManagementService;
  private analyticsService: AnalyticsService;
  private campaignEngine: CampaignEngine;

  constructor(db: Pool) {
    this.trialService = new TrialManagementService(db);
    this.analyticsService = new AnalyticsService(db);
    this.campaignEngine = new CampaignEngine(db);
  }

  async getTrialById(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const trial = await this.trialService.getTrialById(id);
      
      if (!trial) {
        res.status(404).json({ 
          success: false, 
          error: 'Trial customer not found' 
        });
        return;
      }

      const conversionPrediction = await this.analyticsService.getConversionPrediction(id);
      const campaigns = await this.campaignEngine.getCampaignsByTrial(id);
      const campaignSummary = await this.campaignEngine.getCampaignSummaryByTrial(id);

      res.json({
        success: true,
        data: {
          trial,
          analytics: {
            conversionPrediction,
          },
          campaigns,
          campaignSummary
        }
      });
    } catch (error) {
      logger.error('Error fetching trial:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  async getCampaignSummaryByOrder(req: Request, res: Response): Promise<void> {
    try {
      const { orderId } = req.params as { orderId: string };
      const data = await this.campaignEngine.getCampaignSummaryByOrder(orderId);
      res.json({ success: true, data });
    } catch (error) {
      logger.error('Error fetching campaign summary by order:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // INTERNAL: Execute all campaigns immediately (useful for testing)
  async executeDailyCampaignsInternal(_req: Request, res: Response): Promise<void> {
    try {
      await this.campaignEngine.executeDailyCampaigns();
      res.json({ success: true, message: 'Daily campaigns executed' });
    } catch (error) {
      logger.error('Error executing daily campaigns:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // INTERNAL: Execute campaign for a specific day (7/14/21/28)
  async executeCampaignForDayInternal(req: Request, res: Response): Promise<void> {
    try {
      const day = Number((req.params as any).day);
      if (!day || ![7, 14, 21, 28].includes(day)) {
        res.status(400).json({ success: false, error: 'day must be one of 7,14,21,28' });
        return;
      }
      await this.campaignEngine.executeCampaignsForDay(day as any);
      res.json({ success: true, message: `Campaigns executed for day ${day}` });
    } catch (error) {
      logger.error('Error executing campaigns for day:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  async getActiveTrials(req: Request, res: Response): Promise<void> {
    try {
      const trials = await this.trialService.getTrialsByStatus(TrialStatus.ACTIVE);
      res.json({ 
        success: true, 
        data: { 
          trials, 
          count: trials.length 
        } 
      });
    } catch (error) {
      logger.error('Error fetching active trials:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  async getExpiringTrials(req: Request, res: Response): Promise<void> {
    try {
      const trials = await this.trialService.getExpiringTrials();
      res.json({ 
        success: true, 
        data: { 
          trials, 
          count: trials.length 
        } 
      });
    } catch (error) {
      logger.error('Error fetching expiring trials:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  async getTrialAnalytics(req: Request, res: Response): Promise<void> {
    try {
      const analytics = await this.trialService.getTrialAnalytics();

      let engagementDistribution: any = { HOT: 0, WARM: 0, COLD: 0 };
      let usageStats: any = { avgDataUsedGB: 0, avgLogins: 0 };
      let campaignStats: any = { total: 0, sent: 0, failed: 0, pending: 0, successRate: '0%' };

      try {
        engagementDistribution = await this.analyticsService.getEngagementDistribution();
      } catch (e: any) {
        logger.warn('getEngagementDistribution failed:', e?.message || e);
      }
      try {
        usageStats = await this.analyticsService.getUsageStats();
      } catch (e: any) {
        logger.warn('getUsageStats failed:', e?.message || e);
      }
      try {
        campaignStats = await this.campaignEngine.getCampaignStats();
      } catch (e: any) {
        logger.warn('getCampaignStats failed:', e?.message || e);
      }

      res.json({
        success: true,
        data: {
          ...analytics,
          engagementDistribution,
          usageStats,
          campaignStats
        }
      });
    } catch (error) {
      logger.error('Error fetching analytics:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  // INTERNAL: Preview eligible trials for a campaign day without sending
  async previewEligibleForDay(req: Request, res: Response): Promise<void> {
    try {
      const day = Number((req.params as any).day);
      if (!day || ![7, 14, 21, 28].includes(day)) {
        res.status(400).json({ success: false, error: 'day must be one of 7,14,21,28' });
        return;
      }
      // Reuse internal logic by calling a private method through any cast
      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() - day);
      const startOfDay = new Date(targetDate); startOfDay.setHours(0,0,0,0);
      const endOfDay = new Date(targetDate); endOfDay.setHours(23,59,59,999);
      // Access private for preview
      const eligible = await (this.campaignEngine as any).getEligibleTrialsForCampaign(day, startOfDay, endOfDay);
      const trimmed = eligible.map((t: any) => ({ id: t.id, email: t.email, status: t.status, days_remaining: t.days_remaining, trial_start_date: t.trial_start_date }));
      res.json({ success: true, count: trimmed.length, data: trimmed });
    } catch (error) {
      logger.error('Error previewing eligible campaigns:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  async convertTrial(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { planId } = req.body;

      if (!planId) {
        res.status(400).json({ 
          success: false, 
          error: 'planId is required' 
        });
        return;
      }

      await this.trialService.convertTrial(id, planId);
      res.json({ 
        success: true, 
        message: 'Trial converted successfully' 
      });
    } catch (error) {
      logger.error('Error converting trial:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  async cancelTrial(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { reason } = req.body;

      if (!reason) {
        res.status(400).json({ 
          success: false, 
          error: 'reason is required' 
        });
        return;
      }

      await this.trialService.cancelTrial(id, reason);
      res.json({ 
        success: true, 
        message: 'Trial cancelled successfully' 
      });
    } catch (error) {
      logger.error('Error cancelling trial:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  // Internal endpoints for OMS Backend integration
  async createTrialInternal(req: Request, res: Response): Promise<void> {
    try {
      const { customerId, orderId, email, phone } = req.body;

      if (!customerId || !email || !phone) {
        res.status(400).json({ 
          success: false, 
          error: 'customerId, email, and phone are required' 
        });
        return;
      }

      const trial = await this.trialService.createTrialCustomer({
        customerId,
        orderId: orderId ?? null,
        email,
        phone
      });

      res.status(201).json({
        success: true,
        data: trial
      });
    } catch (error: any) {
      const msg = error?.message || 'Internal error';
      logger.error('Error creating trial customer:', error);
      res.status(500).json({ 
        success: false, 
        error: msg
      });
    }
  }

  async recordUsageInternal(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { dataUsedGB } = req.body;

      if (!dataUsedGB || dataUsedGB < 0) {
        res.status(400).json({ 
          success: false, 
          error: 'dataUsedGB must be a positive number' 
        });
        return;
      }

      await this.analyticsService.recordUsageMetric(id, dataUsedGB);
      res.json({ 
        success: true, 
        message: 'Usage metric recorded successfully' 
      });
    } catch (error) {
      logger.error('Error recording usage metric:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  async recordLoginInternal(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      await this.analyticsService.recordLogin(id);
      res.json({ 
        success: true, 
        message: 'Login recorded successfully' 
      });
    } catch (error) {
      logger.error('Error recording login:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  // SMTP test endpoint to force-send welcome email
  async sendWelcome(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      await this.trialService.sendWelcomeEmailPublic(id);
      res.json({ success: true, message: 'Welcome email triggered' });
    } catch (error) {
      const message = (error as any)?.message || 'Internal server error';
      logger.error('Error sending welcome email:', error);
      if (message === 'Trial customer not found') {
        res.status(404).json({ success: false, error: message });
        return;
      }
      res.status(500).json({ success: false, error: message });
    }
  }

  // Workflow: return current state + next states for a trial
  async getWorkflow(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const trial = await this.trialService.getTrialById(id);
      if (!trial) {
        res.status(404).json({ success: false, error: 'Trial customer not found' });
        return;
      }
      const currentState = (trial.status || 'ACTIVE')
        .toString()
        .toLowerCase() // map to workflow naming
        .replace('converted', 'trial_converted')
        .replace('cancelled', 'trial_cancelled')
        .replace('expired', 'trial_expired')
        .replace('expiring', 'trial_expiring')
        .replace('active', 'trial_active');
      const nextStates = getNextStates(currentState as any);
      res.json({ success: true, data: { currentState, nextStates } });
    } catch (error) {
      logger.error('Error fetching trial workflow:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // Workflow: transition via action (convert | cancel | expire)
  async transition(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { action, planId, reason } = (req.body || {}) as { action: string; planId?: string; reason?: string };
      if (!action) {
        res.status(400).json({ success: false, error: 'action is required' });
        return;
      }
      switch (action) {
        case 'convert': {
          if (!planId) {
            res.status(400).json({ success: false, error: 'planId is required for convert' });
            return;
          }
          await this.trialService.convertTrial(id, planId);
          break;
        }
        case 'cancel': {
          if (!reason) {
            res.status(400).json({ success: false, error: 'reason is required for cancel' });
            return;
          }
          await this.trialService.cancelTrial(id, reason);
          break;
        }
        case 'expire': {
          await this.trialService.expireTrial(id);
          break;
        }
        default:
          res.status(400).json({ success: false, error: 'Unsupported action' });
          return;
      }
      res.json({ success: true, message: `Transition executed: ${action}` });
    } catch (error) {
      logger.error('Error executing trial transition:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  async getTrialByCustomerId(req: Request, res: Response): Promise<void> {
    try {
      const { customerId } = req.params;
      const trial = await this.trialService.getTrialByCustomerId(customerId);
      
      if (!trial) {
        res.status(404).json({ 
          success: false, 
          error: 'Trial customer not found' 
        });
        return;
      }

      res.json({
        success: true,
        data: trial
      });
    } catch (error) {
      logger.error('Error fetching trial by customer ID:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }
}

