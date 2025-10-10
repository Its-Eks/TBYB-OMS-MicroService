import cron from 'node-cron';
import { Pool } from 'pg';
import { TrialManagementService } from '../services/TrialManagementService.ts';
import { logger } from '../utils/logger.ts';

export class ExpiryChecker {
  private trialService: TrialManagementService;
  private isRunning: boolean = false;
  private static started: boolean = false;

  constructor(db: Pool) {
    this.trialService = new TrialManagementService(db);
  }

  start(): void {
    if (ExpiryChecker.started) {
      console.log('Expiry checker already started, skipping');
      return;
    }
    ExpiryChecker.started = true;
    // Run every hour
    const cronExpression = '0 * * * *'; // Every hour at minute 0
    
    cron.schedule(cronExpression, async () => {
      if (this.isRunning) {
        logger.warn('Expiry checker is already running, skipping this execution');
        return;
      }

      this.isRunning = true;
      console.log('Expiry checker triggered (hourly)');

      try {
        await this.trialService.updateDaysRemaining();
        console.log('Expiry checker completed successfully');
      } catch (error) {
        logger.error('Expiry checker failed:', error);
      } finally {
        this.isRunning = false;
      }
    }, {
      scheduled: true,
      timezone: 'Africa/Johannesburg' // Adjust timezone as needed
    });

    console.log('Expiry checker started (runs hourly)');
  }

  stop(): void {
    cron.destroy();
    console.log('Expiry checker stopped');
  }

  // Manual trigger for testing
  async triggerManually(): Promise<void> {
    if (this.isRunning) {
      throw new Error('Expiry checker is already running');
    }

    this.isRunning = true;
    console.log('Expiry checker triggered manually');

    try {
      await this.trialService.updateDaysRemaining();
      console.log('Manual expiry check completed successfully');
    } catch (error) {
      logger.error('Manual expiry check failed:', error);
      throw error;
    } finally {
      this.isRunning = false;
    }
  }

  isCurrentlyRunning(): boolean {
    return this.isRunning;
  }
}

