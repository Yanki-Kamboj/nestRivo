const Booking = require('../models/Booking');
const HostBlockedDate = require('../models/HostBlockedDate');
const Property = require('../models/Property');
const Payment = require('../models/Payment');
const PlatformSettings = require('../models/PlatformSettings');
const { AppError } = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const acquirePropertyBookingLock = require('../services/propertyBookingLock');
const withMongoTransaction = require('../services/mongoTransaction');

exports.completeOnboarding = asyncHandler(async (req, res) => {
  const user = req.user;
  if (user.hostProfile?.status === 'suspended') {
    throw new AppError('Host access is suspended. Contact support for assistance.', 403);
  }
  user.hostProfile = {
    ...(user.hostProfile ? user.hostProfile.toObject() : {}),
    ...req.body,
    status: 'active',
    onboardedAt: user.hostProfile.onboardedAt || new Date(),
  };
  user.roles = [...new Set([...(user.roles || []), 'guest', 'host'])];
  if (!user.isAdmin && user.role !== 'admin') user.role = 'host';
  await user.save();

  res.json({
    success: true,
    data: {
      id: user.id,
      name: user.name,
      email: user.email,
      roles: user.roles,
      isAdmin: Boolean(user.isAdmin),
      role: user.role,
      hostProfile: user.hostProfile,
    },
  });
});

exports.getOverview = asyncHandler(async (req, res) => {
  const properties = await Property.find({ host: req.user._id }).select('_id isActive approvalStatus');
  const propertyIds = properties.map(property => property._id);
  const bookingQuery = {
    $or: [{ host: req.user._id }, { property: { $in: propertyIds } }],
  };
  const bookings = await Booking.find(bookingQuery).select('_id property host status totalPrice checkIn checkOut');
  const payments = await Payment.find({
    booking: { $in: bookings.map(booking => booking._id) },
    isTest: { $ne: true },
    status: { $ne: 'failed' },
  }).select('booking amount');
  const paidAmounts = new Map(payments.map(payment => [payment.booking.toString(), payment.amount]));
  const settings = await PlatformSettings.findOne({ key: 'global' });
  const feePercent = settings?.platformFeePct ?? Number(process.env.PLATFORM_FEE_PERCENT || 10);
  const monthlyRevenue = new Map();

  bookings.forEach(booking => {
    const gross = paidAmounts.get(booking._id.toString());
    if (gross === undefined) return;
    const month = (booking.checkOut || booking.checkIn).toISOString().slice(0, 7);
    monthlyRevenue.set(month, (monthlyRevenue.get(month) || 0) + gross);
  });

  const revenue = [...monthlyRevenue.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([month, gross]) => ({
      month,
      gross,
      net: Number((gross * (1 - feePercent / 100)).toFixed(2)),
    }));

  res.json({
    success: true,
    data: {
      analytics: {
        totalListings: properties.length,
        activeListings: properties.filter(property => property.isActive && property.approvalStatus === 'approved').length,
        totalBookings: bookings.length,
        upcomingBookings: bookings.filter(booking =>
          ['pending', 'confirmed'].includes(booking.status) && booking.checkIn >= new Date()
        ).length,
        earnings: Number(revenue.reduce((total, entry) => total + entry.net, 0).toFixed(2)),
        revenue,
      },
    },
  });
});

exports.getBlockedDates = asyncHandler(async (req, res) => {
  const property = await Property.findOne({ _id: req.params.propertyId, host: req.user._id }).select('_id');
  if (!property) throw new AppError('Property not found', 404);

  const dates = await HostBlockedDate.find({ property: property._id }).sort({ start: 1 });
  res.json({ success: true, data: dates });
});

exports.addBlockedDate = asyncHandler(async (req, res) => {
  const { propertyId } = req.params;
  const { start, end, reason } = req.body;
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    throw new AppError('Choose a valid date range', 400);
  }

  const blockedDate = await withMongoTransaction(async session => {
    const property = await acquirePropertyBookingLock(propertyId, session, req.user._id);
    if (!property) throw new AppError('Property not found', 404);

    const bookingConflict = await Booking.exists({
      property: property._id,
      status: { $in: ['pending', 'confirmed'] },
      checkIn: { $lt: endDate },
      checkOut: { $gt: startDate },
    }).session(session);
    if (bookingConflict) throw new AppError('Dates overlap an existing booking', 409);

    const [createdBlockedDate] = await HostBlockedDate.create([{
      property: property._id,
      start: startDate,
      end: endDate,
      reason,
      createdBy: req.user._id,
    }], { session });
    return createdBlockedDate;
  });
  res.status(201).json({ success: true, data: blockedDate });
});

exports.removeBlockedDate = asyncHandler(async (req, res) => {
  const blockedDate = await HostBlockedDate.findOne({
    _id: req.params.blockedDateId,
    createdBy: req.user._id,
  });
  if (!blockedDate) throw new AppError('Blocked date not found', 404);

  const ownedProperty = await Property.exists({ _id: blockedDate.property, host: req.user._id });
  if (!ownedProperty) throw new AppError('Blocked date not found', 404);

  await blockedDate.deleteOne();
  res.json({ success: true, message: 'Availability updated' });
});
