import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import { db } from './db.ts';

export interface VerificationDispatchResult {
  deliveryMode: 'smtp' | 'prototype_outbox';
  recipientEmail: string;
  outboxId: string;
  previewHint?: {
    verificationCode: string;
    verificationLink: string;
    subject: string;
    sentAt: string;
  };
}

export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendAccountVerificationEmail(params: {
  recipientEmail: string;
  fullName: string;
  designation: string;
  rawToken: string;
  verificationCode: string;
  baseUrl: string;
}): Promise<VerificationDispatchResult> {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const verificationLink = `${cleanBase}/?verify_token=${encodeURIComponent(params.rawToken)}`;
  const subject = 'NERIS — Confirm Your Institutional Account Email Address';
  const sentAt = new Date().toISOString();
  const outboxId = `MAIL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const safeFullName = escapeHtml(params.fullName);
  const safeDesignation = escapeHtml(params.designation);
  const safeLink = escapeHtml(verificationLink);
  const safeCode = escapeHtml(params.verificationCode);

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; color: #0F172A; max-width: 600px; margin: 0 auto; border: 1px solid #E2E8F0; border-radius: 6px; overflow: hidden;">
      <div style="background: #0B1F3A; color: #FFFFFF; padding: 20px 24px;">
        <div style="font-size: 18px; font-weight: bold;">NERIS — National Education Resource, Reporting and Intelligence System</div>
        <div style="font-size: 12px; color: #5EEAD4; margin-top: 4px;">One Trusted Source of Data. Less Repetition. Better Decisions.</div>
      </div>
      <div style="padding: 24px; font-size: 14px; line-height: 1.6;">
        <p>Dear ${safeFullName},</p>
        <p>Your NERIS account registration under designation <strong>${safeDesignation}</strong> has been received. Please confirm your email address to activate access.</p>
        <p style="margin: 20px 0;">
          <a href="${safeLink}" style="background: #0F766E; color: #FFFFFF; padding: 10px 18px; text-decoration: none; border-radius: 4px; font-weight: bold;">Confirm Email Address</a>
        </p>
        <p>Alternatively, enter this 6-digit verification code on the NERIS Verification screen:</p>
        <div style="font-family: monospace; font-size: 22px; font-weight: bold; letter-spacing: 4px; background: #F8FAFC; border: 1px solid #CBD5E1; padding: 12px; text-align: center;">
          ${safeCode}
        </div>
        <p style="font-size: 12px; color: #64748B; margin-top: 20px;">This verification link expires in 24 hours. Concept Creator &amp; Originator: Joseph Mungai.</p>
      </div>
    </div>
  `;

  if (isSmtpConfigured()) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT || 587) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: params.recipientEmail,
      subject,
      html: htmlBody,
      text: `Dear ${params.fullName},\n\nConfirm your NERIS account (${params.designation}) by visiting:\n${verificationLink}\n\nOr enter code: ${params.verificationCode}`,
    });

    db.prepare(
      `INSERT INTO system_email_outbox (id, recipient_email, subject, delivery_mode, body_preview, verification_code, verification_link, sent_at)
       VALUES (?, ?, ?, 'smtp', ?, NULL, NULL, ?)`
    ).run(
      outboxId,
      params.recipientEmail,
      subject,
      `Dispatched via SMTP to ${params.recipientEmail} for designation ${params.designation}.`,
      sentAt
    );

    return {
      deliveryMode: 'smtp',
      recipientEmail: params.recipientEmail,
      outboxId,
    };
  }

  // Prototype preview fallback when external SMTP credentials are not configured (never persist raw codes in production)
  const isProd = process.env.NODE_ENV === 'production';
  db.prepare(
    `INSERT INTO system_email_outbox (id, recipient_email, subject, delivery_mode, body_preview, verification_code, verification_link, sent_at)
     VALUES (?, ?, ?, 'prototype_outbox', ?, NULL, NULL, ?)`
  ).run(
    outboxId,
    params.recipientEmail,
    subject,
    `Verification dispatch logged for ${params.fullName} (${params.designation}).`,
    sentAt
  );

  return {
    deliveryMode: 'prototype_outbox',
    recipientEmail: params.recipientEmail,
    outboxId,
    ...(isProd ? {} : {
      previewHint: {
        verificationCode: params.verificationCode,
        verificationLink,
        subject,
        sentAt,
      },
    }),
  };
}
