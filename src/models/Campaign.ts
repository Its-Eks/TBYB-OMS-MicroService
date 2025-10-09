import { Pool } from 'pg';

export const CampaignDay = {
  DAY_7: 7,
  DAY_14: 14,
  DAY_21: 21,
  DAY_28: 28
} as const;

export type CampaignDay = typeof CampaignDay[keyof typeof CampaignDay];

export const CampaignStatus = {
  PENDING: 'PENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  SKIPPED: 'SKIPPED'
} as const;

export type CampaignStatus = typeof CampaignStatus[keyof typeof CampaignStatus];

export interface CampaignExecutionAttributes {
  id: string;
  trialCustomerId: string;
  campaignDay: CampaignDay;
  campaignName: string;
  status: CampaignStatus;
  sentAt?: Date;
  channels: string[]; // ['email', 'sms', 'push']
  content: Record<string, unknown>;
  errorMessage?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface CreateCampaignExecutionData {
  trialCustomerId: string;
  campaignDay: CampaignDay;
  campaignName: string;
  channels: string[];
  content: Record<string, unknown>;
}

export class CampaignExecution {
  private db: Pool;

  constructor(db: Pool) {
    this.db = db;
  }

  async create(data: CreateCampaignExecutionData): Promise<CampaignExecutionAttributes> {
    const query = `
      INSERT INTO campaign_executions (
        trial_customer_id, campaign_day, campaign_name, status,
        channels, content
      ) VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;

    const values = [
      data.trialCustomerId,
      data.campaignDay,
      data.campaignName,
      CampaignStatus.PENDING,
      data.channels,
      JSON.stringify(data.content)
    ];

    const result = await this.db.query(query, values);
    return this.mapRowToCampaignExecution(result.rows[0]);
  }

  async findById(id: string): Promise<CampaignExecutionAttributes | null> {
    const query = 'SELECT * FROM campaign_executions WHERE id = $1';
    const result = await this.db.query(query, [id]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapRowToCampaignExecution(result.rows[0]);
  }

  async findByTrialCustomerId(trialCustomerId: string): Promise<CampaignExecutionAttributes[]> {
    const query = `
      SELECT * FROM campaign_executions 
      WHERE trial_customer_id = $1 
      ORDER BY campaign_day ASC
    `;
    const result = await this.db.query(query, [trialCustomerId]);
    
    return result.rows.map(row => this.mapRowToCampaignExecution(row));
  }

  async findByCampaignDay(campaignDay: CampaignDay): Promise<CampaignExecutionAttributes[]> {
    const query = `
      SELECT * FROM campaign_executions 
      WHERE campaign_day = $1 
      ORDER BY created_at DESC
    `;
    const result = await this.db.query(query, [campaignDay]);
    
    return result.rows.map(row => this.mapRowToCampaignExecution(row));
  }

  async findByStatus(status: CampaignStatus): Promise<CampaignExecutionAttributes[]> {
    const query = `
      SELECT * FROM campaign_executions 
      WHERE status = $1 
      ORDER BY created_at DESC
    `;
    const result = await this.db.query(query, [status]);
    
    return result.rows.map(row => this.mapRowToCampaignExecution(row));
  }

  async update(id: string, updates: Partial<CampaignExecutionAttributes>): Promise<CampaignExecutionAttributes | null> {
    const setClause: string[] = [];
    const values: unknown[] = [];
    let paramCount = 1;

    // Build dynamic update query
    Object.entries(updates).forEach(([key, value]) => {
      if (value !== undefined && key !== 'id' && key !== 'createdAt') {
        const dbKey = this.camelToSnakeCase(key);
        setClause.push(`${dbKey} = $${paramCount}`);
        values.push(value);
        paramCount++;
      }
    });

    if (setClause.length === 0) {
      return this.findById(id);
    }

    setClause.push(`updated_at = NOW()`);
    values.push(id);

    const query = `
      UPDATE campaign_executions 
      SET ${setClause.join(', ')}
      WHERE id = $${paramCount}
      RETURNING *
    `;

    const result = await this.db.query(query, values);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapRowToCampaignExecution(result.rows[0]);
  }

  async markAsSent(id: string): Promise<CampaignExecutionAttributes | null> {
    return this.update(id, {
      status: CampaignStatus.SENT,
      sentAt: new Date()
    });
  }

  async markAsFailed(id: string, errorMessage: string): Promise<CampaignExecutionAttributes | null> {
    return this.update(id, {
      status: CampaignStatus.FAILED,
      errorMessage
    });
  }

  async getCampaignStats(): Promise<{
    total: number;
    sent: number;
    failed: number;
    pending: number;
    successRate: string;
  }> {
    const query = `
      SELECT 
        COUNT(*) as total,
        COUNT(CASE WHEN status = $1 THEN 1 END) as sent,
        COUNT(CASE WHEN status = $2 THEN 1 END) as failed,
        COUNT(CASE WHEN status = $3 THEN 1 END) as pending
      FROM campaign_executions
    `;
    
    const result = await this.db.query(query, [
      CampaignStatus.SENT,
      CampaignStatus.FAILED,
      CampaignStatus.PENDING
    ]);
    
    const row = result.rows[0];
    const total = parseInt(row.total);
    const sent = parseInt(row.sent);
    const successRate = total > 0 ? ((sent / total) * 100).toFixed(2) : '0.00';
    
    return {
      total,
      sent,
      failed: parseInt(row.failed),
      pending: parseInt(row.pending),
      successRate: `${successRate}%`
    };
  }

  private mapRowToCampaignExecution(row: any): CampaignExecutionAttributes {
    return {
      id: row.id,
      trialCustomerId: row.trial_customer_id,
      campaignDay: row.campaign_day as CampaignDay,
      campaignName: row.campaign_name,
      status: row.status as CampaignStatus,
      sentAt: row.sent_at,
      channels: row.channels || [],
      content: row.content || {},
      errorMessage: row.error_message,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private camelToSnakeCase(str: string): string {
    return str.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
  }
}

