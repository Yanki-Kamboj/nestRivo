// server/controllers/propertyController.js
const Property = require('../models/Property');
const Booking = require('../models/Booking');
const HostBlockedDate = require('../models/HostBlockedDate');
const Wishlist = require('../models/Wishlist');
const asyncHandler = require('../utils/asyncHandler');
const { AppError } = require('../utils/AppError');
const acquirePropertyBookingLock = require('../services/propertyBookingLock');
const withMongoTransaction = require('../services/mongoTransaction');
const {
  cleanupImageAssets,
  getPropertyImageAssets,
  uploadImages,
} = require('../services/imageStorage');

/** Helper to build filter object (same as in Phase 9) */
const buildFilters = (q) => {
  const filters = { isActive: true, approvalStatus: 'approved' };
  const and = [];
  if (q.destination) and.push({ $text: { $search: q.destination } });
  if (q.minPrice !== undefined) and.push({ price: { $gte: Number(q.minPrice) } });
  if (q.maxPrice !== undefined) and.push({ price: { $lte: Number(q.maxPrice) } });
  if (q.guests !== undefined) and.push({ maxGuests: { $gte: Number(q.guests) } });
  if (q.bedrooms !== undefined) and.push({ bedrooms: { $gte: Number(q.bedrooms) } });
  if (q.bathrooms !== undefined) and.push({ bathrooms: { $gte: Number(q.bathrooms) } });
  if (q.type)      and.push({ type: q.type });
  if (q.category)  and.push({ category: q.category });
  if (q.entireHome)   and.push({ entireHome: q.entireHome === 'true' });
  if (q.instant)      and.push({ instantBooking: q.instant === 'true' });
  if (q.freeCancel)   and.push({ freeCancellation: q.freeCancel === 'true' });
  if (q.petFriendly)  and.push({ petFriendly: q.petFriendly === 'true' });
  if (q.amenities) {
    const list = Array.isArray(q.amenities) ? q.amenities : [q.amenities];
    and.push({ amenities: { $all: list } });
  }
  if (q.minRating) and.push({ averageRating: { $gte: Number(q.minRating) } });
  if (q.checkIn && q.checkOut) {
    filters.__availability = { checkIn: new Date(q.checkIn), checkOut: new Date(q.checkOut) };
  }
  if (and.length) filters.$and = and;
  return filters;
};

/** GET /api/properties – search with filters, sort, pagination */
exports.searchProperties = asyncHandler(async (req, res) => {
  const { page, limit, sort } = req.validatedQuery;
  const filters = buildFilters(req.validatedQuery);
  const pipeline = [{ $match: filters }];

  // Availability exclusion via $lookup if needed
  if (filters.__availability) {
    const { checkIn, checkOut } = filters.__availability;
    delete filters.__availability;
    pipeline.push({
      $lookup: {
        from: 'bookings',
        let: { propId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$property', '$$propId'] },
                  { $in: ['$status', ['confirmed', 'pending']] },
                  {
                    $or: [
                      { $and: [{ $lte: ['$checkIn', checkIn] }, { $gt: ['$checkOut', checkIn] }] },
                      { $and: [{ $lt: ['$checkIn', checkOut] }, { $gte: ['$checkOut', checkOut] }] },
                      { $and: [{ $gte: ['$checkIn', checkIn] }, { $lte: ['$checkOut', checkOut] }] },
                    ],
                  },
                ],
              },
            },
          },
        ],
        as: 'conflicts',
      },
    });
    pipeline.push({
      $lookup: {
        from: 'hostblockeddates',
        let: { propId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$property', '$$propId'] },
                  { $lt: ['$start', checkOut] },
                  { $gt: ['$end', checkIn] },
                ],
              },
            },
          },
        ],
        as: 'blockedConflicts',
      },
    });
    pipeline.push({ $match: { conflicts: { $size: 0 }, blockedConflicts: { $size: 0 } } });
  }

  // Sorting
  const sortStage = {};
  switch (sort) {
    case 'price-asc': sortStage.price = 1; break;
    case 'price-desc': sortStage.price = -1; break;
    case 'rating': sortStage.averageRating = -1; break;
    case 'reviews': sortStage.reviewCount = -1; break;
    default: sortStage.createdAt = -1; // recommended fallback
  }
  pipeline.push({ $sort: sortStage });

  // Pagination and total count
  const skip = (page - 1) * limit;
  pipeline.push({
    $facet: {
      metadata: [{ $count: 'total' }],
      data: [{ $skip: skip }, { $limit: Number(limit) }],
    },
  },
  { $addFields: { total: { $arrayElemAt: ['$metadata.total', 0] } } },
  { $project: { metadata: 0 } });

  const result = await Property.aggregate(pipeline);
  const { data = [], total = 0 } = result[0] || {};
  res.json({ success: true, total, page: Number(page), limit: Number(limit), data });
});

/** GET availability for a single property */
exports.getPropertyAvailability = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const bookings = await Booking.find({
    property: id,
    status: { $in: ['confirmed', 'pending'] },
    checkOut: { $gte: new Date() },
  }).select('checkIn checkOut -_id');
  const hostBlocks = await HostBlockedDate.find({
    property: id,
    end: { $gte: new Date() },
  }).select('start end -_id');
  const blocked = [
    ...bookings.map(b => ({ start: b.checkIn, end: b.checkOut, type: 'booking' })),
    ...hostBlocks.map(date => ({ start: date.start, end: date.end, type: 'host-block' })),
  ];
  res.json({ success: true, data: blocked });
});

