const nodemailer = require('nodemailer');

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

const safeSmtpErrorMessage = error => {
  const code = error?.code;
  if (code === 'EAUTH') return 'SMTP authentication failed.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET'].includes(code)) {
    return 'SMTP connection failed.';
  }
  if (code === 'EENVELOPE') return 'SMTP rejected the message recipient.';
  return 'SMTP delivery failed.';
};

const logSmtpError = (context, error) => {
  console.error(
    `${context} [code=${error?.code || 'UNKNOWN'} command=${error?.command || 'UNKNOWN'} responseCode=${error?.responseCode || 'N/A'}]`,
  );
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

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
}[char]));

const send = async (to, subject, title, lines, actionUrl, actionLabel = 'View reservation') => {
  if (!to) return { status: 'skipped', error: 'No recipient address' };
  const transport = createTransport();
  if (!transport) {
    if (process.env.NODE_ENV === 'production') return { status: 'failed', error: 'SMTP is not configured' };
    console.info(`[email preview] ${subject}`);
    return { status: 'skipped', error: 'SMTP is not configured in development', preview: true };
  }
  try {
    const senderAddress = process.env.SMTP_USER?.trim();
    const from = process.env.SMTP_FROM?.trim() || `NestRivo <${senderAddress}>`;
    await transport.sendMail({
      from,
      to,
      subject,
      html: `
        <div style="background:#F8F6F1;padding:32px;font-family:Arial,sans-serif;color:#252B2D">
          <div style="max-width:620px;margin:auto;background:white;border-radius:16px;overflow:hidden">
            <div style="background:#172B35;color:white;padding:24px"><h1 style="margin:0">NESTRIVO</h1></div>
            <div style="padding:28px"><h2>${escapeHtml(title)}</h2>${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}
            ${actionUrl ? `<p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#C9795D;color:white;text-decoration:none">${escapeHtml(actionLabel)}</a></p><p style="font-size:12px;color:#5A6568;word-break:break-all">If the button does not open, copy and paste this link into your browser:<br /><a href="${escapeHtml(actionUrl)}" style="color:#172B35">${escapeHtml(actionUrl)}</a></p>` : ''}
            </div>
          </div>
        </div>`,
    });
    return { status: 'sent' };
  } catch (error) {
    logSmtpError('SMTP delivery error', error);
    return { status: 'failed', error: safeSmtpErrorMessage(error) };
  }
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
