import nodemailer from 'nodemailer';

/**
 * Create a Nodemailer transporter from Gmail OAuth2, Gmail App Password, or generic SMTP env vars.
 * Returns null when email credentials are not configured.
 * @returns {{ transporter: import('nodemailer').Transporter, senderAddress: string, provider: string } | null}
 */
export function createEmailTransport() {
  const {
    GMAIL_USER,
    GMAIL_APP_PASSWORD,
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    GMAIL_REFRESH_TOKEN,
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    SMTP_FROM
  } = process.env;

  if (GMAIL_USER && GMAIL_CLIENT_ID && GMAIL_CLIENT_SECRET && GMAIL_REFRESH_TOKEN) {
    return {
      provider: 'Gmail OAuth2',
      senderAddress: SMTP_FROM || `SHE PROTECT <${GMAIL_USER}>`,
      transporter: nodemailer.createTransport({
        service: 'gmail',
        auth: {
          type: 'OAuth2',
          user: GMAIL_USER,
          clientId: GMAIL_CLIENT_ID,
          clientSecret: GMAIL_CLIENT_SECRET,
          refreshToken: GMAIL_REFRESH_TOKEN
        }
      })
    };
  }

  if (GMAIL_USER && GMAIL_APP_PASSWORD) {
    return {
      provider: 'Gmail App Password',
      senderAddress: SMTP_FROM || `SHE PROTECT <${GMAIL_USER}>`,
      transporter: nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: GMAIL_USER,
          pass: GMAIL_APP_PASSWORD
        }
      })
    };
  }

  if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
    return {
      provider: 'SMTP',
      senderAddress: SMTP_FROM || `SHE PROTECT <${SMTP_USER}>`,
      transporter: nodemailer.createTransport({
        host: SMTP_HOST,
        port: Number(SMTP_PORT || 587),
        secure: Number(SMTP_PORT) === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASS }
      })
    };
  }

  return null;
}

/**
 * Inspect configured SMS provider (Twilio or Fast2SMS India) without exposing secrets.
 * @returns {{ configured: boolean, provider: string | null }}
 */
export function getSmsProviderConfig() {
  const {
    TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN,
    TWILIO_FROM_NUMBER,
    FAST2SMS_API_KEY
  } = process.env;

  if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM_NUMBER) {
    return { configured: true, provider: 'Twilio' };
  }
  if (FAST2SMS_API_KEY) {
    return { configured: true, provider: 'Fast2SMS (India)' };
  }
  return { configured: false, provider: null };
}

let cachedSmtpVerify = null;

function sanitizeSmtpError(err) {
  const raw = String(err?.message || 'SMTP verification failed');
  return raw
    .replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+)/g, '***@$2')
    .replace(/\b[A-Za-z0-9_-]{16,}\b/g, '***')
    .slice(0, 140);
}

/**
 * Report current backend Email and SMS configuration readiness (no secrets leaked).
 */
export function getMessagingStatus() {
  const email = createEmailTransport();
  const sms = getSmsProviderConfig();
  const envKey = `${process.env.GMAIL_USER || ''}|${Boolean(process.env.GMAIL_APP_PASSWORD)}|${Boolean(process.env.GMAIL_REFRESH_TOKEN)}|${process.env.SMTP_HOST || ''}`;
  const validCache = cachedSmtpVerify && cachedSmtpVerify.envKey === envKey && (Date.now() - cachedSmtpVerify.checkedAt < 30000);

  let emailState = 'SMTP_CONFIG_ERROR';
  let emailReason = 'SMTP Configuration Error: Set GMAIL_USER and GMAIL_APP_PASSWORD in backend .env';
  let smtpVerified = false;
  let smtpError = null;

  if (email) {
    if (validCache && !cachedSmtpVerify.ok) {
      emailState = 'SMTP_CONFIG_ERROR';
      smtpVerified = false;
      smtpError = cachedSmtpVerify.error;
      emailReason = `SMTP Configuration Error: ${smtpError}`;
    } else if (validCache && cachedSmtpVerify.ok) {
      emailState = 'BACKEND_CONNECTED';
      smtpVerified = true;
      emailReason = `Backend Connected (${email.provider} SMTP verified)`;
    } else {
      emailState = 'BACKEND_CONNECTED';
      smtpVerified = null;
      emailReason = `Backend Connected (${email.provider} configured)`;
    }
  }

  return {
    backendConnected: true,
    emailConfigured: Boolean(email),
    emailProvider: email?.provider || null,
    emailState,
    emailReason,
    smtpVerified,
    smtpError,
    smsConfigured: sms.configured,
    smsProvider: sms.provider
  };
}

