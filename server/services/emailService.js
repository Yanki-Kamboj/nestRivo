const nodemailer = require('nodemailer');
const { Resend } = require('resend');

const DEFAULT_RESEND_FROM = 'NestRivo <onboarding@resend.dev>';

const getEmailProvider = () => {
  const configured = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  return configured || 'smtp';
};

const createTransport = () => {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE !== undefined
    ? String(process.env.SMTP_SECURE).trim() === 'true'
    : port === 465;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure && port === 587,
    connectionTimeout: 15 * 1000,
    greetingTimeout: 15 * 1000,
    socketTimeout: 30 * 1000,
    auth: { user, pass },
  });
};

const createResendClient = () => {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;
  return new Resend(apiKey);
};

const safeSmtpErrorMessage = error => {
  const code = error?.code;
  if (code === 'EAUTH') return 'SMTP authentication failed.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET'].includes(code)) {
    return 'SMTP connection failed.';
  }
  if (code === 'EENVELOPE') return 'SMTP rejected the message recipient.';
  return 'SMTP delivery failed.';
};

const safeResendErrorMessage = error => {
  const name = error?.name;
  const code = error?.code;
  const statusCode = error?.statusCode;
  if (statusCode === 401 || statusCode === 403 || ['invalid_api_key', 'missing_api_key', 'restricted_api_key'].includes(name)) {
    return 'Resend authentication failed.';
  }
  if (statusCode === 422 || ['validation_error', 'invalid_from_address', 'missing_required_field'].includes(name)) {
    return 'Resend rejected the email payload.';
  }
  if (statusCode === 429 || ['rate_limit_exceeded', 'daily_quota_exceeded', 'monthly_quota_exceeded'].includes(name)) {
    return 'Resend rate limit or quota exceeded.';
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) {
    return 'Resend connection failed.';
  }
  return 'Resend delivery failed.';
};

const logSmtpError = (context, error) => {
  console.error(
    `${context} [code=${error?.code || 'UNKNOWN'} command=${error?.command || 'UNKNOWN'} responseCode=${error?.responseCode || 'N/A'}]`,
  );
};

const logResendError = (context, error) => {
  console.error(
    `${context} [name=${error?.name || error?.code || 'UNKNOWN'} statusCode=${error?.statusCode ?? 'N/A'}]`,
  );
};

exports.getEmailProvider = getEmailProvider;

exports.getEmailConfigurationStatus = () => {
  const provider = getEmailProvider();
  if (provider === 'resend') {
    return {
      provider: 'resend',
      configured: Boolean(process.env.RESEND_API_KEY?.trim()),
    };
  }
  if (provider === 'smtp') {
    return {
      provider: 'smtp',
      configured: Boolean(
        process.env.SMTP_HOST?.trim()
        && process.env.SMTP_USER?.trim()
        && process.env.SMTP_PASS?.trim()
      ),
    };
  }
  return { provider, configured: false };
};

exports.verifySmtpConnection = async () => {
  const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter(key => !process.env[key]?.trim());
  if (missing.length) {
    return {
      configured: false,
      ok: false,
      missing,
      error: `SMTP is not fully configured (missing: ${missing.join(', ')}).`,
    };
  }

  const transport = createTransport();
  try {
    await transport.verify();
    return { configured: true, ok: true };
  } catch (error) {
    logSmtpError('SMTP connection check failed', error);
    return {
      configured: true,
      ok: false,
      code: error?.code || 'UNKNOWN',
      error: safeSmtpErrorMessage(error),
    };
  }
};

exports.verifyEmailConnection = async () => {
  const provider = getEmailProvider();
  if (provider === 'resend') {
    if (!process.env.RESEND_API_KEY?.trim()) {
      return {
        provider: 'resend',
        configured: false,
        ok: false,
        missing: ['RESEND_API_KEY'],
        error: 'Resend is not fully configured (missing: RESEND_API_KEY).',
      };
    }
    return { provider: 'resend', configured: true, ok: true };
  }
  if (provider === 'smtp') {
    const smtpStatus = await exports.verifySmtpConnection();
    return { provider: 'smtp', ...smtpStatus };
  }
  return {
    provider,
    configured: false,
    ok: false,
    missing: ['EMAIL_PROVIDER'],
    error: `Unsupported email provider "${provider}". Use "smtp" or "resend".`,
  };
};

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
}[char]));

