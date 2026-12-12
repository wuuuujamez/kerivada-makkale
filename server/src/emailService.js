import nodemailer from 'nodemailer';

export function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

export function normalizeEmailList(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\s,;]+/)
      : [];
  const valid = new Set();
  for (const item of arr) {
    const clean = String(item || '').trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      valid.add(clean);
    }
  }
  return Array.from(valid);
}

export async function sendRoomEmail({ recipients, subject, message, roomName, roomUrl, senderName }) {
  const cleanRecipients = normalizeEmailList(recipients);
  if (cleanRecipients.length === 0) {
    throw new Error('Please provide at least one valid email address.');
  }

  const cleanSubject = (subject || '').trim() || `${senderName || 'A friend'} invited you to ${roomName}`;
  const cleanBody =
    (message || '').trim() ||
    `${senderName || 'A friend'} is hosting/streaming in "${roomName}" on കേറിവാട മക്കളെ!\n\nJoin now: ${roomUrl}`;

  if (isSmtpConfigured()) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: cleanRecipients.join(', '),
      subject: cleanSubject,
      text: cleanBody,
    });

    return {
      ok: true,
      mode: 'smtp',
      sentTo: cleanRecipients,
    };
  }

  const params = new URLSearchParams({
    subject: cleanSubject,
    body: cleanBody,
  });
  const mailtoUrl = `mailto:${cleanRecipients.join(',')}?${params.toString().replace(/\+/g, '%20')}`;

  return {
    ok: true,
    mode: 'mailto',
    sentTo: cleanRecipients,
    mailtoUrl,
    subject: cleanSubject,
    body: cleanBody,
  };
}
