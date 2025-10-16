import express from 'express';
import axios from 'axios';
import dotenv from 'dotenv';
import cors from 'cors';
import { pgPool, testConnection } from './config/database';
import { connectMongo, ensureDefaultTemplates } from './config/mongo';
import { logger } from './utils/logger';
import { initializeTrialRoutes, getTrialController } from './routes/trialRoutes';
// import trialRoutes from './routes/trialRoutes';
import { initializeNotificationRoutes } from './routes/notifications';
// import notificationRoutes from './routes/notifications';
import { TrialController } from './controllers/TrialController';
// import trialRoutes from './routes/trialRoutes';
import { CampaignScheduler } from './jobs/CampaignScheduler';
import { ExpiryChecker } from './jobs/ExpiryChecker';
import { CronStateAdvancer } from './jobs/CronStateAdvancer';
import { JobScheduler } from './jobs/jobScheduler';
import { initNotification, sendEmail } from './utils/email';
// import notificationRoutes from './routes/notifications';  
// import trialRoutes from './routes/trialRoutes';
// import { TrialController } from './controllers/TrialController';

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
  console.log(`${req.method} ${req.path}`, {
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

// Initialize routes (mount notifications FIRST to avoid downstream router 404s)
const notificationRoutes = initializeNotificationRoutes();
app.use('/api', notificationRoutes);
console.log('[routes] Notifications mounted at /api/internal/send-email/test');
const trialRoutes = initializeTrialRoutes(pgPool);
app.use('/api', trialRoutes);

// Hardwired aliases to ensure welcome trigger is always available
// Use the same trialController instance from initializeTrialRoutes
const trialController = getTrialController();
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
      analytics: '/api/trials/analytics',
      sendEmailTest: '/api/internal/send-email/test'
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
    console.log('Template reseed failed:', e);
    res.status(500).json({ success: false, error: e?.message || 'Template reseed failed' });
  }
});

// (moved email test under notifications routes)

// Debug: list registered routes
app.get('/api/internal/_debug/routes', (req, res) => {
  // @ts-ignore
  const stack = app._router?.stack || [];
  const routes: any[] = [];
  stack.forEach((layer: any) => {
    if (layer.route && layer.route.path) {
      routes.push({ methods: layer.route.methods, path: layer.route.path });
    } else if (layer.name === 'router' && layer.handle?.stack) {
      layer.handle.stack.forEach((sublayer: any) => {
        const route = sublayer.route;
        if (route) {
          routes.push({ base: layer.regexp?.toString(), methods: route.methods, path: route.path });
        }
      });
    }
  });
  res.json({ success: true, routes });
});

// (routers already mounted above)

// Temporary direct test endpoints to validate routing
app.get('/api/internal/send-email/test', async (req, res) => {
  try {
    const to = (req.query?.to as string) || process.env.SMTP_TEST_TO;
    if (!to) {
      return res.status(400).json({ success: false, error: 'Provide "to" query or set SMTP_TEST_TO' });
    }
    await sendEmail({
      to,
      subject: 'TBYB Trial Service SMTP test (direct)',
      text: 'This is a test email from the Trial microservice (direct route).',
      html: '<p>This is a <b>test</b> email from the Trial microservice (direct route).</p>'
    });
    res.json({ success: true, message: `Direct test email sent to ${to}` });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to send direct test email' });
  }
});

app.post('/api/internal/send-email/test', async (req, res) => {
  try {
    const to = (req as any).body?.to || process.env.SMTP_TEST_TO;
    if (!to) {
      return res.status(400).json({ success: false, error: 'Provide "to" or set SMTP_TEST_TO' });
    }
    await sendEmail({
      to,
      subject: 'TBYB Trial Service SMTP test (direct)',
      text: 'This is a test email from the Trial microservice (direct route).',
      html: '<p>This is a <b>test</b> email from the Trial microservice (direct route).</p>'
    });
    res.json({ success: true, message: `Direct test email sent to ${to}` });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to send direct test email' });
  }
});

