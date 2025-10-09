import { Pool } from 'pg';
import { TrialCustomer, EngagementLevel } from '../models/TrialCustomer.ts';
import { logger } from '../utils/logger.ts';

export class AnalyticsService {
  private trialCustomer: TrialCustomer;

  constructor(db: Pool) {
    this.trialCustomer = new TrialCustomer(db);
  }

  async recordUsageMetric(trialCustomerId: string, dataUsedGB: number): Promise<void> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        logger.warn(`Trial customer not found for usage metric: ${trialCustomerId}`);
        return;
      }

      const newTotal = trial.totalDataUsageGB + dataUsedGB;
      await this.trialCustomer.update(trialCustomerId, { 
        totalDataUsageGB: newTotal 
      });

      await this.updateEngagementScore(trialCustomerId);
      
      logger.info(`Recorded usage metric for trial ${trialCustomerId}: +${dataUsedGB}GB (total: ${newTotal}GB)`);
    } catch (error) {
      logger.error('Failed to record usage metric:', error);
      throw error;
    }
  }

  async recordLogin(trialCustomerId: string): Promise<void> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        logger.warn(`Trial customer not found for login record: ${trialCustomerId}`);
        return;
      }

      await this.trialCustomer.update(trialCustomerId, {
        loginCount: trial.loginCount + 1,
        lastLoginDate: new Date(),
      });

      await this.updateEngagementScore(trialCustomerId);
      
      logger.info(`Recorded login for trial ${trialCustomerId}: count ${trial.loginCount + 1}`);
    } catch (error) {
      logger.error('Failed to record login:', error);
      throw error;
    }
  }

  async updateEngagementScore(trialCustomerId: string): Promise<void> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        logger.warn(`Trial customer not found for engagement update: ${trialCustomerId}`);
        return;
      }

      const daysSinceStart = Math.floor(
        (Date.now() - trial.trialStartDate.getTime()) / (1000 * 60 * 60 * 24)
      );

      // Scoring algorithm
      const loginScore = Math.min((trial.loginCount / Math.max(daysSinceStart, 1)) * 30, 40);
      const usageScore = Math.min((trial.totalDataUsageGB / 10) * 30, 40);
      const recencyScore = trial.lastLoginDate 
        ? this.getRecencyScore(trial.lastLoginDate) 
        : 0;

      const engagementScore = Math.round(loginScore + usageScore + recencyScore);

      // Determine engagement level
      let engagementLevel: EngagementLevel;
      if (engagementScore >= 70) {
        engagementLevel = EngagementLevel.HOT;
      } else if (engagementScore >= 40) {
        engagementLevel = EngagementLevel.WARM;
      } else {
        engagementLevel = EngagementLevel.COLD;
      }

      await this.trialCustomer.update(trialCustomerId, { 
        engagementScore, 
        engagementLevel 
      });

      logger.info(`Updated engagement for ${trialCustomerId}: score=${engagementScore}, level=${engagementLevel}`);
    } catch (error) {
      logger.error('Failed to update engagement score:', error);
      throw error;
    }
  }

  async getConversionPrediction(trialCustomerId: string): Promise<number> {
    try {
      const trial = await this.trialCustomer.findById(trialCustomerId);
      if (!trial) {
        return 0;
      }

      // Simple ML-style prediction (can be replaced with actual ML model)
      const daysActive = Math.min((30 - trial.daysRemaining) / 30 * 30, 30);
      const factors = {
        engagement: trial.engagementScore * 0.5,
        daysActive,
        usage: Math.min(trial.totalDataUsageGB / 50 * 20, 20)
      };

      const prediction = Math.round(factors.engagement + factors.daysActive + factors.usage);
      
      logger.info(`Conversion prediction for ${trialCustomerId}: ${prediction}%`);
      return prediction;
    } catch (error) {
      logger.error('Failed to get conversion prediction:', error);
      return 0;
    }
  }

  async getEngagementDistribution(): Promise<{
    hot: number;
    warm: number;
    cold: number;
  }> {
    try {
      const hotTrials = await this.trialCustomer.findByStatus(EngagementLevel.HOT as any);
      const warmTrials = await this.trialCustomer.findByStatus(EngagementLevel.WARM as any);
      const coldTrials = await this.trialCustomer.findByStatus(EngagementLevel.COLD as any);

      return {
        hot: hotTrials.length,
        warm: warmTrials.length,
        cold: coldTrials.length
      };
    } catch (error) {
      logger.error('Failed to get engagement distribution:', error);
      return { hot: 0, warm: 0, cold: 0 };
    }
  }

  async getUsageStats(): Promise<{
    averageUsage: number;
    totalUsage: number;
    topUsers: Array<{ trialId: string; usage: number }>;
  }> {
    try {
      // This would require a more complex query to get usage statistics
      // For now, return basic stats
      const activeTrials = await this.trialCustomer.findByStatus('ACTIVE' as any);
      
      const totalUsage = activeTrials.reduce((sum, trial) => sum + trial.totalDataUsageGB, 0);
      const averageUsage = activeTrials.length > 0 ? totalUsage / activeTrials.length : 0;
      
      const topUsers = activeTrials
        .sort((a, b) => b.totalDataUsageGB - a.totalDataUsageGB)
        .slice(0, 10)
        .map(trial => ({
          trialId: trial.id,
          usage: trial.totalDataUsageGB
        }));

      return {
        averageUsage: Math.round(averageUsage * 100) / 100,
        totalUsage: Math.round(totalUsage * 100) / 100,
        topUsers
      };
    } catch (error) {
      logger.error('Failed to get usage stats:', error);
      return {
        averageUsage: 0,
        totalUsage: 0,
        topUsers: []
      };
    }
  }

  private getRecencyScore(lastLogin: Date): number {
    const daysSinceLogin = Math.floor(
      (Date.now() - lastLogin.getTime()) / (1000 * 60 * 60 * 24)
    );

    if (daysSinceLogin === 0) return 20;
    if (daysSinceLogin <= 2) return 15;
    if (daysSinceLogin <= 5) return 10;
    return 5;
  }
}
