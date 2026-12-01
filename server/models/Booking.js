const mongoose = require('mongoose');
const makeBookingReference = () => `NR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

const bookingSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', required: true },
  guest: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  guestPhone: { type: String, trim: true, default: '' },
  checkIn: { type: Date, required: true },
  checkOut: { type: Date, required: true },
  guestsCount: { type: Number, required: true, min: 1, default: 1 },
  priceBreakdown: {
    nights: Number,
    basePrice: Number,
    weekendSurcharge: Number,
    cleaningFee: Number,
    extraGuestFee: Number,
    serviceFee: Number,
    taxes: Number,
  },
  status: { type: String, enum: ['pending', 'confirmed', 'rejected', 'cancelled', 'completed'], default: 'pending' },
  expiresAt: { type: Date }, // for pending bookings
  totalPrice: { type: Number, required: true },
  bookingReference: { type: String, unique: true, index: true, default: makeBookingReference },
  reviewReminderSentAt: { type: Date },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'refunded', 'partially_refunded', 'not_applicable'], default: 'pending' },
  acceptedAt: Date,
  rejectedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 500 },
  cancelledAt: Date,
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  cancellationReason: { type: String, trim: true, maxlength: 500 },
  refundAmount: { type: Number, default: 0, min: 0 },
  refundStatus: { type: String, enum: ['not_applicable', 'simulated', 'pending', 'processed', 'failed'], default: 'not_applicable' },
  emailNotifications: [{
    type: { type: String, required: true },
    status: { type: String, enum: ['sent', 'failed', 'skipped'], required: true },
    recipient: String,
    sentAt: Date,
    error: String,
  }],
}, { timestamps: true });

// Index for availability and dashboard queries
bookingSchema.index({ property: 1, checkIn: 1, checkOut: 1, status: 1 });
bookingSchema.index({ host: 1, status: 1 });
bookingSchema.index({ guest: 1, checkIn: -1 });
bookingSchema.index({ guest: 1, status: 1, checkOut: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
