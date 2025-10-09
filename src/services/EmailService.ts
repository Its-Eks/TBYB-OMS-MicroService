import nodemailer from 'nodemailer';
import { logger } from '../utils/logger.ts';

export interface SendEmailOptions {
  to: string;
  subject: string;
  html?: string;
  text?: string;
}

export class EmailService {
  private transporter: nodemailer.Transporter;
  private fromAddress: string;

  constructor() {
    const smtpDebug = String(process.env.SMTP_DEBUG || 'false') === 'true';
    const smtpLogger = String(process.env.SMTP_LOGGER || 'false') === 'true';

    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false') === 'true',
      auth: process.env.SMTP_USER ? {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      } : undefined,
      // Disable verbose SMTP logs by default; enable with SMTP_DEBUG/SMTP_LOGGER=true if needed
      logger: smtpLogger,
      debug: smtpDebug,
      tls: {
        rejectUnauthorized: false, // 👈 FIX for self-signed certificate issue
      },
    } as any);

    logger.info(`SMTP config host=${process.env.SMTP_HOST} port=${process.env.SMTP_PORT} secure=${process.env.SMTP_SECURE}`);
    this.fromAddress = process.env.SMTP_FROM || 'jmashoana@xnext.co.za';

    this.transporter.verify().then(() => {
      logger.info('SMTP transporter verified successfully');
    }).catch((err) => {
      logger.warn(`SMTP transporter verification failed: ${err?.message || err}`);
    });
  }

 

  async sendEmail(opts: SendEmailOptions): Promise<void> {
    logger.info(`SMTP send start → to=${opts.to} subject=${opts.subject}`);
    try {
      const info = await this.transporter.sendMail({
        from: this.fromAddress,
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text
      });
      logger.info(`SMTP send success id=${info?.messageId || 'n/a'} response=${info?.response || 'n/a'}`);
    } catch (err: any) {
      logger.error(`SMTP send failed: ${err?.message || err}`);
      throw err;
    }
  }
}