/**
 * Verify backend Gmail/SMTP authentication actively without exposing secrets.
 */
export async function verifyMessagingStatus({ verifySmtp = true, customTransporter = null } = {}) {
  const base = getMessagingStatus();
  const envKey = `${process.env.GMAIL_USER || ''}|${Boolean(process.env.GMAIL_APP_PASSWORD)}|${Boolean(process.env.GMAIL_REFRESH_TOKEN)}|${process.env.SMTP_HOST || ''}`;
  const email = customTransporter ? { provider: 'Custom SMTP', transporter: customTransporter } : createEmailTransport();

  if (!email) {
    return {
      ...base,
      emailConfigured: false,
      emailState: 'SMTP_CONFIG_ERROR',
      smtpVerified: false,
      smtpError: 'Missing Gmail or SMTP credentials in .env',
      emailReason: 'SMTP Configuration Error: Set GMAIL_USER and GMAIL_APP_PASSWORD in backend .env'
    };
  }

  if (!verifySmtp) {
    return base;
  }

  try {
    if (typeof email.transporter.verify === 'function') {
      await Promise.race([
        email.transporter.verify(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('SMTP verify timed out')), 4500))
      ]);
    }
    cachedSmtpVerify = { ok: true, error: null, checkedAt: Date.now(), envKey };
    return {
      ...base,
      emailConfigured: true,
      emailProvider: email.provider,
      emailState: 'BACKEND_CONNECTED',
      smtpVerified: true,
      smtpError: null,
      emailReason: `Backend Connected (${email.provider} SMTP verified)`
    };
  } catch (err) {
    const cleanErr = sanitizeSmtpError(err);
    cachedSmtpVerify = { ok: false, error: cleanErr, checkedAt: Date.now(), envKey };
    return {
      ...base,
      emailConfigured: true,
      emailProvider: email.provider,
      emailState: 'SMTP_CONFIG_ERROR',
      smtpVerified: false,
      smtpError: cleanErr,
      emailReason: `SMTP Configuration Error: ${cleanErr}`
    };
  }
}

function isPlaceholderEmail(email = '') {
  const lower = String(email).trim().toLowerCase();
  return (
    !lower ||
    lower.endsWith('.local') ||
    lower.endsWith('.test') ||
    lower.endsWith('@example.com') ||
    lower.endsWith('@example.org') ||
    lower.endsWith('@example.net')
  );
}

function normalizePhoneForSms(raw = '', defaultCountryCode = '+91') {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.length === 10) return `${defaultCountryCode}${cleaned}`;
  if (cleaned.length === 12 && cleaned.startsWith('91')) return `+${cleaned}`;
  return cleaned;
}

function isEmergencyShortCode(phone = '') {
  const digits = String(phone || '').replace(/\D/g, '');
  return ['100', '101', '102', '108', '112', '181', '1091', '1930'].includes(digits);
}

/**
 * Send a single real SMS via configured Twilio or Fast2SMS provider.
 * Never simulates SMS delivery.
 */