exports.listMyProperties = asyncHandler(async (req, res) => {
  const properties = await Property.find({ host: req.user._id }).sort({ createdAt: -1 });
  res.json({ success: true, data: properties });
});

exports.getPropertyById = asyncHandler(async (req, res) => {
  const property = await Property.findOne({
    _id: req.params.id,
    isActive: true,
    approvalStatus: 'approved',
  }).populate('host', 'name hostProfile.displayName');
  if (!property) throw new AppError('Property not found', 404);
  res.json({ success: true, data: property });
});

exports.createProperty = asyncHandler(async (req, res) => {
  const files = req.files || [];
  const imageAssets = await uploadImages(files);
  let property;

  try {
    property = await Property.create({
      ...req.body,
      images: imageAssets.map(image => image.url),
      imageAssets,
      host: req.user._id,
      approvalStatus: 'approved',
      isActive: true,
    });
  } catch (error) {
    const cleanupErrors = await cleanupImageAssets(imageAssets);
    cleanupErrors.forEach(cleanupError => {
      console.error('Failed to clean up a listing photo after a property save error:', cleanupError.message);
    });
    throw error;
  }

  res.status(201).json({ success: true, data: property });
});

exports.updateMyProperty = asyncHandler(async (req, res) => {
  const property = await Property.findOne({ _id: req.params.id, host: req.user._id });
  if (!property) throw new AppError('Property not found', 404);

  const { replaceImages, ...propertyFields } = req.body;
  const files = req.files || [];
  const newAssets = await uploadImages(files);
  const currentImages = property.images || [];
  if (!replaceImages && currentImages.length + newAssets.length > 5) {
    const cleanupErrors = await cleanupImageAssets(newAssets);
    cleanupErrors.forEach(error => console.error('Failed to clean up an unused listing photo:', error.message));
    throw new AppError('A listing can include up to 5 photos.', 400);
  }

  const oldAssets = replaceImages ? getPropertyImageAssets(property) : [];
  Object.assign(property, propertyFields);
  if (replaceImages || newAssets.length) {
    property.images = replaceImages
      ? newAssets.map(asset => asset.url)
      : [...currentImages, ...newAssets.map(asset => asset.url)];
    property.imageAssets = replaceImages
      ? newAssets
      : [...(property.imageAssets || []), ...newAssets];
  }

  try {
    await property.save();
  } catch (error) {
    const cleanupErrors = await cleanupImageAssets(newAssets);
    cleanupErrors.forEach(cleanupError => {
      console.error('Failed to clean up a listing photo after a property update error:', cleanupError.message);
    });
    throw error;
  }

  const retainedUrls = new Set(property.images);
  const cleanupErrors = await cleanupImageAssets(oldAssets.filter(asset => !retainedUrls.has(asset.url)));
  cleanupErrors.forEach(error => {
    console.error(`Failed to clean up a replaced listing photo for property ${property._id}:`, error.message);
  });
  res.json({ success: true, data: property });
});

exports.deleteMyProperty = asyncHandler(async (req, res) => {
  let propertyAssets = [];
  await withMongoTransaction(async session => {
    const property = await acquirePropertyBookingLock(req.params.id, session, req.user._id);
    if (!property) throw new AppError('Property not found', 404);
    propertyAssets = getPropertyImageAssets(property);

    const hasBookingHistory = await Booking.exists({ property: property._id }).session(session);
    if (hasBookingHistory) {
      throw new AppError('Properties with booking history cannot be removed. Pause the listing instead.', 409);
    }

    await HostBlockedDate.deleteMany({ property: property._id }, { session });
    await Wishlist.deleteMany({ property: property._id }, { session });
    const deleted = await Property.deleteOne({ _id: property._id, host: req.user._id }, { session });
    if (!deleted.deletedCount) throw new AppError('Property not found', 404);
  });
  const cleanupErrors = await cleanupImageAssets(propertyAssets);
  cleanupErrors.forEach(error => {
    console.error(`Failed to clean up a deleted listing photo for property ${req.params.id}:`, error.message);
  });
  res.json({ success: true, message: 'Property removed' });
});

/** Helper endpoints (placeholders) */
exports.getPopularDestinations = asyncHandler(async (req, res) => {
  const destinations = await Property.aggregate([
    { $match: { isActive: true, approvalStatus: 'approved' } },
    { $group: { _id: '$location', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 10 },
  ]);
  res.json({ success: true, data: destinations });
});

exports.getTrendingProperties = asyncHandler(async (req, res) => {
  const trending = await Property.find({ isActive: true, approvalStatus: 'approved' })
    .sort({ viewCount: -1 })
    .limit(12);
  res.json({ success: true, data: trending });
});

exports.getFeaturedProperties = asyncHandler(async (req, res) => {
  const featured = await Property.find({ isActive: true, approvalStatus: 'approved', isFeatured: true })
    .limit(12);
  res.json({ success: true, data: featured });
});

module.exports = {
  searchProperties: exports.searchProperties,
  getPopularDestinations: exports.getPopularDestinations,
  getTrendingProperties: exports.getTrendingProperties,
  getFeaturedProperties: exports.getFeaturedProperties,
  getPropertyAvailability: exports.getPropertyAvailability,
  listMyProperties: exports.listMyProperties,
  getPropertyById: exports.getPropertyById,
  createProperty: exports.createProperty,
  updateMyProperty: exports.updateMyProperty,
  deleteMyProperty: exports.deleteMyProperty,
};
