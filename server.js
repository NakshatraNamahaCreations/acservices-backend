import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import nodemailer from 'nodemailer';

const app = express();
app.use(express.json({ limit: '100kb' }));

const allowed = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowed.length === 0 || allowed.includes(origin)) return cb(null, true);
      cb(new Error(`Origin ${origin} not allowed`));
    },
  })
);

function buildTransporter(port) {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) throw new Error('SMTP_USER and SMTP_PASS must be set.');
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    pool: false,
  });
}

async function sendWithFallback(mailOpts) {
  try {
    return await buildTransporter(465).sendMail(mailOpts);
  } catch (err) {
    if (err && (err.code === 'ETIMEDOUT' || err.code === 'ECONNECTION')) {
      console.warn('[mailer] port 465 failed, retrying on 587:', err.code);
      return await buildTransporter(587).sendMail(mailOpts);
    }
    throw err;
  }
}

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendMail({ subject, text, html, replyTo }) {
  const from = process.env.SMTP_USER;
  const to = (process.env.MAIL_TO || from)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return sendWithFallback({
    from: `AC Services <${from}>`,
    to,
    subject,
    text,
    html,
    replyTo,
  });
}

app.get('/', (_req, res) =>
  res.json({ ok: true, service: 'ac-services-api' })
);

app.post('/api/contact', async (req, res) => {
  const {
    name = '',
    email = '',
    phone = '',
    service = '',
    message = '',
  } = req.body || {};

  if (!String(name).trim())
    return res.status(400).json({ error: 'Name is required.' });
  if (!/^\S+@\S+\.\S+$/.test(email))
    return res.status(400).json({ error: 'A valid email is required.' });
  if (String(message).trim().length < 10)
    return res.status(400).json({ error: 'Message is too short.' });

  const subject = `New contact form message — ${name}${
    service ? ` (${service})` : ''
  }`;

  const text = [
    `Name: ${name}`,
    `Email: ${email}`,
    phone && `Phone: ${phone}`,
    service && `Service: ${service}`,
    '',
    'Message:',
    message,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;line-height:1.5;">
      <h2 style="margin:0 0 12px;">New contact form message</h2>
      <table style="border-collapse:collapse;font-size:14px;">
        <tr><td style="padding:4px 12px 4px 0;color:#666;">Name</td><td>${esc(name)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#666;">Email</td><td>${esc(email)}</td></tr>
        ${phone ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Phone</td><td>${esc(phone)}</td></tr>` : ''}
        ${service ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Service</td><td>${esc(service)}</td></tr>` : ''}
      </table>
      <h3 style="margin:20px 0 6px;font-size:14px;color:#666;">Message</h3>
      <p style="white-space:pre-wrap;margin:0;">${esc(message)}</p>
    </div>
  `;

  try {
    await sendMail({ subject, text, html, replyTo: email });
    res.json({ ok: true });
  } catch (err) {
    console.error('[contact] sendMail failed:', err);
    res
      .status(500)
      .json({ error: 'Could not send message. Please try again shortly.' });
  }
});

const TIME_SLOT_LABELS = {
  morning: 'Morning (8 AM – 12 PM)',
  afternoon: 'Afternoon (12 PM – 4 PM)',
  evening: 'Evening (4 PM – 8 PM)',
  night: 'Night (8 PM – 10 PM)',
};

app.post('/api/booking', async (req, res) => {
  const {
    name = '',
    phone = '',
    date = '',
    time = '',
    address = '',
    notes = '',
    serviceTitle = '',
    serviceSlug = '',
  } = req.body || {};

  if (!String(name).trim())
    return res.status(400).json({ error: 'Name is required.' });
  if (!/^\+?[\d\s-]{7,}$/.test(String(phone)))
    return res.status(400).json({ error: 'A valid phone number is required.' });

  const timeLabel = TIME_SLOT_LABELS[time] || time || 'Any time';
  const subject = `New booking — ${name}${
    serviceTitle ? ` · ${serviceTitle}` : ''
  }`;

  const text = [
    `Name: ${name}`,
    `Phone: ${phone}`,
    serviceTitle &&
      `Service: ${serviceTitle}${serviceSlug ? ` (${serviceSlug})` : ''}`,
    date && `Preferred date: ${date}`,
    `Preferred time: ${timeLabel}`,
    address && `Address: ${address}`,
    notes && `\nNotes:\n${notes}`,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;line-height:1.5;">
      <h2 style="margin:0 0 12px;">New booking request</h2>
      <table style="border-collapse:collapse;font-size:14px;">
        <tr><td style="padding:4px 12px 4px 0;color:#666;">Name</td><td>${esc(name)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#666;">Phone</td><td>${esc(phone)}</td></tr>
        ${serviceTitle ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Service</td><td>${esc(serviceTitle)}${serviceSlug ? ` <span style="color:#888;">(${esc(serviceSlug)})</span>` : ''}</td></tr>` : ''}
        ${date ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Preferred date</td><td>${esc(date)}</td></tr>` : ''}
        <tr><td style="padding:4px 12px 4px 0;color:#666;">Preferred time</td><td>${esc(timeLabel)}</td></tr>
        ${address ? `<tr><td style="padding:4px 12px 4px 0;color:#666;">Address</td><td>${esc(address)}</td></tr>` : ''}
      </table>
      ${notes ? `<h3 style="margin:20px 0 6px;font-size:14px;color:#666;">Notes</h3><p style="white-space:pre-wrap;margin:0;">${esc(notes)}</p>` : ''}
    </div>
  `;

  try {
    await sendMail({ subject, text, html });
    res.json({ ok: true });
  } catch (err) {
    console.error('[booking] sendMail failed:', err);
    res
      .status(500)
      .json({ error: 'Could not submit booking. Please try again shortly.' });
  }
});

const port = process.env.PORT || 3001;
app.listen(port, () => console.log(`API listening on ${port}`));
