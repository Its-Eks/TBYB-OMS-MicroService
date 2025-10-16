import { Router, type Request, type Response, type NextFunction } from 'express';
import { Pool } from 'pg';
import { TrialController } from '../controllers/TrialController.ts';

const router = Router();

// Initialize controller with database connection
let trialController: TrialController;

export function initializeTrialRoutes(db: Pool): Router {
  trialController = new TrialController(db);
  return router;
}

// Export the router directly as well
export function getTrialController(): TrialController {
  return trialController;
}

// Basic UUID v4 validator for route params
function validateUuidParam(paramName: string) {
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return (req: Request, res: Response, next: NextFunction) => {
    const value = (req.params as any)[paramName];
    if (!value || !uuidV4.test(value)) {
      res.status(400).json({ success: false, error: `${paramName} must be a valid UUIDv4` });
      return;
    }
    next();
  };
}

// Diagnostics: list registered router paths
router.get('/_routes', (_req, res) => {
  // @ts-ignore inspecting internal stack for debugging
  const routes = (router as any).stack
    .filter((layer: any) => layer.route)
    .map((layer: any) => {
      const methods = Object.keys(layer.route.methods || {}).map(m => m.toUpperCase());
      return { methods, path: layer.route.path };
    });
  res.json({ routes });
});

// Health check
router.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    service: 'trial-management-service',
    timestamp: new Date().toISOString()
  });
});

// Public API endpoints (will be proxied through OMS Backend)
// IMPORTANT: Specific routes must come before parametric routes to avoid shadowing
router.get('/trials/status/active', (req, res) => trialController.getActiveTrials(req, res));
router.get('/trials/status/expiring', (req, res) => trialController.getExpiringTrials(req, res));
router.get('/trials/analytics', (req, res) => trialController.getTrialAnalytics(req, res));
router.get('/trials/customer/:customerId', validateUuidParam('customerId'), (req, res) => trialController.getTrialByCustomerId(req, res));
router.get('/trials/workflow/by-order/:orderId', validateUuidParam('orderId'), (req, res) => trialController.getWorkflowByOrder(req, res));
// Removed: router.get('/trials/:id/workflow', validateUuidParam('id'), (req, res) => trialController.getWorkflow(req, res));
router.get('/trials/:id/history', validateUuidParam('id'), (req, res) => trialController.getTrialHistory(req, res));
router.post('/trials/:id/workflow/transition', validateUuidParam('id'), (req, res) => trialController.transitionWorkflow(req, res));
router.post('/trials/:id/campaigns/execute', validateUuidParam('id'), (req, res) => trialController.executeCampaign(req, res));
router.get('/trials/:id', validateUuidParam('id'), (req, res) => trialController.getTrialById(req, res));
// Per-order campaign summary
router.get('/trials/order/:orderId/campaigns/summary', validateUuidParam('orderId'), (req, res) => trialController.getCampaignSummaryByOrder(req, res));

// Trial management endpoints
router.post('/trials/:id/convert', validateUuidParam('id'), (req, res) => trialController.convertTrial(req, res));
router.post('/trials/:id/cancel', validateUuidParam('id'), (req, res) => trialController.cancelTrial(req, res));

// Internal endpoints for OMS Backend integration
router.post('/internal/trials', (req, res) => trialController.createTrialInternal(req, res));
router.put('/internal/trials/:id', validateUuidParam('id'), (req, res) => trialController.updateTrialInternal(req, res));
router.post('/internal/trials/:id/usage', validateUuidParam('id'), (req, res) => trialController.recordUsageInternal(req, res));
router.post('/internal/trials/:id/login', validateUuidParam('id'), (req, res) => trialController.recordLoginInternal(req, res));
router.post('/internal/trials/:id/transition', validateUuidParam('id'), (req, res) => trialController.transition(req, res));
// SMTP test route - force send welcome
router.post('/internal/trials/:id/welcome', validateUuidParam('id'), (req, res) => trialController.sendWelcome(req, res));
// Alias for convenience (without /internal) if needed by clients
router.post('/trials/:id/welcome', validateUuidParam('id'), (req, res) => trialController.sendWelcome(req, res));
// INTERNAL: Simulate workflow state change and trigger email
router.post('/internal/trials/:id/simulate-state', validateUuidParam('id'), (req, res) => trialController.simulateWorkflowEmail(req, res));
// Internal: campaign triggers for testing
router.post('/internal/campaigns/execute', (req, res) => trialController.executeDailyCampaignsInternal(req, res));
router.post('/internal/campaigns/execute/:day', (req, res) => trialController.executeCampaignForDayInternal(req, res));
router.get('/internal/campaigns/preview/:day', (req, res) => trialController.previewEligibleForDay(req, res));

