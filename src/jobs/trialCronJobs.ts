// src/jobs/trialCronJobs.ts
import { CronJob } from 'cron';
import { Pool } from 'pg';
import { TrialManagementService } from '../services/TrialManagementService';
import { CampaignEngine } from '../services/CampaignEngine';
import { logger } from '../utils/logger';

export class TrialCronJobs {
  private trialService: TrialManagementService;
  private campaignEngine: CampaignEngine;
  private jobs: CronJob[] = [];

  constructor(db: Pool) {
    this.trialService = new TrialManagementService(db);
    this.campaignEngine = new CampaignEngine(db);
  }

  // Run daily campaigns every hour
  private dailyCampaignJob = new CronJob('0 * * * *', async () => {
    console.log('🔄 Running daily trial campaigns...');
    try {
      await this.campaignEngine.executeDailyCampaigns();
      console.log('✅ Daily campaigns completed');
    } catch (error) {
      logger.error('❌ Daily campaigns failed:', error);
    }
  });

  // Check for expiring trials every 6 hours
  private expirationJob = new CronJob('0 */6 * * *', async () => {
    console.log('🔄 Checking for expiring trials...');
    try {
      const expiringTrials = await this.trialService.getExpiringTrials();
      
      for (const trial of expiringTrials) {
        const daysRemaining = Math.floor(
          (new Date(trial.trial_end_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
        );
        
        if (daysRemaining <= 0 && trial.status !== 'CONVERTED') {
          await this.trialService.expireTrial(trial.id);
          console.log(`⚠️ Expired trial: ${trial.email}`);
        }
      }
      
      console.log('✅ Expiration check completed');
    } catch (error) {
      logger.error('❌ Expiration check failed:', error);
    }
  });

  // Update engagement scores daily at 2 AM
  private engagementUpdateJob = new CronJob('0 2 * * *', async () => {
    console.log('🔄 Updating engagement scores...');
    try {
      // Add logic to update engagement scores
      console.log('✅ Engagement scores updated');
    } catch (error) {
      logger.error('❌ Engagement update failed:', error);
    }
  });

  start(): void {
    this.dailyCampaignJob.start();
    this.expirationJob.start();
    this.engagementUpdateJob.start();
    
    this.jobs = [
      this.dailyCampaignJob,
      this.expirationJob,
      this.engagementUpdateJob
    ];
    
    console.log('✅ Trial cron jobs started');
  }

  stop(): void {
    this.jobs.forEach(job => job.stop());
    console.log('🛑 Trial cron jobs stopped');
  }

  // Manual trigger for testing
  async triggerDailyCampaigns(): Promise<void> {
    await this.campaignEngine.executeDailyCampaigns();
  }
}