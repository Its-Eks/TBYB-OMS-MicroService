import { Pool } from 'pg';

export const TrialStatus = {
  ACTIVE: 'ACTIVE',
  EXPIRING: 'EXPIRING',
  CONVERTED: 'CONVERTED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED'
} as const;

export type TrialStatus = typeof TrialStatus[keyof typeof TrialStatus];

export const EngagementLevel = {
  HOT: 'HOT',       // High usage, active
  WARM: 'WARM',     // Moderate usage
  COLD: 'COLD'      // Low/no usage
} as const;

export type EngagementLevel = typeof EngagementLevel[keyof typeof EngagementLevel];

export interface TrialCustomerAttributes {
  id: string;
  customerId: string;
  orderId: string;
  email: string;
  phone: string;
  trialStartDate: Date;
  trialEndDate: Date;
  daysRemaining: number;
  status: TrialStatus;
  engagementLevel: EngagementLevel;
  engagementScore: number; // 0-100
  lastLoginDate?: Date;
  totalDataUsageGB: number;
  loginCount: number;
  convertedAt?: Date;
  convertedPlanId?: string;
  cancellationReason?: string;
  metadata: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface CreateTrialCustomerData {
  customerId: string;
  orderId?: string | null;
  email: string;
  phone: string;
  serviceType?: string; // Add service type support
  metadata?: Record<string, unknown>;
}

export class TrialCustomer {
  private db: Pool;

  constructor(db: Pool) {
    this.db = db;
  }

