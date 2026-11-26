import fs from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailPayload {
  toEmail: string;
  toName?: string;
  subject: string;
  heading: string;
  bodyText: string;
  referenceCode?: string;
  statusLabel?: string;
  statusTone?: 'info' | 'success' | 'warning' | 'error';
  details?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaPath?: string;
  institutionName?: string;
}

export interface EmailSendResult {
  delivered: boolean;
  skipped?: boolean;
  messageId?: string;
  error?: string;
}

export type MailerTestHook = (payload: {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
}) => void | Promise<void>;

let cachedTransporter: Transporter | null = null;
let cachedTransportKey = '';
let testHook: MailerTestHook | null = null;

export function setMailerTestHook(hook: MailerTestHook | null): void {
  testHook = hook;
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSmtpConfig() {
  const enabledEnv = process.env.EMAIL_ENABLED?.trim().toLowerCase();
  if (enabledEnv === 'false' || enabledEnv === '0') {
    return null;
  }

  const user = process.env.SMTP_USER?.trim() || '';
  const rawPass = process.env.SMTP_PASS?.trim() || '';
  const host = process.env.SMTP_HOST?.trim() || (user && rawPass ? 'smtp.gmail.com' : '');
  const pass = host.toLowerCase().includes('gmail') ? rawPass.replace(/\s+/g, '') : rawPass;

  if (!host || !user || !pass) {
    return null;
  }

  const port = Number(process.env.SMTP_PORT?.trim() || 587);
  const secureEnv = process.env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureEnv === 'true' || secureEnv === '1' || port === 465;
  const fromEmail = process.env.SMTP_FROM_EMAIL?.trim() || user;
  const fromName = process.env.SMTP_FROM_NAME?.trim() || 'UniClear Clearance Portal';
  const rejectUnauthorized =
    process.env.SMTP_TLS_REJECT_UNAUTHORIZED?.trim().toLowerCase() !== 'false';
  const caCertPath = process.env.SMTP_CA_CERT_PATH?.trim() || '';

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure,
    user,
    pass,
    fromEmail,
    fromName,
    rejectUnauthorized,
    caCertPath,
  };
}

export function isSmtpConfigured(): boolean {
  return getSmtpConfig() !== null;
}

export function getMailerStatus(): {
  configured: boolean;
  transport: string;
  host: string | null;
} {
  const cfg = getSmtpConfig();
  if (!cfg) {
    return {
      configured: false,
      transport: 'In-App Only (SMTP Not Configured)',
      host: null,
    };
  }
  return {
    configured: true,
    transport: `SMTP TLS (${cfg.host}:${cfg.port})`,
    host: cfg.host,
  };
}

function getTransporter(cfg: NonNullable<ReturnType<typeof getSmtpConfig>>): Transporter {
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${cfg.fromEmail}:${cfg.rejectUnauthorized}:${cfg.caCertPath}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }

  let ca: string | undefined;
  if (cfg.caCertPath) {
    const resolved = path.resolve(process.cwd(), cfg.caCertPath);
    if (fs.existsSync(resolved)) {
      ca = fs.readFileSync(resolved, 'utf8');
    }
  }

  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    tls: {
      rejectUnauthorized: cfg.rejectUnauthorized,
      servername: cfg.host,
      ...(ca ? { ca } : {}),
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
  cachedTransportKey = key;
  return cachedTransporter;
}

function isRunningUnderCliTests(): boolean {
  return (
    process.env.NODE_ENV === 'test' ||
    process.argv.some(
      (a) => a === '--test' || /(?:^|[\\/])tests[\\/]|\.test\.[cm]?[jt]s$/i.test(a)
    )
  );
}

function resolvePortalUrl(ctaPath?: string): string | null {
  const base = process.env.APP_URL?.trim();
  if (!base || base === 'MY_APP_URL') {
    return null;
  }
  const cleanBase = base.replace(/\/+$/, '');
  if (!ctaPath) return cleanBase;
  return `${cleanBase}/${ctaPath.replace(/^\/+/, '')}`;
}

