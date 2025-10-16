// src/jobs/jobScheduler.ts
import { Pool } from 'pg';
import { TrialCronJobs } from './trialCronJobs';
import { logger } from '../utils/logger';

export class JobScheduler {
  private trialJobs: TrialCronJobs;

  constructor(db: Pool) {
    this.trialJobs = new TrialCronJobs(db);
  }

  startAll(): void {
    console.log('🚀 Starting all scheduled jobs...');
    this.trialJobs.start();
    console.log('✅ All jobs started successfully');
  }

  stopAll(): void {
    console.log('🛑 Stopping all scheduled jobs...');
    this.trialJobs.stop();
    console.log('✅ All jobs stopped');
  }

  // Get reference to specific job set for manual triggers
  getTrialJobs(): TrialCronJobs {
    return this.trialJobs;
  }
}