  async create(data: CreateTrialCustomerData): Promise<TrialCustomerAttributes> {
    const trialStartDate = new Date();
    const trialEndDate = new Date(trialStartDate);
    trialEndDate.setDate(trialEndDate.getDate() + 30);

    const query = `
      INSERT INTO trial_customers (
        customer_id, order_id, email, phone, trial_start_date, trial_end_date,
        days_remaining, status, engagement_level, engagement_score,
        total_data_usage_gb, login_count, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `;

    // Include service type in metadata
    const metadata = {
      ...data.metadata,
      serviceType: data.serviceType || 'Fiber'
    };

    const values = [
      data.customerId,
      data.orderId ?? null,
      data.email,
      data.phone,
      trialStartDate,
      trialEndDate,
      30, // days_remaining
      TrialStatus.ACTIVE,
      EngagementLevel.WARM,
      50, // engagement_score
      0, // total_data_usage_gb
      0, // login_count
      JSON.stringify(metadata) // metadata with service type
    ];

    const result = await this.db.query(query, values);
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async findById(id: string): Promise<TrialCustomerAttributes | null> {
    const query = 'SELECT * FROM trial_customers WHERE id = $1';
    const result = await this.db.query(query, [id]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async findByCustomerId(customerId: string): Promise<TrialCustomerAttributes | null> {
    const query = 'SELECT * FROM trial_customers WHERE customer_id = $1';
    const result = await this.db.query(query, [customerId]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async findByOrderId(orderId: string): Promise<TrialCustomerAttributes | null> {
    const query = 'SELECT * FROM trial_customers WHERE order_id = $1';
    const result = await this.db.query(query, [orderId]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async findByStatus(status: TrialStatus): Promise<TrialCustomerAttributes[]> {
    const query = 'SELECT * FROM trial_customers WHERE status = $1 ORDER BY created_at DESC';
    const result = await this.db.query(query, [status]);
    
    return result.rows.map(row => this.mapRowToTrialCustomer(row));
  }

  async findExpiringTrials(): Promise<TrialCustomerAttributes[]> {
    const query = `
      SELECT * FROM trial_customers 
      WHERE status IN ($1, $2) AND days_remaining <= 3
      ORDER BY days_remaining ASC
    `;
    const result = await this.db.query(query, [TrialStatus.ACTIVE, TrialStatus.EXPIRING]);
    
    return result.rows.map(row => this.mapRowToTrialCustomer(row));
  }

  async update(id: string, updates: Partial<TrialCustomerAttributes>): Promise<TrialCustomerAttributes | null> {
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
      UPDATE trial_customers 
      SET ${setClause.join(', ')}
      WHERE id = $${paramCount}
      RETURNING *
    `;

    const result = await this.db.query(query, values);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async createTrialCustomerData(data: CreateTrialCustomerData): Promise<TrialCustomerAttributes> {
    const trialStartDate = new Date();
    const trialEndDate = new Date(trialStartDate);
    trialEndDate.setDate(trialEndDate.getDate() + 30);
    
    
    const query = `
      INSERT INTO trial_customers (customer_id, order_id, email, phone, trial_start_date, trial_end_date, days_remaining, status, engagement_level, engagement_score, total_data_usage_gb, login_count, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `;
    
    const values = [
      data.customerId,
      data.orderId,
      data.email,
      data.phone,
      trialStartDate,
      trialEndDate,
      data.daysRemaining,
      data.status,
      data.engagementLevel,
      data.engagementScore,
      data.totalDataUsageGB,
      data.loginCount,
      data.metadata
    ];
    
    const result = await this.db.query(query, values);
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async updateDaysRemaining(): Promise<void> {
    const query = `
      UPDATE trial_customers 
      SET 
        days_remaining = GREATEST(0, EXTRACT(DAY FROM (trial_end_date - NOW()))::INTEGER),
        status = CASE 
          WHEN EXTRACT(DAY FROM (trial_end_date - NOW()))::INTEGER <= 0 THEN $1
          WHEN EXTRACT(DAY FROM (trial_end_date - NOW()))::INTEGER <= 3 THEN $2
          ELSE status
        END,
        updated_at = NOW()
      WHERE status IN ($3, $4)
    `;
    
    await this.db.query(query, [
      TrialStatus.EXPIRED,
      TrialStatus.EXPIRING,
      TrialStatus.ACTIVE,
      TrialStatus.EXPIRING
    ]);
  }

  async updateMetadata(id: string, metadata: Record<string, unknown>): Promise<TrialCustomerAttributes> {
    // First get the existing metadata to merge with
    const existingQuery = `
      SELECT metadata FROM trial_customers WHERE id = $1
    `;
    const existingResult = await this.db.query(existingQuery, [id]);
    
    if (existingResult.rows.length === 0) {
      throw new Error('Trial customer not found');
    }
    
    // Merge existing metadata with new metadata
    const existingMetadata = existingResult.rows[0].metadata || {};
    const mergedMetadata = {
      ...existingMetadata,
      ...metadata,
      // Ensure orderData is also merged if it exists
      orderData: {
        ...(existingMetadata.orderData || {}),
        ...(metadata.orderData || {})
      }
    };
    
    const query = `
      UPDATE trial_customers 
      SET metadata = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING *
    `;
    
    const result = await this.db.query(query, [JSON.stringify(mergedMetadata), id]);
    
    if (result.rows.length === 0) {
      throw new Error('Trial customer not found');
    }
    
    return this.mapRowToTrialCustomer(result.rows[0]);
  }

  async getAnalytics(): Promise<{
    totalTrials: number;
    activeTrials: number;
    convertedTrials: number;
    expiredTrials: number;
    conversionRate: string;
  }> {
    try {
      // Check if trial_customers table exists
      const tableCheck = await this.db.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_name = 'trial_customers'
        );
      `);
      
      if (!tableCheck.rows[0].exists) {
        console.warn('trial_customers table does not exist, returning default analytics');
        return {
          totalTrials: 0,
          activeTrials: 0,
          convertedTrials: 0,
          expiredTrials: 0,
          conversionRate: '0.00'
        };
      }

      const query = `
        SELECT 
          COUNT(*) as total_trials,
          COUNT(CASE WHEN status = $1 THEN 1 END) as active_trials,
          COUNT(CASE WHEN status = $2 THEN 1 END) as converted_trials,
          COUNT(CASE WHEN status = $3 THEN 1 END) as expired_trials
        FROM trial_customers
      `;
      
      const result = await this.db.query(query, [
        TrialStatus.ACTIVE,
        TrialStatus.CONVERTED,
        TrialStatus.EXPIRED
      ]);
      
      const row = result.rows[0];
      const totalTrials = parseInt(row.total_trials);
      const convertedTrials = parseInt(row.converted_trials);
      const conversionRate = totalTrials > 0 
        ? ((convertedTrials / totalTrials) * 100).toFixed(2) 
        : '0.00';
      
      return {
      totalTrials,
      activeTrials: parseInt(row.active_trials),
      convertedTrials,
      expiredTrials: parseInt(row.expired_trials),
      conversionRate: `${conversionRate}%`
    };
    } catch (error) {
      console.error('Error getting trial analytics:', error);
      return {
        totalTrials: 0,
        activeTrials: 0,
        convertedTrials: 0,
        expiredTrials: 0,
        conversionRate: '0.00'
      };
    }
  }

  private mapRowToTrialCustomer(row: any): TrialCustomerAttributes {
    return {
      id: row.id,
      customerId: row.customer_id,
      orderId: row.order_id,
      email: row.email,
      phone: row.phone,
      trialStartDate: row.trial_start_date,
      trialEndDate: row.trial_end_date,
      daysRemaining: row.days_remaining,
      status: row.status as TrialStatus,
      engagementLevel: row.engagement_level as EngagementLevel,
      engagementScore: Number(row.engagement_score),
      lastLoginDate: row.last_login_date,
      totalDataUsageGB: row.total_data_usage_gb != null ? parseFloat(row.total_data_usage_gb) : 0,
      loginCount: row.login_count,
      convertedAt: row.converted_at,
      convertedPlanId: row.converted_plan_id,
      cancellationReason: row.cancellation_reason,
      metadata: row.metadata || {},
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private camelToSnakeCase(str: string): string {
    // Handle known acronyms and exceptions first
    if (str === 'totalDataUsageGB') return 'total_data_usage_gb';
    return str.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
  }
}