export function buildEmailContent(payload: EmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const institution = payload.institutionName?.trim() || 'MIVA Open University, Abuja';
  const greetingName = payload.toName?.trim() || 'Student';
  const portalUrl = resolvePortalUrl(payload.ctaPath);

  const toneStyles: Record<
    NonNullable<EmailPayload['statusTone']>,
    { bg: string; border: string; text: string }
  > = {
    info: { bg: '#F0F9FF', border: '#BAE6FD', text: '#0369A1' },
    success: { bg: '#ECFDF5', border: '#A7F3D0', text: '#047857' },
    warning: { bg: '#FFFBEB', border: '#FDE68A', text: '#B45309' },
    error: { bg: '#FEF2F2', border: '#FECACA', text: '#B91C1C' },
  };
  const badgeStyle = toneStyles[payload.statusTone ?? 'info'];

  const detailsRowsText = (payload.details || [])
    .map((d) => `- ${d.label}: ${d.value}`)
    .join('\n');

  const textParts = [
    `${institution} — UniClear Student Clearance Portal`,
    '',
    `Hello ${greetingName},`,
    '',
    payload.heading,
    payload.bodyText,
  ];
  if (payload.referenceCode) {
    textParts.push(`Reference Code: ${payload.referenceCode}`);
  }
  if (payload.statusLabel) {
    textParts.push(`Status: ${payload.statusLabel}`);
  }
  if (detailsRowsText) {
    textParts.push('', detailsRowsText);
  }
  if (portalUrl) {
    textParts.push('', `${payload.ctaLabel || 'Open Clearance Portal'}: ${portalUrl}`);
  }
  textParts.push('', 'This is an automated clearance system notification. Please do not reply directly.');

  const detailsHtml = (payload.details || [])
    .map(
      (d) =>
        `<tr>
          <td style="padding:8px 12px;border-bottom:1px solid #E2E8F0;color:#475569;font-size:13px;font-weight:600;width:38%;">${escapeHtml(d.label)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #E2E8F0;color:#0F172A;font-size:13px;">${escapeHtml(d.value)}</td>
        </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;">
            <tr>
              <td style="background-color:#0F2544;padding:22px 28px;border-bottom:4px solid #0F766E;">
                <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#99F6E4;font-weight:700;">
                  ${escapeHtml(institution)}
                </div>
                <div style="font-size:20px;font-weight:700;color:#FFFFFF;margin-top:4px;">
                  UniClear Clearance Notification
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <p style="margin:0 0 14px;font-size:14px;color:#334155;">
                  Hello <strong>${escapeHtml(greetingName)}</strong>,
                </p>
                <h1 style="margin:0 0 12px;font-size:18px;line-height:1.35;color:#0F172A;">
                  ${escapeHtml(payload.heading)}
                </h1>
                ${
                  payload.statusLabel
                    ? `<div style="display:inline-block;margin:0 0 16px;padding:5px 12px;border-radius:6px;background-color:${badgeStyle.bg};border:1px solid ${badgeStyle.border};color:${badgeStyle.text};font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;">
                        ${escapeHtml(payload.statusLabel)}
                      </div>`
                    : ''
                }
                <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
                  ${escapeHtml(payload.bodyText)}
                </p>
                ${
                  payload.referenceCode || detailsHtml
                    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;border:1px solid #E2E8F0;border-radius:8px;border-collapse:collapse;background-color:#F8FAFC;">
                        ${
                          payload.referenceCode
                            ? `<tr>
                                <td style="padding:8px 12px;border-bottom:1px solid #E2E8F0;color:#475569;font-size:13px;font-weight:600;width:38%;">Reference Code</td>
                                <td style="padding:8px 12px;border-bottom:1px solid #E2E8F0;color:#0F2544;font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;">${escapeHtml(payload.referenceCode)}</td>
                              </tr>`
                            : ''
                        }
                        ${detailsHtml}
                      </table>`
                    : ''
                }
                ${
                  portalUrl
                    ? `<div style="margin:22px 0 8px;">
                        <a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:11px 20px;background-color:#0F766E;color:#FFFFFF;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">
                          ${escapeHtml(payload.ctaLabel || 'Open Clearance Portal')}
                        </a>
                      </div>`
                    : ''
                }
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;">
                Automated notification from ${escapeHtml(institution)} Student Clearance Management System.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return {
    subject: payload.subject,
    text: textParts.join('\n'),
    html,
  };
}

export async function sendClearanceEmail(
  payload: EmailPayload,
  options: { forceSkip?: boolean } = {}
): Promise<EmailSendResult> {
  const recipient = payload.toEmail?.trim();
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return { delivered: false, skipped: true, error: 'Invalid recipient email address.' };
  }

  const content = buildEmailContent(payload);

  if (testHook) {
    await testHook({
      to: recipient,
      from: 'UniClear Test <noreply@uniclear.local>',
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return { delivered: true, messageId: 'test-hook' };
  }

  if (options.forceSkip || isRunningUnderCliTests() || process.env.DISABLE_EMAIL_DELIVERY === 'true') {
    return { delivered: false, skipped: true };
  }

  const cfg = getSmtpConfig();
  if (!cfg) {
    return {
      delivered: false,
      skipped: true,
      error: 'SMTP credentials (SMTP_USER / SMTP_PASS) are not configured.',
    };
  }

  const fromHeader = `"${(payload.institutionName || cfg.fromName).replace(/"/g, '')}" <${cfg.fromEmail}>`;

  try {
    const transporter = getTransporter(cfg);
    const info = await transporter.sendMail({
      from: fromHeader,
      to: payload.toName ? `"${payload.toName.replace(/"/g, '')}" <${recipient}>` : recipient,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return { delivered: true, messageId: info.messageId };
  } catch (err) {
    const errObj = err as { code?: string; responseCode?: number; message?: string };
    const details = [errObj?.code, errObj?.responseCode ? `SMTP ${errObj.responseCode}` : null]
      .filter(Boolean)
      .join(' / ');
    const message = errObj?.message || 'SMTP delivery failed.';
    const isSelfSigned =
      /self[- ]signed certificate/i.test(message) || errObj?.code === 'SELF_SIGNED_CERT_IN_CHAIN';
    const hint =
      isSelfSigned && cfg.rejectUnauthorized
        ? ' Hint: Antivirus Mail Shield or a local network proxy is intercepting TLS. Disable Mail SSL scanning or set SMTP_TLS_REJECT_UNAUTHORIZED="false" in .env for local testing.'
        : '';
    const fullError = (details ? `${message} (${details})` : message) + hint;
    console.warn('[Mailer] Failed to send email to', recipient, '-', fullError);
    return { delivered: false, error: fullError };
  }
}

export function dispatchEmailInBackground(
  payload: EmailPayload,
  options: { forceSkip?: boolean } = {}
): void {
  if (options.forceSkip && !testHook) {
    return;
  }
  void sendClearanceEmail(payload, options).catch((err) => {
    console.warn('[Mailer] Background dispatch error:', err);
  });
}
