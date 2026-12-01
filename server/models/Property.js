const crypto = require('crypto');
const mongoose = require('mongoose');
const slugify = require('slugify');

const buildUniqueSlug = title => {
  const base = slugify(String(title || ''), { lower: true, strict: true }) || 'listing';
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
};

const imageAssetSchema = new mongoose.Schema({
  url: { type: String, required: true },
  publicId: { type: String },
  provider: { type: String, enum: ['cloudinary', 'local'], required: true },
}, { _id: false });

const propertySchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: { type: String, required: true },
  location: { type: String, required: true },
  price: { type: Number, required: true },
  maxGuests: { type: Number, min: 1, default: 2 },
  slug: { type: String, unique: true },
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
  host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  bookingLockVersion: { type: Number, default: 0, select: false },
  amenities: [{ type: String }],
  images: [{ type: String }],
  imageAssets: { type: [imageAssetSchema], default: [] },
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

// Generate unique slug before save
propertySchema.pre('save', function(next) {
  if (!this.isModified('title') && this.slug) return next();
  this.slug = buildUniqueSlug(this.title);
  next();
});

propertySchema.pre('insertMany', function(next, docs) {
  docs.forEach(doc => {
    if (!doc.slug) doc.slug = buildUniqueSlug(doc.title);
  });
  next();
});

// Text index for search
propertySchema.index({ title: 'text', description: 'text', location: 'text' });
// Compound indexes for public search, sorting, and host dashboard queries
propertySchema.index({ price: 1, approvalStatus: 1, isActive: 1 });
propertySchema.index({ isActive: 1, approvalStatus: 1, createdAt: -1 });
propertySchema.index({ isActive: 1, approvalStatus: 1, viewCount: -1 });
propertySchema.index({ isActive: 1, approvalStatus: 1, isFeatured: 1 });
propertySchema.index({ host: 1, createdAt: -1 });
module.exports = mongoose.model('Property', propertySchema);
