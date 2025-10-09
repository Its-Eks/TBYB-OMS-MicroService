import express from 'express';
import axios from 'axios';
import dotenv from 'dotenv';
import cors from 'cors';
import { pgPool, testConnection } from './config/database.ts';
import { connectMongo, ensureDefaultTemplates } from './config/mongo.ts';
import { logger } from './utils/logger.ts';
import { initializeTrialRoutes } from './routes/trialRoutes.ts';
import { TrialController } from './controllers/TrialController.ts';
import { CampaignScheduler } from './jobs/CampaignScheduler.ts';
import { ExpiryChecker } from './jobs/ExpiryChecker.ts';
import { CronStateAdvancer } from './jobs/CronStateAdvancer.ts';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3008;
const OMS_BACKEND_URL = process.env.OMS_BACKEND_URL || 'http://localhost:3003';
const OMS_BACKEND_TOKEN = process.env.OMS_BACKEND_TOKEN || '';
const OMS_BACKEND_HEALTH_PATH = process.env.OMS_BACKEND_HEALTH_PATH || '/health/ping';

// Middleware
app.use(cors({
  origin: process.env.CORS_ORIGIN?.split(',') || ['http://localhost:3000', 'http://localhost:5173'],
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.get('User-Agent')
  });
  next();
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    const dbConnected = await testConnection();
    res.json({
      status: 'healthy',
      service: 'trial-management-service',
      database: dbConnected ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
      uptime: process.uptime()
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      service: 'trial-management-service',
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString()
    });
  }
});

// Initialize routes
const trialRoutes = initializeTrialRoutes(pgPool);
app.use('/api', trialRoutes);

// Hardwired aliases to ensure welcome trigger is always available
const trialController = new TrialController(pgPool);
app.post('/api/internal/trials/:id/welcome', (req, res) => trialController.sendWelcome(req, res));
app.post('/api/trials/:id/welcome', (req, res) => trialController.sendWelcome(req, res));

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    name: 'Trial Management Microservice',
    version: '1.0.0',
    status: 'running',
    endpoints: {
      health: '/health',
      trials: '/api/trials',
      analytics: '/api/trials/analytics'
    },
    timestamp: new Date().toISOString()
  });
});

// Internal: reseed/replace default templates without restart
app.post('/api/internal/templates/reseed', async (req, res) => {
  try {
    await ensureDefaultTemplates();
    res.json({ success: true, message: 'Templates reseeded (upserted)' });
  } catch (e: any) {
    logger.error('Template reseed failed:', e);
    res.status(500).json({ success: false, error: e?.message || 'Template reseed failed' });
  }
});

// Error handling middleware
app.use((error: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error('Unhandled error:', error);
  res.status(500).json({
    success: false,
    error: 'Internal server error',
    timestamp: new Date().toISOString()
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found',
    path: req.path,
    timestamp: new Date().toISOString()
  });
});

// Initialize background jobs
let campaignScheduler: CampaignScheduler;
let expiryChecker: ExpiryChecker;
let stateAdvancer: CronStateAdvancer;

async function startServer() {
  try {
    // Test database connection
    const dbConnected = await testConnection();
    if (!dbConnected) {
      throw new Error('Failed to connect to database');
    }

    // Ensure schema exists (idempotent)
    try {
      await pgPool.query(`
        CREATE TABLE IF NOT EXISTS trial_customers (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          customer_id UUID NOT NULL,
          order_id UUID NULL,
          email TEXT NOT NULL,
          phone TEXT NOT NULL,
          trial_start_date TIMESTAMP NOT NULL,
          trial_end_date TIMESTAMP NOT NULL,
          days_remaining INTEGER NOT NULL,
          status TEXT NOT NULL,
          engagement_level TEXT NOT NULL,
          engagement_score INTEGER NOT NULL,
          last_login_date TIMESTAMP NULL,
          total_data_usage_gb NUMERIC(10,2) NOT NULL DEFAULT 0,
          login_count INTEGER NOT NULL DEFAULT 0,
          converted_at TIMESTAMP NULL,
          converted_plan_id TEXT NULL,
          cancellation_reason TEXT NULL,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS campaign_executions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          trial_customer_id UUID NOT NULL REFERENCES trial_customers(id) ON DELETE CASCADE,
          campaign_day INTEGER NOT NULL,
          campaign_name TEXT NOT NULL,
          channels JSONB NOT NULL,
          content JSONB NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          error TEXT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_trial_customers_status ON trial_customers(status);
        CREATE INDEX IF NOT EXISTS idx_campaign_executions_trial ON campaign_executions(trial_customer_id);
      `);
    } catch (e) {
      logger.warn('Schema bootstrap failed or extension missing (gen_random_uuid). Proceeding if tables already exist.', e as any);
    }

    // Initialize background jobs
    campaignScheduler = new CampaignScheduler(pgPool);
    expiryChecker = new ExpiryChecker(pgPool);
    stateAdvancer = new CronStateAdvancer(pgPool);

    // Log test mode and start scheduled jobs
    const testMode = String(process.env.CAMPAIGN_TEST_MODE || 'false') === 'true';
    logger.info(`Campaign test mode: ${testMode}`);
    campaignScheduler.start();
    expiryChecker.start();
    stateAdvancer.start();

    // Start Express server
    app.listen(PORT, async () => {
      logger.info(`Trial Management Service running on port ${PORT}`);
      logger.info(`Health check: http://localhost:${PORT}/health`);
      logger.info(`API endpoints: http://localhost:${PORT}/api`);

      // Verify connectivity to OMS Backend (health or proxy path)
      try {
        const healthUrl = `${OMS_BACKEND_URL}${OMS_BACKEND_HEALTH_PATH}`;
        const resp = await axios.get(healthUrl, {
          timeout: 5000,
          headers: OMS_BACKEND_TOKEN ? { Authorization: `Bearer ${OMS_BACKEND_TOKEN}` } : undefined,
          validateStatus: () => true, // treat any HTTP status as reachable
        });
        const status = resp.status;
        if (status >= 200 && status < 300) {
          logger.info(`Connected to OMS Backend at ${healthUrl}`);
        } else {
          logger.info(`OMS Backend reachable at ${healthUrl} (status ${status})`);
        }
      } catch (err: any) {
        logger.warn(`Could not reach OMS Backend at ${OMS_BACKEND_URL}${OMS_BACKEND_HEALTH_PATH}: ${err?.message || err}`);
      }

      // Connect to Mongo and ensure default templates
      try {
        await connectMongo();
        await ensureDefaultTemplates();
        logger.info('Mongo connected and default campaign templates ensured');
      } catch (e: any) {
        logger.warn(`Mongo connection/templates seed failed: ${e?.message || e}`);
      }
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully...');
  
  if (campaignScheduler) {
    campaignScheduler.stop();
  }
  
  if (expiryChecker) {
    expiryChecker.stop();
  }
  if (stateAdvancer) {
    stateAdvancer.stop();
  }
  
  pgPool.end().then(() => {
    logger.info('Database connections closed');
    process.exit(0);
  }).catch((error) => {
    logger.error('Error closing database connections:', error);
    process.exit(1);
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully...');
  
  if (campaignScheduler) {
    campaignScheduler.stop();
  }
  
  if (expiryChecker) {
    expiryChecker.stop();
  }
  if (stateAdvancer) {
    stateAdvancer.stop();
  }
  
  pgPool.end().then(() => {
    logger.info('Database connections closed');
    process.exit(0);
  }).catch((error) => {
    logger.error('Error closing database connections:', error);
    process.exit(1);
  });
});

// Start the server
startServer();
