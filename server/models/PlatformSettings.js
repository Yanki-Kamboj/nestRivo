const mongoose = require('mongoose');

const platformSettingsSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'global' },
  platformFeePct: { type: Number, min: 0, max: 100, default: 10 },
}, { timestamps: true });

module.exports = mongoose.model('PlatformSettings', platformSettingsSchema);
