const crypto = require('crypto');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const EmailOutbox = require('../models/EmailOutbox');
const User = require('../models/User');
const emailService = require('./emailService');

const MAX_ATTEMPTS = 5;
const LOCK_TIMEOUT_MS = 60 * 1000;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;
const initializationByDatabase = new WeakMap();

const emailSenders = {
  booking_request_guest: (booking) => emailService.sendBookingRequestGuest(booking.guest, booking),
  booking_request_host: (booking) => emailService.sendBookingRequestHost(booking.host, booking),
  booking_confirmed_guest: (booking) => emailService.sendBookingConfirmedGuest(booking.guest, booking, booking.host),
  booking_confirmed_host: (booking) => emailService.sendBookingConfirmedHost(booking.host, booking),
  booking_rejected_guest: (booking) => emailService.sendBookingRejectedGuest(booking.guest, booking, booking.rejectionReason),
  booking_cancelled_guest: (booking, job) => emailService.sendBookingCancelled(
    booking.guest,
    booking,
    job.actorName || booking.cancelledBy?.name || 'NESTRIVO',
    booking.cancellationReason,
  ),
  booking_cancelled_host: (booking, job) => emailService.sendBookingCancelled(
    booking.host,
    booking,
    job.actorName || booking.cancelledBy?.name || 'NESTRIVO',
    booking.cancellationReason,
  ),
};

const safeDeliveryError = error => {
  const code = error?.code;
  if (code === 'EAUTH') return 'SMTP authentication failed.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET'].includes(code)) {
    return 'SMTP connection failed.';
  }
  if (code === 'EENVELOPE') return 'SMTP rejected the message recipient.';
  return 'Email delivery failed.';
};

const hashEmailToken = token => crypto.createHash('sha256').update(token).digest('hex');
const getEmailTokenKey = () => {
  const secret = process.env.EMAIL_OUTBOX_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret) throw new Error('An email outbox encryption key is required.');
  return crypto.createHash('sha256').update(secret).digest();
};

const encryptEmailToken = token => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEmailTokenKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    encryptedToken: encrypted.toString('base64'),
    tokenIv: iv.toString('base64'),
    tokenAuthTag: cipher.getAuthTag().toString('base64'),
  };
};

const decryptEmailToken = item => {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEmailTokenKey(),
    Buffer.from(item.tokenIv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(item.tokenAuthTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(item.encryptedToken, 'base64')),
    decipher.final(),
  ]).toString('utf8');
};

const ensureOutboxStorage = async () => {
  const database = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !database) {
    throw new Error('MongoDB must be connected before using the email outbox.');
  }
  if (initializationByDatabase.has(database)) {
    return initializationByDatabase.get(database);
  }

  const initialization = (async () => {
    try {
      await EmailOutbox.createCollection();
    } catch (error) {
      if (error.codeName !== 'NamespaceExists') throw error;
    }
    await EmailOutbox.syncIndexes();
  })();
  initializationByDatabase.set(database, initialization);
  try {
    await initialization;
  } catch (error) {
    initializationByDatabase.delete(database);
    throw error;
  }
};

const enqueueBookingEmails = async (booking, messages, session) => {
  if (!messages.length) return [];
  const documents = messages.map(({ type, recipient, actorName }) => ({
    booking: booking._id,
    type,
    recipient,
    actorName,
    dedupeKey: `booking:${booking._id}:${type}:${recipient}`,
  }));
  return EmailOutbox.create(documents, { session });
};

const enqueueAuthEmail = async ({ type, recipient, email, token, expiresAt }) => {
  if (!['email_verification', 'password_reset', 'password_reset_confirmation'].includes(type)) {
    throw new Error('Unsupported authentication email type.');
  }
  await ensureOutboxStorage();
  if (type === 'password_reset_confirmation') {
    return EmailOutbox.create({
      type,
      recipient,
      recipientEmail: email,
      dedupeKey: `auth:${type}:${recipient}:${crypto.randomUUID()}`,
    });
  }
  const tokenDigest = hashEmailToken(token);
  const encrypted = encryptEmailToken(token);
  return EmailOutbox.create({
    type,
    recipient,
    recipientEmail: email,
    dedupeKey: `auth:${type}:${recipient}:${tokenDigest}`,
    tokenDigest,
    tokenExpiresAt: expiresAt,
    ...encrypted,
  });
};

const recordBookingDelivery = async (bookingId, type, recipient, result) => {
  const values = {
    'emailNotifications.$.status': result.status,
    'emailNotifications.$.recipient': recipient,
  };
  if (result.status === 'sent') values['emailNotifications.$.sentAt'] = new Date();
  if (result.error) values['emailNotifications.$.error'] = result.error;

  const existing = await Booking.updateOne({
    _id: bookingId,
    emailNotifications: { $elemMatch: { type, recipient } },
  }, {
    $set: values,
    ...(result.status === 'sent' || !result.error
      ? { $unset: { 'emailNotifications.$.error': 1 } }
      : {}),
  });
  if (existing.matchedCount) return;

  await Booking.updateOne({ _id: bookingId }, {
    $push: {
      emailNotifications: {
        type,
        status: result.status,
        recipient,
        sentAt: result.status === 'sent' ? new Date() : undefined,
        error: result.error,
      },
    },
  });
};

const retryDelay = attempts => Math.min(30 * 1000 * (2 ** Math.max(0, attempts - 1)), MAX_RETRY_DELAY_MS);

