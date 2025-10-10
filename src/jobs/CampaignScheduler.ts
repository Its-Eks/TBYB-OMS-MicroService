import cron from 'node-cron';
import { Pool } from 'pg';
import { CampaignEngine } from '../services/CampaignEngine.ts';
import { logger } from '../utils/logger.ts';
import dotenv from 'dotenv';
dotenv.config();

export class CampaignScheduler {
  private campaignEngine: CampaignEngine;
  private isRunning: boolean = false;
  private static started: boolean = false;

  constructor(db: Pool) {
    this.campaignEngine = new CampaignEngine(db);
  }

  start(): void {
    if (CampaignScheduler.started) {
      // Prevent duplicate scheduling under hot-reload
      console.log('Campaign scheduler already started, skipping');
      return;
    }
    CampaignScheduler.started = true;
    // Test mode: every 30 minutes; otherwise daily at 9 AM
    const testMode = String(process.env.CAMPAIGN_TEST_MODE || 'false') === 'true';
    const cronExpression = testMode ? '*/30 * * * *' : '0 9 * * *';
    
    cron.schedule(cronExpression, async () => {
      if (this.isRunning) {
        logger.warn('Campaign scheduler is already running, skipping this execution');
        return;
      }

      this.isRunning = true;
     console.log(`Campaign scheduler triggered (${testMode ? 'test mode 30m' : 'daily 9 AM'})`);

      try {
        await this.campaignEngine.executeDailyCampaigns();
       console.log('Campaign scheduler completed successfully');
      } catch (error) {
        logger.error('Campaign scheduler failed:', error);
      } finally {
        this.isRunning = false;
      }
    }, {
      scheduled: true,
      timezone: 'Africa/Johannesburg' // Adjust timezone as needed
    });

    console.log(`Campaign scheduler started (${testMode ? 'runs every 30 min (test)' : 'runs daily at 9 AM'})`);
  }

  stop(): void {
    cron.destroy();
   console.log('Campaign scheduler stopped');
  }

  // Manual trigger for testing
  async triggerManually(): Promise<void> {
    if (this.isRunning) {
      throw new Error('Campaign scheduler is already running');
    }

    this.isRunning = true;
   console.log('Campaign scheduler triggered manually');

    try {
      await this.campaignEngine.executeDailyCampaigns();
     console.log('Manual campaign execution completed successfully');
    } catch (error) {
      logger.error('Manual campaign execution failed:', error);
      throw error;
    } finally {
      this.isRunning = false;
    }
  }

  isCurrentlyRunning(): boolean {
    return this.isRunning;
  }
}

