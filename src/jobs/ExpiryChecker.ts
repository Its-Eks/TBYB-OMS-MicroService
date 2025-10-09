import cron from 'node-cron';
import { Pool } from 'pg';
import { TrialManagementService } from '../services/TrialManagementService.ts';
import { logger } from '../utils/logger.ts';

export class ExpiryChecker {
  private trialService: TrialManagementService;
  private isRunning: boolean = false;

  constructor(db: Pool) {
    this.trialService = new TrialManagementService(db);
  }

  start(): void {
    // Run every hour
    const cronExpression = '0 * * * *'; // Every hour at minute 0
    
    cron.schedule(cronExpression, async () => {
      if (this.isRunning) {
        logger.warn('Expiry checker is already running, skipping this execution');
        return;
      }

      this.isRunning = true;
      logger.info('Expiry checker triggered (hourly)');

      try {
        await this.trialService.updateDaysRemaining();
        logger.info('Expiry checker completed successfully');
      } catch (error) {
        logger.error('Expiry checker failed:', error);
      } finally {
        this.isRunning = false;
      }
    }, {
      scheduled: true,
      timezone: 'Africa/Johannesburg' // Adjust timezone as needed
    });

    logger.info('Expiry checker started (runs hourly)');
  }

  stop(): void {
    cron.destroy();
    logger.info('Expiry checker stopped');
  }

  // Manual trigger for testing
  async triggerManually(): Promise<void> {
    if (this.isRunning) {
      throw new Error('Expiry checker is already running');
    }

    this.isRunning = true;
    logger.info('Expiry checker triggered manually');

    try {
      await this.trialService.updateDaysRemaining();
      logger.info('Manual expiry check completed successfully');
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