async function sendSmsViaConfiguredProvider({ to, message }) {
  const {
    TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN,
    TWILIO_FROM_NUMBER,
    FAST2SMS_API_KEY,
    FAST2SMS_ROUTE = 'q',
    FAST2SMS_SENDER_ID = '',
    FAST2SMS_TEMPLATE_ID = ''
  } = process.env;

  if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM_NUMBER) {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/Messages.json`;
    const params = new URLSearchParams({
      To: to,
      From: TWILIO_FROM_NUMBER,
      Body: message
    });
    const authHeader = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString(),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || `Twilio HTTP ${res.status}`);
    }
    return { provider: 'Twilio', sid: data.sid || '' };
  }

  if (FAST2SMS_API_KEY) {
    // Fast2SMS expects 10-digit Indian mobile numbers without +91
    const digits = to.replace(/\D/g, '');
    const indianNumber = digits.length > 10 ? digits.slice(-10) : digits;
    if (indianNumber.length !== 10) {
      throw new Error('Fast2SMS requires a 10-digit Indian mobile number.');
    }

    const payload =
      FAST2SMS_ROUTE === 'dlt' && FAST2SMS_SENDER_ID && FAST2SMS_TEMPLATE_ID
        ? {
            route: 'dlt',
            sender_id: FAST2SMS_SENDER_ID,
            message: FAST2SMS_TEMPLATE_ID,
            variables_values: message,
            numbers: indianNumber
          }
        : {
            route: FAST2SMS_ROUTE || 'q',
            message,
            language: 'english',
            numbers: indianNumber
          };

    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: FAST2SMS_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.return === false) {
      throw new Error(data.message?.[0] || data.message || `Fast2SMS HTTP ${res.status}`);
    }
    return { provider: 'Fast2SMS (India)', requestId: data.request_id || '' };
  }

  throw new Error('SMS provider not configured');
}

/**
 * Format the standardized SHE PROTECT SMS alert text (no audio attachments).
 */
export function formatSmsAlertBody({ userName, level, mapLink, coordsText, timestamp }) {
  return [
    'SHE PROTECT EMERGENCY ALERT',
    `Emergency Level: LEVEL ${level === 2 ? 2 : 1}`,
    `User: ${userName}`,
    `Location: ${mapLink}`,
    `GPS: ${coordsText}`,
    `Time: ${timestamp}`,
    'Please contact the user and provide assistance.'
  ].join('\n');
}

/**
 * Format and dispatch SOS emergency text alerts via Email and SMS (NO audio recordings/attachments).
 * Never claims email, SMS, or official police delivery unless actually confirmed.
 *
 * @param {object} params
 * @param {import('node:sqlite').DatabaseSync} params.db
 * @param {object} params.user
 * @param {object} params.alert
 * @param {Array<object>} params.contacts
 * @param {import('nodemailer').Transporter} [params.customTransporter]
 * @param {Function} [params.customSmsSender]
 * @returns {Promise<{ notifications: Array<object>, emailSummary: object, smsSummary: object, policeDispatchConfirmed: boolean }>}
 */
export async function dispatchSosNotifications({
  db,
  user,
  alert,
  contacts,
  customTransporter,
  customSmsSender,
  isEscalation = false
}) {
  const transportConfig = customTransporter
    ? {
        transporter: customTransporter,
        senderAddress: process.env.SMTP_FROM || process.env.GMAIL_USER || 'SHE PROTECT <alerts@protecther.local>',
        provider: 'Configured Transporter'
      }
    : createEmailTransport();

  const smsConfig = customSmsSender
    ? { configured: true, provider: 'Configured SMS Provider' }
    : getSmsProviderConfig();

  const level = Number(alert.emergency_level) === 2 ? 2 : 1;
  const rawDate = alert.created_at
    ? new Date(alert.created_at.replace(' ', 'T') + (alert.created_at.includes('Z') ? '' : 'Z'))
    : new Date();
  const timestamp = Number.isNaN(rawDate.getTime())
    ? alert.alert_datetime || new Date().toLocaleString('en-IN')
    : rawDate.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });

  const hasCoords =
    alert.latitude !== null &&
    alert.latitude !== undefined &&
    alert.longitude !== null &&
    alert.longitude !== undefined;
  const coordsText = hasCoords ? `${alert.latitude}, ${alert.longitude}` : 'Location unavailable';
  const mapLink =
    alert.map_link || (hasCoords ? `https://www.google.com/maps?q=${alert.latitude},${alert.longitude}` : 'Location unavailable');

  const sortedContacts = [...contacts].sort((a, b) => Number(Boolean(b.is_favourite)) - Number(Boolean(a.is_favourite)));

  const recipients = sortedContacts.map((c) => ({
    name: c.is_favourite ? `${c.name} (Favourite)` : c.name,
    email: (c.email || '').trim(),
    phone: (c.phone || '').trim(),
    isPoliceDispatch: false
  }));

  // Optional operator-configured Women's Support contact (Level 1 & Level 2)
  const womenSupportEmail = (process.env.WOMEN_SUPPORT_EMAIL || '').trim();
  const womenSupportPhone = (process.env.WOMEN_SUPPORT_PHONE || '').trim();
  if ((womenSupportEmail || womenSupportPhone) && !isEmergencyShortCode(womenSupportPhone)) {
    recipients.push({
      name: 'Configured Women Support Contact',
      email: womenSupportEmail,
      phone: womenSupportPhone,
      isPoliceDispatch: false
    });
  }

  let policeDispatchConfirmed = false;
  if (level === 2) {
    const rescueEmail = (process.env.RESCUE_SUPPORT_EMAIL || '').trim();
    const rescuePhone = (process.env.RESCUE_SUPPORT_PHONE || '').trim();
    if ((rescueEmail || rescuePhone) && !isEmergencyShortCode(rescuePhone)) {
      recipients.push({
        name: 'Configured Rescue / Support Contact',
        email: rescueEmail,
        phone: rescuePhone,
        isPoliceDispatch: false
      });
    }

    const policeEmail = (process.env.POLICE_DISPATCH_EMAIL || '').trim();
    recipients.push({
      name: 'India Emergency 112 / Police Assistance Workflow',
      email: policeEmail,
      phone: '',
      isPoliceDispatch: true
    });
  }

  const insertLog = db.prepare(`
    INSERT INTO notification_logs (
      sos_id, recipient_name, recipient_email, recipient_phone,
      channel, subject, message_body, delivery_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const subject =
    level === 2
      ? isEscalation
        ? 'SHE PROTECT – LEVEL 2 ESCALATION EMERGENCY ALERT'
        : 'SHE PROTECT – HIGH PRIORITY EMERGENCY ALERT'
      : 'SHE PROTECT – EMERGENCY ALERT';

  const emailBody = [
    isEscalation ? 'SHE PROTECT Emergency Alert (ESCALATED TO LEVEL 2)' : 'SHE PROTECT Emergency Alert',
    `User: ${user.full_name}`,
    `Emergency Level: LEVEL ${level}${isEscalation ? ' (Escalated from Level 1)' : ''}`,
    `Date and Time: ${timestamp}`,
    `GPS Coordinates: ${coordsText}`,
    `Google Maps Location: ${mapLink}`,
    `Message: ${alert.description || (level === 2 ? 'High-risk emergency assistance requested.' : 'Emergency assistance requested.')}`
  ].join('\n');

  const smsBody = formatSmsAlertBody({
    userName: user.full_name,
    level,
    mapLink,
    coordsText,
    timestamp
  });

  let emailAttempted = 0;
  let emailSent = 0;
  let emailFailed = 0;
  let emailSkipped = 0;

  let smsAttempted = 0;
  let smsSent = 0;
  let smsFailed = 0;
  let smsSkipped = 0;

  const seenEmailTargets = new Set();
  const seenSmsTargets = new Set();
  const logs = [];

  for (const recipient of recipients) {
    let emailStatus = '';
    const emailKey = recipient.email.toLowerCase();
    if (recipient.isPoliceDispatch && !recipient.email) {
      emailStatus = 'Internal Police Portal Alerted — Call 112 Directly';
    } else if (!recipient.email) {
      emailSkipped += 1;
      emailStatus = 'Email Skipped (No Email Address)';
    } else if (!customTransporter && isPlaceholderEmail(recipient.email)) {
      emailSkipped += 1;
      emailStatus = 'Email Skipped (Demo Placeholder Email)';
    } else if (seenEmailTargets.has(emailKey)) {
      emailSkipped += 1;
      emailStatus = 'Email Skipped (Duplicate Recipient)';
    } else if (!transportConfig) {
      emailSkipped += 1;
      emailStatus = 'Email Not Sent (Gmail / SMTP Not Configured)';
    } else {
      seenEmailTargets.add(emailKey);
      emailAttempted += 1;
      try {
        const info = await transportConfig.transporter.sendMail({
          from: transportConfig.senderAddress,
          to: recipient.email,
          subject,
          text: emailBody,
          ...(level === 2
            ? {
                priority: 'high',
                headers: {
                  'X-Priority': '1 (Highest)',
                  Importance: 'high'
                }
              }
            : {})
        });
        const accepted = Array.isArray(info?.accepted) ? info.accepted.length : 1;
        const rejected = Array.isArray(info?.rejected) ? info.rejected.length : 0;
        if (accepted === 0 || rejected > 0) {
          emailFailed += 1;
          emailStatus = `Email Failed (Provider rejected recipient)`;
        } else {
          emailSent += 1;
          emailStatus = `Email Sent via ${transportConfig.provider}`;
          if (recipient.isPoliceDispatch) {
            policeDispatchConfirmed = true;
          }
        }
      } catch (err) {
        emailFailed += 1;
        emailStatus = `Email Failed (${err.message})`;
      }
    }

    let smsStatus = '';
    if (!recipient.isPoliceDispatch) {
      const normalizedPhone = normalizePhoneForSms(recipient.phone);
      if (!normalizedPhone || isEmergencyShortCode(normalizedPhone)) {
        smsSkipped += 1;
        smsStatus = 'SMS Skipped (No Deliverable Phone)';
      } else if (seenSmsTargets.has(normalizedPhone)) {
        smsSkipped += 1;
        smsStatus = 'SMS Skipped (Duplicate Number)';
      } else if (!smsConfig.configured) {
        smsSkipped += 1;
        smsStatus = 'SMS Not Sent (SMS Provider Not Configured)';
      } else {
        seenSmsTargets.add(normalizedPhone);
        smsAttempted += 1;
        try {
          const smsRes = customSmsSender
            ? await customSmsSender({ to: normalizedPhone, message: smsBody })
            : await sendSmsViaConfiguredProvider({ to: normalizedPhone, message: smsBody });
          smsSent += 1;
          smsStatus = `SMS Sent to carrier via ${smsRes?.provider || smsConfig.provider}`;
        } catch (err) {
          smsFailed += 1;
          smsStatus = `SMS Failed (${err.message})`;
        }
      }
    }

    const combinedStatus = smsStatus ? `${emailStatus} | ${smsStatus}` : emailStatus;
    const channel = recipient.isPoliceDispatch
      ? recipient.email
        ? 'Configured Dispatch Inbox + 112 Dial'
        : 'Internal Police Portal + 112 Dial'
      : 'Email + SMS';

    const res = insertLog.run(
      alert.id,
      recipient.name,
      recipient.email,
      recipient.phone,
      channel,
      subject,
      `${emailBody}\n\n--- SMS PAYLOAD ---\n${smsBody}`,
      combinedStatus
    );

    logs.push({
      id: Number(res.lastInsertRowid),
      sos_id: alert.id,
      recipient_name: recipient.name,
      recipient_email: recipient.email,
      recipient_phone: recipient.phone,
      channel,
      subject,
      message_body: emailBody,
      sms_body: smsBody,
      email_status: emailStatus,
      sms_status: smsStatus,
      delivery_status: combinedStatus
    });
  }

  let emailLastError = null;
  let emailSummaryStatus = 'SMTP Configuration Error (Gmail / SMTP Not Configured)';
  if (!transportConfig) {
    emailSummaryStatus = 'SMTP Configuration Error (Gmail / SMTP Not Configured)';
  } else if (emailAttempted === 0) {
    emailSummaryStatus = 'No Deliverable Contact Emails';
  } else if (emailSent === emailAttempted) {
    emailSummaryStatus = `Delivered (${emailSent}/${emailAttempted})`;
  } else if (emailSent > 0) {
    emailSummaryStatus = `Partial Delivery (${emailSent}/${emailAttempted} sent, ${emailFailed} failed)`;
  } else {
    emailLastError = logs.find((l) => l.email_status?.startsWith('Failed:'))?.email_status || 'SMTP dispatch rejected';
    emailSummaryStatus = `Failed (0/${emailAttempted} sent): ${emailLastError.replace(/^Failed:\s*/i, '')}`;
  }

  let smsSummaryStatus = 'Not Sent (SMS Provider Not Configured)';
  if (!smsConfig.configured) {
    smsSummaryStatus = 'Not Sent (SMS Provider Not Configured)';
  } else if (smsAttempted === 0) {
    smsSummaryStatus = 'No Deliverable Contact Numbers';
  } else if (smsSent === smsAttempted) {
    smsSummaryStatus = `Delivered (${smsSent}/${smsAttempted})`;
  } else if (smsSent > 0) {
    smsSummaryStatus = `Partial Delivery (${smsSent}/${smsAttempted} sent, ${smsFailed} failed)`;
  } else {
    smsSummaryStatus = `Failed (0/${smsAttempted} sent)`;
  }

  const combinedAlertStatus = `Email: ${emailSummaryStatus} | SMS: ${smsSummaryStatus}`;
  db.prepare('UPDATE sos_alerts SET notification_status = ?, police_assistance_status = ? WHERE id = ?').run(
    combinedAlertStatus,
    level === 2
      ? policeDispatchConfirmed
        ? 'Configured Dispatch Inbox Sent (Call 112 Recommended)'
        : 'Internal Police Portal Alerted — Call 112 Directly'
      : 'Not Required',
    alert.id
  );

  return {
    notifications: logs,
    policeDispatchConfirmed,
    smsText: smsBody,
    emailSummary: {
      configured: Boolean(transportConfig),
      provider: transportConfig?.provider || null,
      state: !transportConfig ? 'SMTP_CONFIG_ERROR' : emailSent > 0 ? 'EMAIL_SENT' : emailFailed > 0 ? 'EMAIL_FAILED' : 'EMAIL_SKIPPED',
      attempted: emailAttempted,
      sent: emailSent,
      failed: emailFailed,
      skipped: emailSkipped,
      lastError: emailLastError,
      status: emailSummaryStatus
    },
    smsSummary: {
      configured: smsConfig.configured,
      provider: smsConfig.provider,
      attempted: smsAttempted,
      sent: smsSent,
      failed: smsFailed,
      skipped: smsSkipped,
      status: smsSummaryStatus
    }
  };
}