const deliverOutboxItem = async itemId => {
  const now = new Date();
  const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS);
  const item = await EmailOutbox.findOneAndUpdate({
    _id: itemId,
    attempts: { $lt: MAX_ATTEMPTS },
    $or: [
      { status: 'queued', nextAttemptAt: { $lte: now } },
      { status: 'processing', lockedAt: { $lte: staleLock } },
    ],
  }, {
    $set: { status: 'processing', lockedAt: now },
    $inc: { attempts: 1 },
  }, { new: true }).select('+tokenDigest +encryptedToken +tokenIv +tokenAuthTag');
  if (!item) return null;

  let booking;
  let recipientAddress = '';
  let result;
  try {
    if (item.booking) {
      booking = await Booking.findById(item.booking).populate([
        { path: 'property', select: 'title location images' },
        { path: 'guest', select: 'name email phone' },
        { path: 'host', select: 'name email hostProfile' },
        { path: 'cancelledBy', select: 'name' },
      ]);
      if (!booking) throw new Error('Booking record is unavailable.');

      const recipient = String(item.recipient) === String(booking.guest?._id)
        ? booking.guest
        : String(item.recipient) === String(booking.host?._id) ? booking.host : null;
      if (!recipient) throw new Error('Email recipient is unavailable.');
      recipientAddress = recipient.email || '';

      const sender = emailSenders[item.type];
      if (!sender) throw new Error('Unsupported booking email type.');
      result = await sender(booking, item);
    } else {
      const user = await User.findById(item.recipient).select(
        'email resetToken resetTokenExpires emailVerificationToken emailVerificationTokenExpires isEmailVerified emailVerified',
      );
      if (!user) throw new Error('Email recipient is unavailable.');
      recipientAddress = item.recipientEmail || user.email;

      const recipientMatches = String(user.email || '').trim().toLowerCase()
        === String(recipientAddress || '').trim().toLowerCase();
      if (item.type === 'password_reset_confirmation') {
        if (!recipientMatches) {
          result = { status: 'skipped', error: 'Authentication email link is no longer current.' };
        } else {
          result = await emailService.sendPasswordResetConfirmationEmail(recipientAddress);
        }
      } else {
        const tokenMatches = item.type === 'email_verification'
          ? user.emailVerificationToken === item.tokenDigest
            && user.emailVerificationTokenExpires > now
            && recipientMatches
            && user.isEmailVerified !== true
            && user.emailVerified !== true
          : user.resetToken === item.tokenDigest
            && user.resetTokenExpires > now
            && recipientMatches;
        if (!tokenMatches) {
          result = { status: 'skipped', error: 'Authentication email link is no longer current.' };
        } else {
          const token = decryptEmailToken(item);
          result = item.type === 'email_verification'
            ? await emailService.sendVerificationEmail(recipientAddress, token)
            : await emailService.sendResetPasswordEmail(recipientAddress, token);
        }
      }
    }
  } catch (error) {
    result = { status: 'failed', error: safeDeliveryError(error) };
  }

  const completedAt = new Date();
  const status = result.status === 'sent' || result.status === 'skipped'
    ? result.status
    : item.attempts >= MAX_ATTEMPTS ? 'failed' : 'queued';
  const set = { status };
  const unset = { lockedAt: 1 };
  if (result.status === 'failed') set.lastError = result.error || 'Email delivery failed.';
  else unset.lastError = 1;
  if (status === 'queued') set.nextAttemptAt = new Date(completedAt.getTime() + retryDelay(item.attempts));

  await EmailOutbox.updateOne({ _id: item._id, status: 'processing' }, { $set: set, $unset: unset });
  if (booking) {
    try {
      await recordBookingDelivery(booking._id, item.type, recipientAddress, result);
    } catch (error) {
      console.error(`Could not record email attempt for booking ${booking._id}.`);
    }
  }

  return { status, attempts: item.attempts, error: result.error };
};

const processPendingEmails = async (batchSize = 25) => {
  await ensureOutboxStorage();
  const now = new Date();
  const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS);
  await EmailOutbox.updateMany({
    attempts: { $gte: MAX_ATTEMPTS },
    $or: [
      { status: 'queued' },
      { status: 'processing', lockedAt: { $lte: staleLock } },
    ],
  }, {
    $set: { status: 'failed', lastError: 'Maximum retry attempts reached.' },
    $unset: { lockedAt: 1 },
  });
  const items = await EmailOutbox.find({
    attempts: { $lt: MAX_ATTEMPTS },
    $or: [
      { status: 'queued', nextAttemptAt: { $lte: now } },
      { status: 'processing', lockedAt: { $lte: staleLock } },
    ],
  }).sort({ createdAt: 1 }).limit(batchSize).select('_id');

  for (const item of items) {
    await deliverOutboxItem(item._id);
  }
};

let workerTimer;
let workerRunPromise;
const startEmailOutboxWorker = () => {
  if (workerTimer) return workerTimer;

  const run = () => {
    if (workerRunPromise) return workerRunPromise;
    workerRunPromise = processPendingEmails().catch(error => {
      console.error('Email outbox processing failed:', safeDeliveryError(error));
    }).finally(() => {
      workerRunPromise = undefined;
    });
    return workerRunPromise;
  };
  void run();
  workerTimer = setInterval(() => { void run(); }, 30 * 1000);
  workerTimer.unref?.();
  return workerTimer;
};

const stopEmailOutboxWorker = () => {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = undefined;
  }
  return workerRunPromise || Promise.resolve();
};

module.exports = {
  ensureOutboxStorage,
  enqueueBookingEmails,
  enqueueAuthEmail,
  deliverOutboxItem,
  processPendingEmails,
  startEmailOutboxWorker,
  stopEmailOutboxWorker,
};
