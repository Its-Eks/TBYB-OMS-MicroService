import cron from 'node-cron';
import type { Pool } from 'pg';
import { logger } from '../utils/logger';
import { TrialCustomer, TrialStatus } from '../models/TrialCustomer.ts';

export class CronStateAdvancer {
  private interval: string;
  private trialCustomer: TrialCustomer;
  private task: cron.ScheduledTask | null = null;
  private static started: boolean = false;

  constructor(db: Pool, interval = '*/5 * * * *') { // every 5 minutes
    this.interval = interval;
    this.trialCustomer = new TrialCustomer(db);
  }

  start(): void {
    if (String(process.env.ENABLE_TRIAL_STATE_ADVANCER || 'false') !== 'true') {
      console.log('CronStateAdvancer disabled (set ENABLE_TRIAL_STATE_ADVANCER=true to enable)');
      return;
    }
    if (CronStateAdvancer.started) {
      console.log('CronStateAdvancer already started, skipping');
      return;
    }
    CronStateAdvancer.started = true;
    this.task = cron.schedule(this.interval, async () => {
      try {
        console.log('CronStateAdvancer tick: advancing demo states');
        const actives = await this.trialCustomer.findByStatus(TrialStatus.ACTIVE as any);
        for (const t of actives.slice(0, 10)) { // limit
          const days = Number(t.daysRemaining || 30);
          if (days <= 3) {
            await this.trialCustomer.update(t.id, { status: TrialStatus.EXPIRING as any });
          }
        }
      } catch (e) {
        console.log('CronStateAdvancer error:', e as any);
        // Try to test connection and reconnect if needed
        try {
          if (this.trialCustomer.testConnection) {
            await this.trialCustomer.testConnection();
            console.log('Database connection restored');
          }
        } catch (reconnectError) {
          console.log('Failed to restore database connection:', reconnectError);
        }
      }
    });
    this.task.start();
  }

  stop(): void {
    this.task?.stop();
  }
}


