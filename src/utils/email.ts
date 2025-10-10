import nodemailer from 'nodemailer';
import { logger } from '../utils/logger';

let transporter: any | null = null;

export function isSmtpEnabled() {
  return String(process.env.NOTIFICATION_PROVIDER || '').toLowerCase() === 'smtp';
}

export async function initNotification() {
  const provider = String(process.env.NOTIFICATION_PROVIDER || 'smtp').toLowerCase();

  if (provider !== 'smtp') {
    try { console.log(`[notification] Provider "${provider}" active (microservice will not init SMTP)`); } catch {}
    return;
  }

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true';
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || 'Support <support@example.com>';

  if (!host || !user || !pass) {
    try { console.error('[notification] SMTP missing required env (SMTP_HOST, SMTP_USER, SMTP_PASS)'); } catch {}
    return;
  }

  const allowSelfSigned = String(process.env.SMTP_ALLOW_SELF_SIGNED || 'false').toLowerCase() === 'true';
  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: allowSelfSigned ? { rejectUnauthorized: false } : undefined
  });

  try {
    await transporter.verify();
    try { console.log('[notification] ✅ SMTP transporter verified successfully'); } catch {}
  } catch (err: any) {
    try { console.error(`[notification] ❌ SMTP verification failed: ${err?.message || err}`); } catch {}
  }

  (transporter as any).__defaultFrom = from;
}

export async function sendEmail(opts: {
  to: string;
  subject: string;
  html?: string;
  text?: string;
  from?: string;
}) {
  if (!transporter) {
    throw new Error('SMTP transporter not initialized');
  }
  const from = opts.from || (transporter as any).__defaultFrom;
  return transporter.sendMail({
    from,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
    html: opts.html
  });
}


