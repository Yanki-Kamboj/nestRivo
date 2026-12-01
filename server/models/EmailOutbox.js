const mongoose = require('mongoose');

const emailOutboxSchema = new mongoose.Schema({
  booking: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Booking',
    required() { return String(this.type || '').startsWith('booking_'); },
  },
  type: {
    type: String,
    enum: [
      'email_verification',
      'password_reset',
      'password_reset_confirmation',
      'booking_request_guest',
      'booking_request_host',
      'booking_confirmed_guest',
      'booking_confirmed_host',
      'booking_rejected_guest',
      'booking_cancelled_guest',
      'booking_cancelled_host',
    ],
    required: true,
  },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipientEmail: { type: String, trim: true, lowercase: true },
  dedupeKey: { type: String, required: true, unique: true },
  actorName: { type: String, trim: true, maxlength: 80 },
  tokenDigest: { type: String, select: false },
  encryptedToken: { type: String, select: false },
  tokenIv: { type: String, select: false },
  tokenAuthTag: { type: String, select: false },
  tokenExpiresAt: Date,
  status: { type: String, enum: ['queued', 'processing', 'sent', 'skipped', 'failed'], default: 'queued' },
  attempts: { type: Number, min: 0, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  lockedAt: Date,
  lastError: { type: String, maxlength: 160 },
}, { timestamps: true });

emailOutboxSchema.index({ booking: 1, type: 1, recipient: 1 });
emailOutboxSchema.index({ status: 1, nextAttemptAt: 1, lockedAt: 1 });
emailOutboxSchema.index(
  { createdAt: 1 },
  {
    expireAfterSeconds: 30 * 24 * 60 * 60,
    partialFilterExpression: { status: { $in: ['sent', 'skipped', 'failed'] } },
  },
);

module.exports = mongoose.model('EmailOutbox', emailOutboxSchema);
