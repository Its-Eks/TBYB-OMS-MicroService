import type { Request, Response } from 'express';
import { Pool } from 'pg';
import { TrialManagementService } from '../services/TrialManagementService.ts';
import { AnalyticsService } from '../services/AnalyticsService.ts';
import { CampaignEngine } from '../services/CampaignEngine.ts';
import { TrialStatus } from '../models/TrialCustomer.ts';
import { logger } from '../utils/logger.ts';
import { getNextStates, canTransition } from '../workflows/trialWorkflows.ts';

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
      console.log('Error fetching trial:', error);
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
      console.log('Error fetching campaign summary by order:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // INTERNAL: Execute all campaigns immediately (useful for testing)
  async executeDailyCampaignsInternal(_req: Request, res: Response): Promise<void> {
    try {
      await this.campaignEngine.executeDailyCampaigns();
      res.json({ success: true, message: 'Daily campaigns executed' });
    } catch (error) {
      console.log('Error executing daily campaigns:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // INTERNAL: Execute campaign for a specific day (7/14/21/28)
  async executeCampaignForDayInternal(req: Request, res: Response): Promise<void> {
    try {
      const day = Number((req.params as any).day);
      if (!day || ![1, 3, 7, 14, 21, 28].includes(day)) {
        res.status(400).json({ success: false, error: 'day must be one of 7,14,21,28' });
        return;
      }
      await this.campaignEngine.executeCampaignsForDay(day as any);
      res.json({ success: true, message: `Campaigns executed for day ${day}` });
    } catch (error) {
      console.log('Error executing campaigns for day:', error);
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
      console.log('Error fetching active trials:', error);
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
      console.log('Error fetching expiring trials:', error);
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
      console.log('Error fetching analytics:', error);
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
      if (!day || ![1, 3, 7, 14, 21, 28].includes(day)) {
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
      console.log('Error previewing eligible campaigns:', error);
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
      console.log('Error converting trial:', error);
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
      console.log('Error cancelling trial:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  // Internal endpoints for OMS Backend integration
  async createTrialInternal(req: Request, res: Response): Promise<void> {
    try {
      const { customerId, orderId, email, phone, serviceType, metadata } = req.body;

      if (!customerId || !email || !phone) {
        res.status(400).json({ 
          success: false, 
          error: 'customerId, email, and phone are required' 
        });
        return;
      }

      console.log(`[TrialController] Creating trial for customer ${customerId} with service type: ${serviceType}`);

      const trial = await this.trialService.createTrialCustomer({
        customerId,
        orderId: orderId ?? null,
        email,
        phone,
        serviceType: serviceType || 'Fiber', // Pass service type to trial creation
        metadata: {
          ...metadata,
          serviceType: serviceType || 'Fiber'
        }
      });

      res.status(201).json({
        success: true,
        data: trial
      });
    } catch (error: any) {
      const msg = error?.message || 'Internal error';
      console.log('Error creating trial customer:', error);
      res.status(500).json({ 
        success: false, 
        error: msg
      });
    }
  }

  async updateTrialInternal(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { metadata } = req.body;

      if (!metadata) {
        res.status(400).json({ 
          success: false, 
          error: 'metadata is required' 
        });
        return;
      }

      const trial = await this.trialService.updateTrialMetadata(id, metadata);

      res.json({
        success: true,
        data: trial
      });
    } catch (error: any) {
      const msg = error?.message || 'Internal error';
      console.log('Error updating trial customer:', error);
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
      console.log('Error recording usage metric:', error);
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
      console.log('Error recording login:', error);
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
      console.log('Error sending welcome email:', error);
      if (message === 'Trial customer not found') {
        res.status(404).json({ success: false, error: message });
        return;
      }
      res.status(500).json({ success: false, error: message });
    }
  }

  // Workflow: return current state + next states for a trial by order ID
  async getWorkflowByOrder(req: Request, res: Response): Promise<void> {
    try {
      const { orderId } = req.params;
      console.log(`[TrialController] Getting workflow for order: ${orderId}`);
      
      // Find trial by order ID
      const trial = await this.trialService.getTrialByOrderId(orderId);
      if (!trial) {
        res.status(404).json({ success: false, error: 'Trial customer not found for this order' });
        return;
      }
      
      // Use the same logic as getWorkflow but with the found trial
      await this.getWorkflowForTrial(trial, res);
    } catch (error) {
      console.log('Error fetching trial workflow by order:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // Common workflow logic for both getWorkflow and getWorkflowByOrder
  private async getWorkflowForTrial(trial: any, res: Response): Promise<void> {
    try {
      // Map trial status to workflow state
      // First check if we have order data with current_state
      let currentState = 'trial_order_created';
      
      // Check if trial has order_data with current_state (from main backend)
      // First check metadata.orderData (from updateTrialMetadata)
      if (trial.metadata && (trial.metadata as any).orderData && (trial.metadata as any).orderData.current_state) {
        currentState = (trial.metadata as any).orderData.current_state;
        console.log(`[TrialController] Using metadata.orderData current_state: ${currentState}`);
      } else if ((trial as any).order_data && (trial as any).order_data.current_state) {
        currentState = (trial as any).order_data.current_state;
        console.log(`[TrialController] Using order current_state: ${currentState}`);
      } else if (trial.status) {
        // Fallback to trial status if no order data
        const status = trial.status.toString().toLowerCase();
        switch (status) {
          case 'active':
            // Check if this is a newly created trial (within last 5 minutes)
            const createdAt = new Date((trial as any).created_at || trial.createdAt);
            const now = new Date();
            const minutesSinceCreation = (now.getTime() - createdAt.getTime()) / (1000 * 60);
            
            if (minutesSinceCreation < 5) {
              currentState = 'trial_order_created';
            } else {
              // For existing trials, check their actual state
              currentState = 'trial_order_created'; // Always start from beginning
            }
            break;
          case 'converted':
            currentState = 'trial_converted';
            break;
          case 'cancelled':
            currentState = 'trial_cancelled';
            break;
          case 'expired':
            currentState = 'trial_expired';
            break;
          case 'expiring':
            currentState = 'trial_expiring';
            break;
          default:
            currentState = 'trial_order_created';
        }
        console.log(`[TrialController] Using trial status fallback: ${currentState}`);
      }
      
      // For simplicity, we only support fiber trials now
      const serviceType = 'Fiber';
      
      console.log(`[TrialController] Full trial object for debugging:`, JSON.stringify(trial, null, 2));
      console.log(`[TrialController] Service type detection for trial ${trial.id}:`, {
        trial_service_type: (trial as any).service_type,
        trial_serviceType: (trial as any).serviceType,
        metadata_serviceType: trial.metadata?.serviceType,
        order_serviceType: (trial as any).order_data?.service_details?.serviceType,
        order_data_keys: (trial as any).order_data ? Object.keys((trial as any).order_data) : 'no order_data',
        metadata_keys: trial.metadata ? Object.keys(trial.metadata) : 'no metadata',
        final_serviceType: serviceType
      });
      
      console.log(`[TrialController] Calling getNextStates with currentState: "${currentState}", serviceType: "${serviceType}"`);
      const nextStates = getNextStates(currentState as any, serviceType);
      console.log(`[TrialController] getNextStates returned:`, nextStates);
      
      // Ensure we have valid nextStates - if empty, provide fallback based on current state
      let validNextStates = nextStates && nextStates.length > 0 ? nextStates : [];
      
      if (validNextStates.length === 0) {
        console.log(`[TrialController] No nextStates returned, providing fallback based on currentState: ${currentState}`);
        switch (currentState) {
          case 'trial_order_created':
            validNextStates = serviceType.toLowerCase() === 'wireless' 
              ? ['trial_device_shipping', 'trial_cancelled']
              : ['trial_fno_provisioning', 'trial_cancelled'];
            break;
          case 'trial_fno_provisioning':
            validNextStates = ['trial_installation_pending', 'trial_cancelled'];
            break;
          case 'trial_installation_pending':
            validNextStates = ['trial_installation_scheduled', 'trial_cancelled'];
            break;
          case 'trial_installation_scheduled':
            validNextStates = ['trial_active', 'trial_cancelled'];
            break;
          case 'trial_device_shipping':
            validNextStates = ['trial_device_delivered', 'trial_cancelled'];
            break;
          case 'trial_device_delivered':
            validNextStates = ['trial_self_install', 'trial_cancelled'];
            break;
          case 'trial_self_install':
            validNextStates = ['trial_active', 'trial_cancelled'];
            break;
          case 'trial_active':
            validNextStates = ['trial_engaged', 'trial_converted', 'trial_cancelled'];
            break;
          case 'trial_engaged':
            validNextStates = ['trial_expiring', 'trial_converted', 'trial_cancelled'];
            break;
          case 'trial_expiring':
            validNextStates = ['trial_converted', 'trial_cancelled'];
            break;
          default:
            validNextStates = ['trial_converted', 'trial_cancelled'];
        }
      }
      
      console.log(`[TrialController] Final validNextStates:`, validNextStates);
      
      // Calculate days remaining
      const trialStartDate = new Date((trial as any).trial_start_date || (trial as any).created_at || trial.createdAt);
      const trialEndDate = new Date((trial as any).trial_end_date || new Date(trialStartDate.getTime() + 28 * 24 * 60 * 60 * 1000));
      const now = new Date();
      const daysRemaining = Math.max(0, Math.ceil((trialEndDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
      
      // Determine engagement level based on trial activity
      let engagement = 'COLD';
      if ((trial as any).engagement_score && (trial as any).engagement_score > 0.7) {
        engagement = 'HOT';
      } else if ((trial as any).engagement_score && (trial as any).engagement_score > 0.4) {
        engagement = 'WARM';
      }
      
      // Get campaign executions for this trial
      const campaignExecutions = await this.campaignEngine.getCampaignExecutionsByTrialId(trial.id);
      
      res.json({ 
        success: true, 
        data: { 
          currentState, 
          nextStates: validNextStates,
          daysRemaining,
          engagement,
          serviceType: serviceType || 'fiber', // Default to fiber for backward compatibility
          campaignExecutions: campaignExecutions || []
        } 
      });
    } catch (error) {
      console.log('Error fetching trial workflow:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // Manual workflow transition
  async transitionWorkflow(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { toState } = req.body;
      
      if (!toState) {
        res.status(400).json({ success: false, error: 'toState is required' });
        return;
      }

      const trial = await this.trialService.getTrialById(id);
      if (!trial) {
        res.status(404).json({ success: false, error: 'Trial customer not found' });
        return;
      }

      const currentState = (trial.status || 'ACTIVE')
        .toString()
        .toLowerCase()
        .replace('converted', 'trial_converted')
        .replace('cancelled', 'trial_cancelled')
        .replace('expired', 'trial_expired')
        .replace('expiring', 'trial_expiring')
        .replace('active', 'trial_active');

      // Check if transition is valid
      if (!canTransition(currentState as any, toState)) {
        res.status(400).json({ 
          success: false, 
          error: `Invalid transition from ${currentState} to ${toState}` 
        });
        return;
      }

      // Update trial status based on the new state
      let newStatus = toState.replace('trial_', '').toUpperCase();
      if (newStatus === 'EXPIRING') newStatus = 'ACTIVE'; // Keep as active during expiring phase
      
      await this.trialService.updateTrialStatus(id, newStatus);
      
      console.log(`Manual workflow transition: ${currentState} → ${toState} for trial ${id}`);
      
      res.json({ 
        success: true, 
        data: { 
          fromState: currentState, 
          toState, 
          message: `Successfully transitioned from ${currentState} to ${toState}` 
        } 
      });
    } catch (error) {
      console.log('Error transitioning workflow:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // Manual campaign execution
  async executeCampaign(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { campaignType, manual } = req.body;
      
      console.log(`[TrialController] Manual campaign execution for trial ${id}, type: ${campaignType}`);
      
      // Get trial customer record
      const trial = await this.trialService.getTrialById(id);
      if (!trial) {
        res.status(404).json({ success: false, error: 'Trial not found' });
        return;
      }
      
      // Execute campaign based on type
      let campaignResult;
      if (campaignType === 'welcome') {
        campaignResult = await this.campaignEngine.executeWelcomeCampaign(id);
      } else if (campaignType === 'conversion') {
        campaignResult = await this.campaignEngine.executeConversionCampaign(id);
      } else {
        res.status(400).json({ success: false, error: 'Invalid campaign type. Use "welcome" or "conversion"' });
        return;
      }
      
      res.json({
        success: true,
        data: {
          campaignType,
          executed: true,
          result: campaignResult
        }
      });
    } catch (error) {
      console.log('Error executing manual campaign:', error);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  }

  // Get trial history timeline
  async getTrialHistory(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      
      // Get trial customer record
      const trial = await this.trialService.getTrialById(id);
      if (!trial) {
        res.status(404).json({ success: false, error: 'Trial not found' });
        return;
      }
      
      // Get campaign executions for this trial
      const campaignExecutions = await this.trialService.getCampaignExecutionsByTrialId(id);
      
      // Create a history timeline
      const history = [
        {
          id: 'trial_created',
          timestamp: trial.created_at,
          event: 'Trial Created',
          description: 'Trial customer account created',
          status: 'completed'
        },
        {
          id: 'trial_started',
          timestamp: trial.trial_start_date,
          event: 'Trial Started',
          description: '30-day trial period began',
          status: 'completed'
        }
      ];
      
      // Add campaign execution events
      campaignExecutions.forEach(exec => {
        history.push({
          id: `campaign_${exec.campaign_day}`,
          timestamp: exec.sent_at || exec.created_at,
          event: `Day ${exec.campaign_day} Campaign`,
          description: `${exec.campaign_name} - ${exec.status}`,
          status: exec.status === 'SENT' ? 'completed' : exec.status === 'FAILED' ? 'failed' : 'pending'
        });
      });
      
      // Add trial end event if applicable
      if (trial.status === 'EXPIRED' || trial.status === 'CONVERTED') {
        history.push({
          id: 'trial_ended',
          timestamp: trial.trial_end_date,
          event: trial.status === 'CONVERTED' ? 'Trial Converted' : 'Trial Expired',
          description: trial.status === 'CONVERTED' ? 'Customer converted to paid plan' : 'Trial period expired',
          status: 'completed'
        });
      }
      
      // Sort by timestamp
      history.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      
      res.json({
        success: true,
        data: {
          trialId: id,
          history
        }
      });
    } catch (error) {
      console.error('Failed to get trial history:', error);
      res.status(500).json({ success: false, error: 'Failed to get trial history' });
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
      console.log('Error executing trial transition:', error);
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
      console.log('Error fetching trial by customer ID:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Internal server error' 
      });
    }
  }

  // INTERNAL: Simulate workflow state change and trigger corresponding email
  async simulateWorkflowEmail(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { action } = req.body as { action?: string };
      if (!action) {
        res.status(400).json({ success: false, error: 'action is required' });
        return;
      }

      switch (action) {
        case 'welcome': {
          await this.trialService.sendWelcomeEmailPublic(id);
          res.json({ success: true, message: 'Welcome email sent' });
          return;
        }
        case 'setup_guide': {
          const trial = await this.trialService.getTrialById(id);
          if (!trial) {
            res.status(404).json({ success: false, error: 'Trial customer not found' });
            return;
          }
          await (this.trialService as any)['sendSetupGuideEmail'](trial);
          res.json({ success: true, message: 'Setup guide email sent' });
          return;
        }
        case 'installation_scheduled': {
          await this.trialService.sendInstallationScheduledEmail(id, {
            installationDate: new Date().toISOString().slice(0, 10),
            installationTime: '10:00 AM',
            technicianName: 'John Doe',
            technicianPhone: '+27 11 123 4567'
          });
          res.json({ success: true, message: 'Installation scheduled email sent' });
          return;
        }
        case 'installation_completed': {
          await this.trialService.sendInstallationCompletedEmail(id, {
            wifiNetwork: 'ISP-WIFI',
            wifiPassword: 'password123'
          });
          res.json({ success: true, message: 'Installation completed email sent' });
          return;
        }
        default: {
          res.status(400).json({ success: false, error: 'Unsupported action' });
          return;
        }
      }
    } catch (error) {
      const message = (error as any)?.message || 'Internal server error';
      console.log('Error simulating workflow email:', error);
      res.status(500).json({ success: false, error: message });
    }
  }
}

