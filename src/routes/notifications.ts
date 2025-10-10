import express from 'express';
import { sendEmail } from '../utils/email';
import { connectMongo } from '../config/mongo';
import { EmailService } from '../services/EmailService';

export function initializeNotificationRoutes() {
  const router = express.Router();

  // POST test email
  router.post('/internal/send-email/test', async (req, res) => {
    try {
      const to = (req as any).body?.to || process.env.SMTP_TEST_TO;
      if (!to) {
        return res.status(400).json({ success: false, error: 'Provide "to" or set SMTP_TEST_TO' });
      }
      await sendEmail({
        to,
        subject: 'TBYB Trial Service SMTP test',
        text: 'This is a test email from the Trial microservice.',
        html: '<p>This is a <b>test</b> email from the Trial microservice.</p>'
      });
      res.json({ success: true, message: `Test email sent to ${to}` });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to send test email' });
    }
  });

  // GET test email (convenience)
  router.get('/internal/send-email/test', async (req, res) => {
    try {
      const to = (req.query?.to as string) || process.env.SMTP_TEST_TO;
      if (!to) {
        return res.status(400).json({ success: false, error: 'Provide "to" query or set SMTP_TEST_TO' });
      }
      await sendEmail({
        to,
        subject: 'TBYB Trial Service SMTP test',
        text: 'This is a test email from the Trial microservice (GET).',
        html: '<p>This is a <b>test</b> email from the Trial microservice (GET).</p>'
      });
      res.json({ success: true, message: `Test email sent to ${to}` });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to send test email' });
    }
  });

  // POST trigger installation scheduled email
  router.post('/internal/workflow/installation-scheduled', async (req, res) => {
    try {
      const { 
        trialCustomerId,
        installationDate = '2025-01-20',
        installationTime = '9:00 AM - 12:00 PM',
        technicianName = 'Mike Johnson',
        technicianPhone = '+27 82 555 1234'
      } = req.body;

      if (!trialCustomerId) {
        return res.status(400).json({ 
          success: false, 
          error: 'trialCustomerId is required' 
        });
      }

      const { pgPool } = await import('../config/database');
      const { TrialManagementService } = await import('../services/TrialManagementService');
      
      const trialService = new TrialManagementService(pgPool);
      
      await trialService.sendInstallationScheduledEmail(trialCustomerId, {
        installationDate,
        installationTime,
        technicianName,
        technicianPhone
      });

      res.json({ 
        success: true, 
        message: 'Installation scheduled email sent',
        data: {
          trialCustomerId,
          installationDate,
          installationTime,
          technicianName,
          technicianPhone
        }
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to send installation scheduled email' });
    }
  });

  // POST trigger installation completed email
  router.post('/internal/workflow/installation-completed', async (req, res) => {
    try {
      const { 
        trialCustomerId,
        wifiNetwork = 'XNEXT-Fiber-123',
        wifiPassword = 'SecurePass456'
      } = req.body;

      if (!trialCustomerId) {
        return res.status(400).json({ 
          success: false, 
          error: 'trialCustomerId is required' 
        });
      }

      const { pgPool } = await import('../config/database');
      const { TrialManagementService } = await import('../services/TrialManagementService');
      
      const trialService = new TrialManagementService(pgPool);
      
      await trialService.sendInstallationCompletedEmail(trialCustomerId, {
        wifiNetwork,
        wifiPassword
      });

      res.json({ 
        success: true, 
        message: 'Installation completed email sent',
        data: {
          trialCustomerId,
          wifiNetwork,
          wifiPassword
        }
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to send installation completed email' });
    }
  });

  // POST test complete onboarding workflow
  router.post('/internal/test-onboarding', async (req, res) => {
    try {
      const { 
        name = 'John Doe', 
        email = 'xolinxiweni@gmail.com', 
        phone = '+27 82 123 4567',
        customerId = 'test-customer-123',
        orderId = 'test-order-456',
        serviceAddress = '123 Main Street, Johannesburg',
        packageName = 'Fiber 100Mbps Package'
      } = req.body;

      // Create a test trial customer
      const { pgPool } = await import('../config/database');
      const { TrialManagementService } = await import('../services/TrialManagementService');
      
      const trialService = new TrialManagementService(pgPool);
      
      const trial = await trialService.createTrialCustomer({
        customerId,
        orderId,
        email,
        phone,
        metadata: {
          name,
          customer_name: name,
          service_address: serviceAddress,
          package_name: packageName,
          device_count: '3',
          avg_speed: '100'
        }
      });

      res.json({ 
        success: true, 
        message: 'Onboarding workflow triggered',
        trial: {
          id: trial.id,
          email: trial.email,
          name: name,
          trialEndDate: trial.trialEndDate
        }
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to test onboarding workflow' });
    }
  });

  // POST test email template
  router.post('/internal/send-email/template', async (req, res) => {
    try {
      const { templateKey, to, name = 'Test User', daysRemaining = 15 } = req.body;
      if (!templateKey || !to) {
        return res.status(400).json({ 
          success: false, 
          error: 'Provide templateKey and to. Optional: name, daysRemaining' 
        });
      }

      const { templates } = await connectMongo();
      const template = await templates.findOne({ key: templateKey, channel: 'email' });
      
      if (!template) {
        return res.status(404).json({ 
          success: false, 
          error: `Template not found: ${templateKey}`,
          availableTemplates: ['trial_day7_checkin', 'trial_day14_value', 'trial_day21_decision', 'trial_day28_final', 'trial_welcome']
        });
      }

      const emailService = new EmailService();
      
      // Replace tokens in template
      const replaceTokens = (s: string) => s
        .replace(/\{\{name\}\}/g, name)
        .replace(/\{\{daysRemaining\}\}/g, String(daysRemaining))
        .replace(/\{\{conversionUrl\}\}/g, `https://portal.isp.com/convert/test-id`)
        .replace(/\{\{usageStats\.dataUsed\}\}/g, '25.5')
        .replace(/\{\{usageStats\.loginCount\}\}/g, '12')
        .replace(/\{\{usageStats\.deviceCount\}\}/g, '3')
        .replace(/\{\{usageStats\.avgSpeed\}\}/g, '100')
        .replace(/\{\{trialEndDate\}\}/g, new Date(Date.now() + daysRemaining * 24 * 60 * 60 * 1000).toISOString().slice(0,10))
        .replace(/\{\{supportPhone\}\}/g, '+27 11 123 4567')
        .replace(/\{\{supportEmail\}\}/g, 'support@xnext.co.za')
        .replace(/\{\{companyName\}\}/g, 'XNEXT ISP')
        .replace(/\{\{orderNumber\}\}/g, 'TEST-ORDER-123')
        .replace(/\{\{serviceAddress\}\}/g, '123 Test Street, Johannesburg')
        .replace(/\{\{packageName\}\}/g, 'Fiber Internet Package')
        .replace(/\{\{installationDate\}\}/g, '2025-01-22')
        .replace(/\{\{installationTime\}\}/g, '2:00 PM - 5:00 PM')
        .replace(/\{\{technicianName\}\}/g, 'Mike Johnson')
        .replace(/\{\{technicianPhone\}\}/g, '+27 82 555 1234')
        .replace(/\{\{wifiNetwork\}\}/g, 'XNEXT-Fiber-Test')
        .replace(/\{\{wifiPassword\}\}/g, 'TestPassword123');

      const subject = replaceTokens(template.subject || 'Test Email');
      const html = template.html ? replaceTokens(template.html) : undefined;
      const text = template.text ? replaceTokens(template.text) : undefined;

      await emailService.sendEmail({
        to,
        subject,
        html,
        text
      });

      res.json({ 
        success: true, 
        message: `Template email sent to ${to}`,
        template: {
          key: templateKey,
          subject,
          hasHtml: !!html,
          hasText: !!text
        }
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to send template email' });
    }
  });

  return router;
}


