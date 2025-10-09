import cron from 'node-cron';
import type { Pool } from 'pg';
import { logger } from '../utils/logger.ts';
import { TrialCustomer, TrialStatus } from '../models/TrialCustomer.ts';

export class CronStateAdvancer {
  private interval: string;
  private trialCustomer: TrialCustomer;
  private task: cron.ScheduledTask | null = null;

  constructor(db: Pool, interval = '*/5 * * * *') { // every 5 minutes
    this.interval = interval;
    this.trialCustomer = new TrialCustomer(db);
  }

  start(): void {
    if (String(process.env.ENABLE_TRIAL_STATE_ADVANCER || 'false') !== 'true') {
      logger.info('CronStateAdvancer disabled (set ENABLE_TRIAL_STATE_ADVANCER=true to enable)');
      return;
    }
    this.task = cron.schedule(this.interval, async () => {
      try {
        logger.info('CronStateAdvancer tick: advancing demo states');
        const actives = await this.trialCustomer.findByStatus(TrialStatus.ACTIVE as any);
        for (const t of actives.slice(0, 10)) { // limit
          const days = Number(t.daysRemaining || 30);
          if (days <= 3) {
            await this.trialCustomer.update(t.id, { status: TrialStatus.EXPIRING as any });
          }
        }
      } catch (e) {
        logger.warn('CronStateAdvancer error:', e as any);
      }
    });
    this.task.start();
  }

  stop(): void {
    this.task?.stop();
  }
}