const buildHtml = (title, lines, actionUrl, actionLabel) => `
        <div style="background:#F8F6F1;padding:32px;font-family:Arial,sans-serif;color:#252B2D">
          <div style="max-width:620px;margin:auto;background:white;border-radius:16px;overflow:hidden">
            <div style="background:#172B35;color:white;padding:24px"><h1 style="margin:0">NESTRIVO</h1></div>
            <div style="padding:28px"><h2>${escapeHtml(title)}</h2>${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}
            ${actionUrl ? `<p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#C9795D;color:white;text-decoration:none">${escapeHtml(actionLabel)}</a></p><p style="font-size:12px;color:#5A6568;word-break:break-all">If the button does not open, copy and paste this link into your browser:<br /><a href="${escapeHtml(actionUrl)}" style="color:#172B35">${escapeHtml(actionUrl)}</a></p>` : ''}
            </div>
          </div>
        </div>`;

const sendWithSmtp = async ({ to, subject, html }) => {
  const transport = createTransport();
  if (!transport) {
    if (process.env.NODE_ENV === 'production') return { status: 'failed', error: 'SMTP is not configured' };
    console.info(`[email preview] ${subject}`);
    return { status: 'skipped', error: 'SMTP is not configured in development', preview: true };
  }
  try {
    const senderAddress = process.env.SMTP_USER?.trim();
    const from = process.env.SMTP_FROM?.trim() || `NestRivo <${senderAddress}>`;
    await transport.sendMail({ from, to, subject, html });
    return { status: 'sent' };
  } catch (error) {
    logSmtpError('SMTP delivery error', error);
    return { status: 'failed', error: safeSmtpErrorMessage(error) };
  }
};

const sendWithResend = async ({ to, subject, html }) => {
  const client = createResendClient();
  if (!client) {
    if (process.env.NODE_ENV === 'production') {
      return { status: 'failed', error: 'Resend API key is not configured.' };
    }
    console.info(`[email preview] ${subject}`);
    return { status: 'skipped', error: 'Resend API key is not configured in development', preview: true };
  }
  try {
    const from = process.env.RESEND_FROM?.trim() || process.env.EMAIL_FROM?.trim() || DEFAULT_RESEND_FROM;
    const response = await client.emails.send({ from, to, subject, html });
    if (response?.error) {
      logResendError('Resend delivery error', response.error);
      return { status: 'failed', error: safeResendErrorMessage(response.error) };
    }
    if (!response?.data?.id) {
      console.error('Resend delivery error [missing confirmation id]');
      return { status: 'failed', error: 'Resend did not confirm email delivery.' };
    }
    return { status: 'sent' };
  } catch (error) {
    logResendError('Resend delivery error', error);
    return { status: 'failed', error: safeResendErrorMessage(error) };
  }
};

const send = async (to, subject, title, lines, actionUrl, actionLabel = 'View reservation') => {
  if (!to) return { status: 'skipped', error: 'No recipient address' };
  const html = buildHtml(title, lines, actionUrl, actionLabel);
  const provider = getEmailProvider();
  if (provider === 'resend') return sendWithResend({ to, subject, html });
  if (provider === 'smtp') return sendWithSmtp({ to, subject, html });
  console.error(`Email delivery configuration error [unsupported provider=${provider}]`);
  return { status: 'failed', error: 'Unsupported email provider configuration.' };
};

const reservationUrl = bookingId => `${process.env.CLIENT_URL || 'http://localhost:5173'}/reservations/${bookingId}`;

exports.sendVerificationEmail = (email, token) => send(
  email,
  'Verify your NESTRIVO account',
  'Welcome to NESTRIVO',
  ['Verify your email address to secure your account.'],
  `${process.env.CLIENT_URL || 'http://localhost:5173'}/verify-email?token=${encodeURIComponent(token)}`,
  'Verify email',
);
exports.sendResetPasswordEmail = (email, token) => send(
  email,
  'Reset your NESTRIVO password',
  'Password reset',
  ['Use the link below to choose a new password.'],
  `${process.env.CLIENT_URL || 'http://localhost:5173'}/reset-password?token=${encodeURIComponent(token)}`,
  'Reset password',
);
exports.sendPasswordResetConfirmationEmail = email => send(
  email,
  'Your NESTRIVO password was reset',
  'Password updated',
  [
    'Your NESTRIVO account password has been reset successfully.',
    'If you did not make this change, request another password reset immediately.',
  ],
  `${process.env.CLIENT_URL || 'http://localhost:5173'}/login`,
  'Sign in',
);
exports.sendSmtpTestEmail = email => send(
  email,
  'NestRivo SMTP test email',
  'Gmail SMTP delivery is active',
  [
    'This is a test email from your local NestRivo server.',
    'Your Gmail SMTP transport and sender identity are configured correctly.',
  ],
);
exports.sendBookingRequestGuest = (guest, booking) => send(guest.email, 'Your NESTRIVO booking request has been received', 'Booking request received', [
  `Guest: ${guest.name}`,
  `Property: ${booking.property.title}`,
  `Dates: ${booking.checkIn.toLocaleDateString()} - ${booking.checkOut.toLocaleDateString()}`,
  `Guests: ${booking.guestsCount}`,
  `Booking reference: ${booking.bookingReference}`,
  'Status: Pending host approval',
], reservationUrl(booking._id));
exports.sendBookingRequestHost = (host, booking) => send(host.email, 'New reservation request on NESTRIVO', 'New reservation request', [
  `Guest: ${booking.guest.name}`,
  `Property: ${booking.property.title}`,
  `Dates: ${booking.checkIn.toLocaleDateString()} - ${booking.checkOut.toLocaleDateString()}`,
  `Guests: ${booking.guestsCount}`,
  `Booking amount: ₹${booking.totalPrice.toFixed(2)}`,
], `${process.env.CLIENT_URL || 'http://localhost:5173'}/host/dashboard`);
exports.sendBookingConfirmedGuest = (guest, booking, host) => send(guest.email, 'Your NESTRIVO reservation is confirmed!', 'Reservation confirmed', [
  `Guest: ${guest.name}`,
  `Property: ${booking.property.title}`,
  `Dates: ${booking.checkIn.toLocaleDateString()} - ${booking.checkOut.toLocaleDateString()}`,
  `Guests: ${booking.guestsCount}`,
  `Total: ₹${booking.totalPrice.toFixed(2)}`,
  `Booking reference: ${booking.bookingReference}`,
  `Host: ${host.hostProfile?.displayName || host.name}`,
  `Host email: ${host.email}`,
  `Host phone: ${host.hostProfile?.phone || 'Not provided'}`,
  `Address: ${booking.property.location}`,
], reservationUrl(booking._id));
exports.sendBookingConfirmedHost = (host, booking) => send(host.email, 'Your property has a confirmed reservation!', 'Reservation confirmed', [
  `Guest: ${booking.guest.name}`,
  `Guest email: ${booking.guest.email}`,
  `Guest phone: ${booking.guestPhone || 'Not provided'}`,
  `Property: ${booking.property.title}`,
  `Dates: ${booking.checkIn.toLocaleDateString()} - ${booking.checkOut.toLocaleDateString()}`,
  `Guests: ${booking.guestsCount}`,
  `Booking reference: ${booking.bookingReference}`,
  `Amount: ₹${booking.totalPrice.toFixed(2)}`,
], `${process.env.CLIENT_URL || 'http://localhost:5173'}/host/dashboard`);
exports.sendBookingRejectedGuest = (guest, booking, reason) => send(guest.email, 'Your NESTRIVO booking request was rejected', 'Booking request rejected', [
  `Property: ${booking.property.title}`,
  `Booking reference: ${booking.bookingReference}`,
  `Dates: ${booking.checkIn.toLocaleDateString()} - ${booking.checkOut.toLocaleDateString()}`,
  `Reason: ${reason || 'No reason was provided'}`,
], reservationUrl(booking._id));
exports.sendBookingCancelled = (recipient, booking, cancelledByName, reason) => send(recipient.email, 'Your NESTRIVO reservation has been cancelled', 'Reservation cancelled', [
  `Cancelled by: ${cancelledByName}`,
  `Property: ${booking.property.title}`,
  `Booking reference: ${booking.bookingReference}`,
  `Dates: ${booking.checkIn.toLocaleDateString()} - ${booking.checkOut.toLocaleDateString()}`,
  `Cancellation reason: ${reason || 'No reason was provided'}`,
  `Refund amount: ₹${booking.refundAmount.toFixed(2)}`,
  `Refund status: ${booking.refundStatus}`,
], reservationUrl(booking._id));
