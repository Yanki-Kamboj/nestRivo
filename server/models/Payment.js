const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true },
  amount: { type: Number, required: true, min: 0 },
  isTest: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'paid', 'refunded', 'failed'], default: 'paid' },
  provider: { type: String, default: 'manual' },
}, { timestamps: true });

module.exports = mongoose.model('Payment', paymentSchema);
