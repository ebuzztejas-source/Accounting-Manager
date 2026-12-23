import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../logger.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

let transporter: Transporter | null | undefined;

export function mailConfigured(): boolean {
  return Boolean(env.smtpHost && env.mailFrom);
}

function getTransporter(): Transporter | null {
  if (transporter !== undefined) return transporter;
  if (!mailConfigured()) {
    transporter = null;
    return transporter;
  }
  transporter = nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpPort === 465,
    auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPassword } : undefined,
  });
  return transporter;
}

/** Sends one email. Returns false (and logs) when SMTP is not configured or fails. */
export async function sendMail(message: MailMessage): Promise<boolean> {
  const transport = getTransporter();
  if (!transport || !env.mailFrom) {
    logger.debug({ to: message.to, subject: message.subject }, 'email skipped: SMTP not configured');
    return false;
  }
  try {
    await transport.sendMail({
      from: env.mailFromName ? `"${env.mailFromName}" <${env.mailFrom}>` : env.mailFrom,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return true;
  } catch (error) {
    logger.warn({ err: error, to: message.to }, 'email send failed');
    return false;
  }
}
