const mongoose = require('mongoose');
const slugify = require('slugify');

const propertySchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: { type: String, required: true },
  location: { type: String, required: true },
  price: { type: Number, required: true },
  maxGuests: { type: Number, min: 1, default: 2 },
  slug: { type: String, unique: true },
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
  host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amenities: [{ type: String }],
  images: [{ type: String }],
  bedrooms: { type: Number, min: 0, default: 1 },
  bathrooms: { type: Number, min: 0, default: 1 },
  type: { type: String, trim: true },
  entireHome: { type: Boolean, default: true },
  instantBooking: { type: Boolean, default: false },
  freeCancellation: { type: Boolean, default: false },
  petFriendly: { type: Boolean, default: false },
  averageRating: { type: Number, min: 0, max: 5, default: 0 },
  reviewCount: { type: Number, min: 0, default: 0 },
  viewCount: { type: Number, min: 0, default: 0 },
  isFeatured: { type: Boolean, default: false },
  approvalStatus: { type: String, enum: ['approved'], default: 'approved' },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

// Generate slug before save
propertySchema.pre('save', function(next) {
  if (!this.isModified('title')) return next();
  this.slug = slugify(this.title, { lower: true, strict: true });
  next();
});

propertySchema.pre('insertMany', function(next, docs) {
  docs.forEach(doc => {
    doc.slug = slugify(doc.title, { lower: true, strict: true });
  });
  next();
});

// Text index for search
propertySchema.index({ title: 'text', description: 'text', location: 'text' });
// Compound index for filters (example)
propertySchema.index({ price: 1, approvalStatus: 1, isActive: 1 });

// Additional index for active/approved queries
propertySchema.index({ isActive: 1, approvalStatus: 1 });
module.exports = mongoose.model('Property', propertySchema);
