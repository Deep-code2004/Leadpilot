const nodemailer = require('nodemailer');
const { esc } = require('./util');

let testSender = null;

function isConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

function setTestSender(fn) {
  testSender = fn;
}

function createTransport() {
  const port = Number.parseInt(process.env.SMTP_PORT || '465', 10);
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function sendPasswordResetEmail({ to, name, resetUrl }) {
  if (testSender) {
    return testSender({ to, name, resetUrl });
  }
  if (!isConfigured()) {
    throw new Error('Gmail SMTP is not configured. Set SMTP_USER and SMTP_PASS (Gmail App Password) in .env.');
  }
  const from = process.env.SMTP_FROM || `LeadPilot <${process.env.SMTP_USER}>`;
  const transporter = createTransport();
  await transporter.sendMail({
    from,
    to,
    subject: 'Reset your LeadPilot password',
    text: `Hi ${name || 'there'},\n\nWe received a request to reset your LeadPilot password.\nOpen this link within 30 minutes to set a new password:\n\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `<p>Hi ${esc(name || 'there')},</p>
<p>We received a request to reset your LeadPilot password.</p>
<p><a href="${esc(resetUrl)}" style="display:inline-block;padding:10px 16px;background:#1d5fd1;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Reset password</a></p>
<p>Or copy and paste this link into your browser (valid for 30 minutes):<br><code>${esc(resetUrl)}</code></p>
<p>If you did not request this, you can safely ignore this email.</p>`
  });
}

module.exports = { isConfigured, setTestSender, sendPasswordResetEmail };
