import { MongoClient, type Db, type Collection } from 'mongodb';
import dotenv from 'dotenv';
dotenv.config();

export interface MongoConnections {
  client: MongoClient;
  db: Db;
  templates: Collection;
  settings: Collection;
}

let cached: MongoConnections | null = null;

export async function connectMongo(): Promise<MongoConnections> {
  if (cached) return cached;

  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017';
  const dbName = process.env.MONGO_DB_NAME || 'trial_management';

  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const templates = db.collection('campaign_templates');
  const settings = db.collection('system_settings');

  cached = { client, db, templates, settings };
  return cached;
}

export async function ensureDefaultTemplates(): Promise<void> {
  const { templates } = await connectMongo();
  const defaults = [
    {
      key: 'trial_welcome',
      channel: 'email',
      subject: '🎉 Welcome to your 30‑day Fiber Trial, {{name}}!',
      html:
        '<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:680px;margin:0 auto;padding:24px;background:#0f172a;color:#f8fafc;">\n' +
        '  <div style="text-align:center;margin-bottom:24px;">\n' +
        '    <div style="display:inline-block;padding:10px 16px;border-radius:999px;background:linear-gradient(90deg,#22d3ee,#a78bfa);color:#0f172a;font-weight:700;">Try‑Before‑You‑Buy</div>\n' +
        '  </div>\n' +
        '  <div style="background:#111827;border:1px solid #1f2937;border-radius:16px;padding:28px;">\n' +
        '    <h1 style="margin:0 0 12px;font-size:24px;line-height:32px;color:#e5e7eb;">Welcome, {{name}} 👋</h1>\n' +
        '    <p style="margin:0 0 16px;font-size:14px;color:#9ca3af;">Your 30‑day free trial is now <span style="color:#34d399;">active</span>. It ends on <strong style="color:#f3f4f6;">{{trialEndDate}}</strong>.</p>\n' +
        '    <div style="margin:20px 0;padding:16px;border:1px dashed #374151;border-radius:12px;background:#0b1220;">\n' +
        '      <p style="margin:0 0 8px;color:#cbd5e1;font-weight:600;">What to expect</p>\n' +
        '      <ul style="margin:0;padding-left:18px;color:#94a3b8;">\n' +
        '        <li>Lightning‑fast fiber performance</li>\n' +
        '        <li>No commitment during trial</li>\n' +
        '        <li>Helpful tips on days 7, 14, 21 and 28</li>\n' +
        '      </ul>\n' +
        '    </div>\n' +
        '    <div style="text-align:center;margin:24px 0;">\n' +
        '      <p style="margin:0;color:#9ca3af;font-size:14px;">Your trial is now active and ready to use!</p>\n' +
        '    </div>\n' +
        '    <p style="margin:0;color:#9ca3af;">Convert anytime to keep everything exactly as you set it up — no downtime.</p>\n' +
        '  </div>\n' +
        '  <p style="margin:16px 0 0;text-align:center;color:#64748b;font-size:12px;">You are receiving this because a trial was created for your account.</p>\n' +
        '</div>',
      text: 'Welcome {{name}}! Your 30‑day trial ends on {{trialEndDate}}. Your trial is now active and ready to use!'
    },
    { key: 'trial_day7_welcome', channel: 'email', subject: 'How is your trial going?', html: '<p>Hi {{name}}, {{daysRemaining}} days left. Explore more features.</p>', text: 'Hi {{name}}, {{daysRemaining}} days left.' },
    {
      key: 'trial_day14_value', channel: 'email',
      subject: "You're halfway through - here's what you've used",
      html: "<!DOCTYPE html><html><head><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px}h1{font-size:24px;font-weight:600;margin:0 0 24px 0}p{margin:0 0 16px 0}.highlight{background:#f5f5f5;padding:24px;margin:24px 0;border-radius:8px;text-align:center}.stat-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:16px 0}.stat-box{text-align:center;padding:16px}.stat-value{font-size:32px;font-weight:600;display:block;margin-bottom:4px}.stat-label{font-size:14px;color:#666}.features{margin:24px 0;background:#fff;border:1px solid #e5e5e5;border-radius:8px;padding:20px}.feature-item{padding:12px 0;border-bottom:1px solid #e5e5e5}.feature-item:last-child{border-bottom:none}.cta-box{text-align:center;margin:24px 0}.cta{display:inline-block;background:#1a1a1a;color:#fff;padding:12px 24px;text-decoration:none;border-radius:4px;font-weight:600}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #e5e5e5;font-size:14px;color:#666}</style></head><body><h1>{{name}}, here's what you've done with your connection</h1><p>You're halfway through your trial. Here's a snapshot of your usage:</p><div class='highlight'><div class='stat-grid'><div class='stat-box'><span class='stat-value'>{{usageStats.dataUsed}}</span><span class='stat-label'>GB used</span></div><div class='stat-box'><span class='stat-value'>{{usageStats.deviceCount}}</span><span class='stat-label'>devices connected</span></div></div></div><p>Most people don't realize fiber can handle this much without slowing down during peak hours. That's the difference you're getting.</p><div class='features'><p style='font-weight:600;margin-bottom:12px'>What you're also getting:</p><div class='feature-item'>✓ No throttling during peak hours</div><div class='feature-item'>✓ Direct support line (no ticket system)</div><div class='feature-item'>✓ No long-term contracts</div><div class='feature-item'>✓ Same price after trial ends</div></div><p>You've got {{daysRemaining}} days left in your trial. Want to keep this going?</p><div class='cta-box'><a href='{{conversionUrl}}' class='cta'>Convert to paid plan</a></div><p style='font-size:14px;color:#666;text-align:center'>Still testing? That's fine. Use the full 30 days.</p><div class='footer'>{{companyName}} Support Team</div></body></html>",
      text: "{{name}}, here's what you've done with your connection\n\nYou're halfway through your trial. Here's your usage:\n\n{{usageStats.dataUsed}} GB used\n{{usageStats.deviceCount}} devices connected\n\nMost people don't realize fiber can handle this much without slowing down during peak hours. That's the difference you're getting.\n\nWhat you're also getting:\n✓ No throttling during peak hours\n✓ Direct support line (no ticket system)\n✓ No long-term contracts\n✓ Same price after trial ends\n\nYou've got {{daysRemaining}} days left. Want to keep this going?\n\nConvert to paid plan: {{conversionUrl}}\n\nStill testing? That's fine. Use the full 30 days.\n\n{{companyName}} Support Team"
    },
    { key: 'trial_day21_nudge', channel: 'email', subject: 'Special offer for you', html: '<p>Hi {{name}}, don\'t miss out. Convert now: <a href="{{conversionUrl}}">Convert</a></p>', text: 'Convert now: {{conversionUrl}}' },
    {
      key: 'trial_day28_final', channel: 'email',
      subject: 'Your internet disconnects in 2 days',
      html: "<!DOCTYPE html><html><head><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px}h1{font-size:24px;font-weight:600;margin:0 0 24px 0}p{margin:0 0 16px 0}.urgent{background:#1a1a1a;color:#fff;padding:24px;margin:24px 0;border-radius:8px;text-align:center}.urgent p{color:#fff}.cta-white{display:inline-block;background:#fff;color:#1a1a1a;padding:12px 32px;text-decoration:none;border-radius:4px;margin:16px 0;font-weight:600}.info-box{background:#f5f5f5;padding:20px;margin:24px 0;border-radius:8px}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #e5e5e5;font-size:14px;color:#666}</style></head><body><h1>{{name}}, your trial ends in 2 days</h1><p>Your internet will disconnect on {{trialEndDate}} unless you convert to a paid plan.</p><div class='urgent'><p style='margin-bottom:8px;font-weight:600;font-size:18px'>Keep your connection active</p><p style='margin-bottom:16px;font-size:14px'>Convert now to avoid any interruption</p><a href='{{conversionUrl}}' class='cta-white'>Choose your plan</a></div><p>If you convert today, nothing changes - same connection, same speed, same everything. You just keep what you've been using.</p><div class='info-box'><p style='margin:0'><strong>Need help deciding?</strong> Call us at {{supportPhone}} or reply to this email. We can answer questions about plans, pricing, or anything else.</p></div><p style='font-size:14px;color:#666'>If we don't hear from you by {{trialEndDate}}, your service will be disconnected and you'll need to place a new order to reconnect.</p><div class='footer'>{{companyName}} Support Team</div></body></html>",
      text: "{{name}}, your trial ends in 2 days\n\nYour internet will disconnect on {{trialEndDate}} unless you convert to a paid plan.\n\n→ Keep your connection active\nConvert now to avoid any interruption\n{{conversionUrl}}\n\nIf you convert today, nothing changes - same connection, same speed. You just keep what you've been using.\n\nNeed help deciding? Call us at {{supportPhone}} or reply to this email.\n\nIf we don't hear from you by {{trialEndDate}}, your service will be disconnected and you'll need to place a new order to reconnect.\n\n{{companyName}} Support Team"
    }
    ,
    // New richer templates provided by user (upsert/replace existing by key)
    {
      key: 'trial_order_created', channel: 'email',
      subject: "We've got your order - here's what happens next",
      html: "<!DOCTYPE html><html><head><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px}h1{font-size:24px;font-weight:600;margin:0 0 24px 0}p{margin:0 0 16px 0}.order-box{background:#f5f5f5;padding:20px;margin:24px 0;border-radius:8px}.row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #e5e5e5}.row:last-child{border-bottom:none}.label{color:#666;font-size:14px}.value{font-weight:600}.timeline{margin:32px 0}.timeline-step{padding:16px 0;border-left:2px solid #e5e5e5;padding-left:20px;margin-left:8px;position:relative}.timeline-step:before{content:'';width:16px;height:16px;border-radius:50%;background:#fff;border:2px solid #1a1a1a;position:absolute;left:-9px;top:18px}.timeline-step.active:before{background:#1a1a1a}.timeline-step .step-title{font-weight:600;margin-bottom:4px}.timeline-step .step-desc{font-size:14px;color:#666}.contact-box{border:1px solid #e5e5e5;padding:20px;margin:24px 0;border-radius:8px}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #e5e5e5;font-size:14px;color:#666}</style></head><body><h1>Thanks {{name}}, we've received your order</h1><p>Your 30-day free trial starts as soon as your internet is installed. Here's what to expect:</p><div class='order-box'><div class='row'><span class='label'>Order number</span><span class='value'>{{orderNumber}}</span></div><div class='row'><span class='label'>Service address</span><span class='value'>{{serviceAddress}}</span></div><div class='row'><span class='label'>Package</span><span class='value'>{{packageName}}</span></div><div class='row'><span class='label'>Trial ends</span><span class='value'>{{trialEndDate}}</span></div></div><div class='timeline'><div class='timeline-step active'><div class='step-title'>Order received</div><div class='step-desc'>We're checking availability at your address now</div></div><div class='timeline-step'><div class='step-title'>Installation scheduled</div><div class='step-desc'>We'll contact you within 2 business days to book your installation</div></div><div class='timeline-step'><div class='step-title'>Installation complete</div><div class='step-desc'>Technician will set everything up and test your connection</div></div><div class='timeline-step'><div class='step-title'>30-day trial begins</div><div class='step-desc'>Use everything - no payment needed until trial ends</div></div></div><div class='contact-box'><p style='margin-bottom:12px;font-weight:600'>Need to reach us?</p><p style='margin:0;font-size:14px'>Phone: {{supportPhone}}<br>Email: {{supportEmail}}<br>Reference: {{orderNumber}}</p></div><p>We'll email you again once we've scheduled your installation date.</p><div class='footer'>{{companyName}} Orders Team</div></body></html>",
      text: "Thanks {{name}}, we've received your order\n\nYour 30-day free trial starts as soon as your internet is installed.\n\nOrder Details:\n- Order number: {{orderNumber}}\n- Service address: {{serviceAddress}}\n- Package: {{packageName}}\n- Trial ends: {{trialEndDate}}\n\nWhat happens next:\n\n1. Order received (complete)\n   We're checking availability at your address now\n\n2. Installation scheduled\n   We'll contact you within 2 business days to book your installation\n\n3. Installation complete\n   Technician will set everything up and test your connection\n\n4. 30-day trial begins\n   Use everything - no payment needed until trial ends\n\nNeed to reach us?\nPhone: {{supportPhone}}\nEmail: {{supportEmail}}\nReference: {{orderNumber}}\n\nWe'll email you again once we've scheduled your installation date.\n\n{{companyName}} Orders Team"
    },
    {
      key: 'trial_activated', channel: 'email',
      subject: 'Your internet is live - quick setup guide',
      html: "<!DOCTYPE html><html><head><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px}h1{font-size:24px;font-weight:600;margin:0 0 24px 0}p{margin:0 0 16px 0}.status-box{background:#1a1a1a;color:#fff;padding:24px;margin:24px 0;border-radius:8px;text-align:center}.status-box p{color:#fff;margin:0}.checklist{margin:24px 0}.checklist-item{padding:16px;background:#f5f5f5;margin-bottom:12px;border-radius:4px}.checklist-item .title{font-weight:600;margin-bottom:4px}.checklist-item .desc{font-size:14px;color:#666}.info-box{border-left:3px solid #1a1a1a;padding:16px;margin:24px 0;background:#f5f5f5}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #e5e5e5;font-size:14px;color:#666}</style></head><body><h1>You're connected, {{name}}</h1><div class='status-box'><p style='font-size:18px;font-weight:600;margin-bottom:8px'>Your trial is now active</p><p style='font-size:14px'>Free internet until {{trialEndDate}}</p></div><p>Your connection is live. Here's how to get the most out of it:</p><div class='checklist'><div class='checklist-item'><div class='title'>1. Test your speed</div><div class='desc'>Go to speedtest.net and make sure you're getting the speeds you signed up for</div></div><div class='checklist-item'><div class='title'>2. Connect your devices</div><div class='desc'>Connect phones, laptops, smart TVs - everything you use daily</div></div><div class='checklist-item'><div class='title'>3. Set up WiFi properly</div><div class='desc'>Place your router in a central location, away from walls and metal objects</div></div><div class='checklist-item'><div class='title'>4. Save our support number</div><div class='desc'>{{supportPhone}} - call anytime if something's not working right</div></div></div><div class='info-box'><p style='margin:0'><strong>Pro tip:</strong> For video calls and gaming, connect directly to your router with an ethernet cable for the most stable connection.</p></div><p>We'll check in with you in a week to see how everything's working.</p><div class='footer'>{{companyName}} Support Team</div></body></html>",
      text: "You're connected, {{name}}\n\nYour trial is now active - free internet until {{trialEndDate}}\n\nYour connection is live. Here's how to get the most out of it:\n\n1. Test your speed\n   Go to speedtest.net and make sure you're getting the speeds you signed up for\n\n2. Connect your devices\n   Connect phones, laptops, smart TVs - everything you use daily\n\n3. Set up WiFi properly\n   Place your router in a central location, away from walls and metal objects\n\n4. Save our support number\n   {{supportPhone}} - call anytime if something's not working right\n\nPro tip: For video calls and gaming, connect directly to your router with an ethernet cable for the most stable connection.\n\nWe'll check in with you in a week to see how everything's working.\n\n{{companyName}} Support Team"
    },
    {
      key: 'trial_day7_checkin', channel: 'email',
      subject: 'Quick question about your internet',
      html: "<!DOCTYPE html><html><head><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px}h1{font-size:24px;font-weight:600;margin:0 0 24px 0}p{margin:0 0 16px 0}.stats{background:#f5f5f5;padding:20px;margin:24px 0;border-radius:8px}.stat-row{display:flex;justify-content:space-between;padding:8px 0}.label{color:#666}.value{font-weight:600}.tip-box{background:#fff;border:1px solid #e5e5e5;padding:20px;margin:24px 0;border-radius:8px}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #e5e5e5;font-size:14px;color:#666}</style></head><body><h1>How's your connection, {{name}}?</h1><p>You've had internet for a week now. Is everything working the way you need it to?</p><div class='stats'><p style='font-weight:600;margin-bottom:12px'>Your usage so far:</p><div class='stat-row'><span class='label'>Data used</span><span class='value'>{{usageStats.dataUsed}} GB</span></div><div class='stat-row'><span class='label'>Active devices</span><span class='value'>{{usageStats.deviceCount}}</span></div><div class='stat-row'><span class='label'>Average speed</span><span class='value'>{{usageStats.avgSpeed}} Mbps</span></div></div><div class='tip-box'><p style='margin-bottom:12px;font-weight:600'>Getting the most from your connection:</p><p style='margin:0;font-size:14px;color:#666'>If you're working from home, connect your laptop directly to the router with an ethernet cable during important video calls. WiFi is great for general use, but wired connections are more stable for critical meetings.</p></div><p>You've got {{daysRemaining}} days left in your trial. If you're happy with the service, you can convert to a paid plan anytime - or keep testing until day 30.</p><p>Any issues or questions? Just reply to this email.</p><div class='footer'>{{companyName}} Support Team</div></body></html>",
      text: "How's your connection, {{name}}?\n\nYou've had internet for a week now. Is everything working the way you need it to?\n\nYour usage so far:\n- Data used: {{usageStats.dataUsed}} GB\n- Active devices: {{usageStats.deviceCount}}\n- Average speed: {{usageStats.avgSpeed}} Mbps\n\nGetting the most from your connection:\nIf you're working from home, connect your laptop directly to the router with an ethernet cable during important video calls. WiFi is great for general use, but wired connections are more stable for critical meetings.\n\nYou've got {{daysRemaining}} days left in your trial. If you're happy with the service, you can convert to a paid plan anytime - or keep testing until day 30.\n\nAny issues or questions? Just reply.\n\n{{companyName}} Support Team"
    },
    {
      key: 'trial_day21_decision', channel: 'email',
      subject: '9 days left - time to decide',
      html: "<!DOCTYPE html><html><head><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px}h1{font-size:24px;font-weight:600;margin:0 0 24px 0}p{margin:0 0 16px 0}.simple-box{border:2px solid #1a1a1a;padding:24px;margin:24px 0;text-align:center;border-radius:8px}.cta{display:inline-block;background:#1a1a1a;color:#fff;padding:12px 24px;text-decoration:none;border-radius:4px;margin:16px 0;font-weight:600}.alternative{background:#f5f5f5;padding:20px;margin:24px 0;border-radius:8px}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #e5e5e5;font-size:14px;color:#666}</style></head><body><h1>{{name}}, you've got 9 days left</h1><p>Your trial ends on {{trialEndDate}}. If the internet's been working for you, now's a good time to lock it in.</p><div class='simple-box'><p style='margin-bottom:8px;font-weight:600;font-size:18px'>Keep your connection active</p><p style='margin-bottom:16px;font-size:14px;color:#666'>Same speed, same service, no interruption</p><a href='{{conversionUrl}}' class='cta'>Convert to paid plan</a></div><p>We'll keep your trial running until day 30 either way. If you want to stay on, just click that button before {{trialEndDate}}.</p><div class='alternative'><p style='margin:0'><strong>Not quite ready?</strong> That's fine. You can convert anytime in the next 9 days. Or if something's not working right, reply and tell us - we might be able to fix it.</p></div><div class='footer'>{{companyName}} Support Team<br>Questions? Just reply to this email</div></body></html>",
      text: "{{name}}, you've got 9 days left\n\nYour trial ends on {{trialEndDate}}. If the internet's been working for you, now's a good time to lock it in.\n\nKeep your connection active\nSame speed, same service, no interruption\n\nConvert to paid plan: {{conversionUrl}}\n\nWe'll keep your trial running until day 30 either way. If you want to stay on, just click that button before {{trialEndDate}}.\n\nNot quite ready? That's fine. You can convert anytime in the next 9 days. Or if something's not working right, reply and tell us.\n\n{{companyName}} Support Team\nQuestions? Just reply"
    }
  ];
  
  for (const t of defaults) {
    await templates.updateOne(
      { key: t.key, channel: 'email' },
      { $set: { ...t, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true }
    );
  }
}

export async function getCampaignDays(): Promise<number[]> {
  const { settings } = await connectMongo();
  const doc = await settings.findOne({ key: 'trials' });
  const days = doc?.campaignDays as number[] | undefined;
  if (Array.isArray(days) && days.length) return days;
  return [7, 14, 21, 28];
}