// Add endpoints to check and trigger campaign scheduler
app.get('/api/internal/campaign-scheduler/status', (req, res) => {
  if (!campaignScheduler) {
    return res.status(500).json({ running: false, message: 'CampaignScheduler not initialized' });
  }
  res.json({
    running: campaignScheduler.isCurrentlyRunning(),
    message: campaignScheduler.isCurrentlyRunning() ? 'CampaignScheduler is running' : 'CampaignScheduler is idle'
  });
});

app.post('/api/internal/campaign-scheduler/trigger', async (req, res) => {
  if (!campaignScheduler) {
    return res.status(500).json({ success: false, error: 'CampaignScheduler not initialized' });
  }
  try {
    await campaignScheduler.triggerManually();
    res.json({ success: true, message: 'CampaignScheduler triggered manually' });
  } catch (e) {
  res.status(500).json({ success: false, error: (e as any)?.message || 'Failed to trigger CampaignScheduler' });
  }
});

const jobScheduler = new JobScheduler(pgPool);

// Error handling middleware
app.use((error: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.log('Unhandled error:', error);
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

    // Initialize notifications (SMTP)
    await initNotification();

    // Initialize background jobs
    campaignScheduler = new CampaignScheduler(pgPool);
    expiryChecker = new ExpiryChecker(pgPool);
    stateAdvancer = new CronStateAdvancer(pgPool);

    // Initialize trial campaign service
    const { TrialCampaignService } = await import('./services/TrialCampaignService');
    const { EmailService } = await import('./services/EmailService');
    const emailService = new EmailService();
    const trialCampaignService = new TrialCampaignService(pgPool, emailService);
    
    // Run trial campaigns immediately on startup
    trialCampaignService.runDailyCampaigns();
    
    // Schedule daily trial campaign runs (every 24 hours)
    setInterval(() => {
      trialCampaignService.runDailyCampaigns();
    }, 24 * 60 * 60 * 1000); // 24 hours
    
    console.log('Trial campaign service started (daily)');

    // Log test mode and start scheduled jobs
    const testMode = String(process.env.CAMPAIGN_TEST_MODE || 'false') === 'true';
    console.log(`Campaign test mode: ${testMode}`);
    campaignScheduler.start();
    expiryChecker.start();
    stateAdvancer.start();

    // Start Express server
    app.listen(PORT, async () => {
      console.log(`Trial Management Service running on port ${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/health`);
      console.log(`API endpoints: http://localhost:${PORT}/api`);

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
          console.log(`Connected to OMS Backend at ${healthUrl}`);
        } else {
          console.log(`OMS Backend reachable at ${healthUrl} (status ${status})`);
        }
      } catch (err: any) {
        logger.warn(`Could not reach OMS Backend at ${OMS_BACKEND_URL}${OMS_BACKEND_HEALTH_PATH}: ${err?.message || err}`);
      }

      // Connect to Mongo and ensure default templates
      try {
        await connectMongo();
        await ensureDefaultTemplates();
        console.log('Mongo connected and default campaign templates ensured');
      } catch (e: any) {
        logger.warn(`Mongo connection/templates seed failed: ${e?.message || e}`);
      }
    });
    jobScheduler.startAll();

  } catch (error) {
    console.log('Failed to start server:', error);
    process.exit(1);
  }
}

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  jobScheduler.stopAll();
  pgPool.end();
  process.exit(0);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  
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
    console.log('Database connections closed');
    process.exit(0);
  }).catch((error) => {
    console.log('Error closing database connections:', error);
    process.exit(1);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully...');
  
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
    console.log('Database connections closed');
    process.exit(0);
  }).catch((error) => {
    console.log('Error closing database connections:', error);
    process.exit(1);
  });
});

// Start the server
startServer();
