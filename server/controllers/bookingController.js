const Booking = require('../models/Booking');
const HostBlockedDate = require('../models/HostBlockedDate');
const Property = require('../models/Property');
const Review = require('../models/Review');
const { AppError } = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const Notification = require('../models/Notification');
const createReviewReminders = require('../services/reviewReminderService');
const emailService = require('../services/emailService');
const { hasCapability } = require('../middleware/requireCapability');

const CLEANING_FEE = 30;
const EXTRA_GUEST_FEE = 10;
const SERVICE_FEE_RATE = 0.1;
const TAX_RATE = 0.07;
const WEEKEND_MULTIPLIER = 1.2;
const ACTIVE_BOOKING_STATUSES = ['pending', 'confirmed'];
const MILLISECONDS_PER_NIGHT = 24 * 60 * 60 * 1000;
const makeReference = () => `NR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const roundCurrency = amount => Number(amount.toFixed(2));

const notify = (recipient, booking, type, title, message) => Notification.create({
  recipient, booking: booking._id, type, title, message,
});

const recordEmail = async (bookingId, type, recipient, result) => {
  const update = await Booking.updateOne({ _id: bookingId }, {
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
  if (!update.matchedCount) throw new Error('Booking not found while recording email delivery.');
};

const recordEmailDelivery = (booking, type, recipient, sendEmail) => async () => {
  let result;
  try {
    result = await sendEmail();
  } catch (error) {
    result = { status: 'failed', error: error.message };
  }
  await recordEmail(booking._id, type, recipient, result);
};

const runSideEffects = async (bookingId, effects) => {
  await Promise.all(effects.map(async ({ label, run }) => {
    try {
      await run();
    } catch (error) {
      console.error(`${label} failed for booking ${bookingId}:`, error);
    }
  }));
};

const getQuote = (price, start, end, guests) => {
  const nights = Math.round((end - start) / MILLISECONDS_PER_NIGHT);
  const basePrice = roundCurrency(price * nights);
  const fullWeeks = Math.floor(nights / 7);
  let weekendCount = fullWeeks * 2;
  for (let offset = 0; offset < nights % 7; offset += 1) {
    const day = (start.getUTCDay() + offset) % 7;
    if (day === 0 || day === 6) weekendCount += 1;
  }

  const weekendSurcharge = roundCurrency(price * (WEEKEND_MULTIPLIER - 1) * weekendCount);
  const extraGuestFee = roundCurrency(Math.max(0, guests - 2) * EXTRA_GUEST_FEE * nights);
  const cleaningFee = CLEANING_FEE;
  const subtotal = roundCurrency(basePrice + weekendSurcharge + extraGuestFee + cleaningFee);
  const serviceFee = roundCurrency(subtotal * SERVICE_FEE_RATE);
  const taxes = roundCurrency(subtotal * TAX_RATE);

  return {
    nights,
    basePrice,
    weekendSurcharge,
    cleaningFee,
    extraGuestFee,
    serviceFee,
    taxes,
    totalPrice: roundCurrency(subtotal + serviceFee + taxes),
  };
};

const parseStay = (checkIn, checkOut, guests) => {
  const start = new Date(checkIn);
  const end = new Date(checkOut);
  const guestCount = Number(guests);

  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start ||
    start < new Date(new Date().setUTCHours(0, 0, 0, 0)) ||
    !Number.isInteger(guestCount) ||
    guestCount < 1
  ) {
    throw new AppError('Choose valid dates and a guest count', 400);
  }

  return { start, end, guestCount };
};

exports.calculateQuote = asyncHandler(async (req, res) => {
  const { propertyId, checkIn, checkOut, guests } = req.body;
  const property = await Property.findOne({
    _id: propertyId,
    isActive: true,
    approvalStatus: 'approved',
  }).select('price maxGuests');
  if (!property) throw new AppError('Property not found', 404);

  const { start, end, guestCount } = parseStay(checkIn, checkOut, guests);
  if (guestCount > property.maxGuests) throw new AppError('Guest count exceeds this property’s capacity', 400);

  res.json({ success: true, data: getQuote(property.price, start, end, guestCount) });
});

exports.createBooking = asyncHandler(async (req, res) => {
  const { propertyId, checkIn, checkOut, guests, guestPhone } = req.body;
  const property = await Property.findOne({
    _id: propertyId,
    isActive: true,
  });
  if (!property) throw new AppError('Property not found', 404);
  if (property.host.equals(req.user._id)) {
    throw new AppError('You cannot book your own property', 400);
  }
  if (property.approvalStatus !== 'approved') throw new AppError('Property not found', 404);

  const { start, end, guestCount } = parseStay(checkIn, checkOut, guests);
  if (guestCount > property.maxGuests) throw new AppError('Guest count exceeds this property’s capacity', 400);

  const blocked = await HostBlockedDate.exists({
    property: property._id,
    start: { $lt: end },
    end: { $gt: start },
  });
  if (blocked) throw new AppError('Those dates are unavailable', 400);

  const conflict = await Booking.exists({
    property: property._id,
    status: { $in: ACTIVE_BOOKING_STATUSES },
    checkIn: { $lt: end },
    checkOut: { $gt: start },
  });
  if (conflict) throw new AppError('Those dates conflict with another booking', 409);

  const quote = getQuote(property.price, start, end, guestCount);
  const booking = await Booking.create({
    property: property._id,
    guest: req.user._id,
    host: property.host,
    guestPhone,
    checkIn: start,
    checkOut: end,
    guestsCount: guestCount,
    priceBreakdown: quote,
    totalPrice: quote.totalPrice,
    bookingReference: makeReference(),
  });
  await booking.populate([
    { path: 'property', select: 'title location images' },
    { path: 'guest', select: 'name email phone' },
    { path: 'host', select: 'name email hostProfile' },
  ]);
  await runSideEffects(booking._id, [
    {
      label: 'Booking-request notification',
      run: () => notify(property.host, booking, 'booking_request', 'New booking request', `${req.user.name} requested ${booking.property.title}.`),
    },
    {
      label: 'Guest booking-request email',
      run: recordEmailDelivery(booking, 'booking_request_guest', booking.guest.email,
        () => emailService.sendBookingRequestGuest(booking.guest, booking)),
    },
    {
      label: 'Host booking-request email',
      run: recordEmailDelivery(booking, 'booking_request_host', booking.host.email,
        () => emailService.sendBookingRequestHost(booking.host, booking)),
    },
  ]);
  res.status(201).json({ success: true, data: booking });
});

exports.getMyBookings = asyncHandler(async (req, res) => {
  await createReviewReminders(req.user._id);
  const bookings = await Booking.find({ guest: req.user._id })
    .populate('property', 'title location images price host')
    .sort({ checkIn: -1 });
  const reviews = await Review.find({
    booking: { $in: bookings.map(booking => booking._id) },
  }).select('booking');
  const reviewedBookings = new Set(reviews.map(review => String(review.booking)));
  res.json({
    success: true,
    data: bookings.map(booking => ({
      ...booking.toObject(),
      reviewed: reviewedBookings.has(String(booking._id)),
    })),
  });
});

exports.getHostBookings = asyncHandler(async (req, res) => {
  const properties = await Property.find({ host: req.user._id }).select('_id');
  const bookings = await Booking.find({
    $or: [
      { host: req.user._id },
      { property: { $in: properties.map(property => property._id) } },
    ],
  })
    .populate('property', 'title location images')
    .populate('guest', 'name email phone')
    .sort({ checkIn: 1 });
  const safeBookings = bookings.map(booking => {
    const data = booking.toObject();
    const contactWasConfirmed = booking.status === 'confirmed' || Boolean(booking.acceptedAt);
    if (!contactWasConfirmed) {
      if (data.guest) {
        delete data.guest.email;
        delete data.guest.phone;
      }
      delete data.guestPhone;
    } else if (data.guest) {
      data.guest.phone = data.guestPhone || '';
    }
    return data;
  });
  res.json({ success: true, data: safeBookings });
});

exports.cancelMyBooking = asyncHandler(async (req, res) => {
  const booking = await Booking.findOne({
    _id: req.params.bookingId,
    $or: [{ guest: req.user._id }, { host: req.user._id }],
  }).populate('property', 'title location images');
  if (!booking) throw new AppError('Booking not found', 404);
  const isGuest = booking.guest.equals(req.user._id);
  const isHost = booking.host.equals(req.user._id);
  if (!isGuest && isHost && !hasCapability(req.user, 'host')) {
    throw new AppError('Active host access is required to cancel this booking', 403);
  }
  if (!ACTIVE_BOOKING_STATUSES.includes(booking.status) || booking.checkIn <= new Date()) {
    throw new AppError('This booking can no longer be cancelled', 400);
  }

  const hoursUntilCheckIn = (booking.checkIn.getTime() - Date.now()) / (60 * 60 * 1000);
  const fullRefundHours = Number(process.env.CANCELLATION_FULL_REFUND_HOURS || 48);
  const partialRefundHours = Number(process.env.CANCELLATION_PARTIAL_REFUND_HOURS || 24);
  const partialRefundPercent = Number(process.env.CANCELLATION_PARTIAL_REFUND_PERCENT || 50);
  let refundAmount = 0;
  let refundStatus = 'not_applicable';
  if (booking.status === 'confirmed') {
    if (hoursUntilCheckIn >= fullRefundHours) {
      refundAmount = booking.totalPrice;
    } else if (hoursUntilCheckIn >= partialRefundHours) {
      refundAmount = Number((booking.totalPrice * partialRefundPercent / 100).toFixed(2));
    }
    refundStatus = refundAmount > 0 ? 'simulated' : 'not_applicable';
  }
  booking.status = 'cancelled';
  booking.cancelledAt = new Date();
  booking.cancelledBy = req.user._id;
  booking.cancellationReason = req.body.reason || '';
  booking.refundAmount = refundAmount;
  booking.refundStatus = refundStatus;
  if (refundAmount > 0) booking.paymentStatus = refundAmount === booking.totalPrice ? 'refunded' : 'partially_refunded';
  await booking.save();
  await booking.populate([
    { path: 'guest', select: 'name email phone' },
    { path: 'host', select: 'name email hostProfile' },
  ]);
  const cancelledByName = req.user.name;
  await runSideEffects(booking._id, [
    {
      label: 'Guest cancellation notification',
      run: () => notify(booking.guest, booking, 'booking_cancelled', 'Reservation cancelled', `${cancelledByName} cancelled ${booking.property.title}.`),
    },
    {
      label: 'Host cancellation notification',
      run: () => notify(booking.host, booking, 'booking_cancelled', 'Reservation cancelled', `${cancelledByName} cancelled ${booking.property.title}.`),
    },
    {
      label: 'Guest cancellation email',
      run: recordEmailDelivery(booking, 'booking_cancelled_guest', booking.guest.email,
        () => emailService.sendBookingCancelled(booking.guest, booking, cancelledByName, booking.cancellationReason)),
    },
    {
      label: 'Host cancellation email',
      run: recordEmailDelivery(booking, 'booking_cancelled_host', booking.host.email,
        () => emailService.sendBookingCancelled(booking.host, booking, cancelledByName, booking.cancellationReason)),
    },
  ]);
  res.json({ success: true, data: booking });
});

exports.updateBookingStatus = asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.bookingId);
  if (!booking) throw new AppError('Booking not found', 404);

  const property = await Property.findOne({ _id: booking.property, host: req.user._id }).select('_id');
  if (!property || (booking.host && !booking.host.equals(req.user._id))) {
    throw new AppError('Booking not found', 404);
  }
  if (req.body.status === 'completed') {
    if (booking.status !== 'confirmed' || booking.checkOut > new Date()) {
      throw new AppError('Only confirmed stays that have ended can be completed', 400);
    }
  } else if (booking.status !== 'pending') {
    throw new AppError('Only pending bookings can be updated', 400);
  }

  if (req.body.status === 'confirmed') {
    const conflict = await Booking.exists({
      _id: { $ne: booking._id },
      property: booking.property,
      status: 'confirmed',
      checkIn: { $lt: booking.checkOut },
      checkOut: { $gt: booking.checkIn },
    });
    if (conflict) throw new AppError('Those dates conflict with another booking', 409);
    const confirmed = await Booking.findOneAndUpdate(
      { _id: booking._id, status: 'pending' },
      { $set: { status: 'confirmed', acceptedAt: new Date(), paymentStatus: 'pending' } },
      { new: true },
    ).populate([
      { path: 'property', select: 'title location images' },
      { path: 'guest', select: 'name email phone' },
      { path: 'host', select: 'name email hostProfile' },
    ]);
    if (!confirmed) throw new AppError('This booking has already been handled', 409);
    await runSideEffects(confirmed._id, [
      {
        label: 'Booking-confirmed notification',
        run: () => notify(confirmed.guest, confirmed, 'booking_confirmed', 'Reservation confirmed', `Your stay at ${confirmed.property.title} is confirmed.`),
      },
      {
        label: 'Guest confirmation email',
        run: recordEmailDelivery(confirmed, 'booking_confirmed_guest', confirmed.guest.email,
          () => emailService.sendBookingConfirmedGuest(confirmed.guest, confirmed, confirmed.host)),
      },
      {
        label: 'Host confirmation email',
        run: recordEmailDelivery(confirmed, 'booking_confirmed_host', confirmed.host.email,
          () => emailService.sendBookingConfirmedHost(confirmed.host, confirmed)),
      },
    ]);
    return res.json({ success: true, data: confirmed });
  }

  if (req.body.status === 'rejected') {
    const rejected = await Booking.findOneAndUpdate(
      { _id: booking._id, status: 'pending' },
      { $set: { status: 'rejected', rejectedAt: new Date(), rejectionReason: req.body.reason || '' } },
      { new: true },
    ).populate([
      { path: 'property', select: 'title location images' },
      { path: 'guest', select: 'name email phone' },
      { path: 'host', select: 'name email hostProfile' },
    ]);
    if (!rejected) throw new AppError('This booking has already been handled', 409);
    await runSideEffects(rejected._id, [
      {
        label: 'Booking-rejected notification',
        run: () => notify(rejected.guest, rejected, 'booking_rejected', 'Booking request rejected', `Your request for ${rejected.property.title} was rejected.`),
      },
      {
        label: 'Guest rejection email',
        run: recordEmailDelivery(rejected, 'booking_rejected_guest', rejected.guest.email,
          () => emailService.sendBookingRejectedGuest(rejected.guest, rejected, rejected.rejectionReason)),
      },
    ]);
    return res.json({ success: true, data: rejected });
  }

  booking.status = 'completed';
  await booking.save();
  res.json({ success: true, data: booking });
});

exports.getBookingDetails = asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.bookingId).populate([
    { path: 'property', select: 'title location images price amenities description' },
    { path: 'guest', select: 'name email phone' },
    { path: 'host', select: 'name email phone hostProfile' },
  ]);
  if (!booking) throw new AppError('Booking not found', 404);
  const isParty = booking.guest._id.equals(req.user._id) || booking.host._id.equals(req.user._id);
  if (!isParty && !req.user.isAdmin) throw new AppError('Booking not found', 404);

  const response = booking.toObject();
  const contactWasConfirmed = booking.status === 'confirmed' || Boolean(booking.acceptedAt);
  if (!contactWasConfirmed) {
    if (!booking.guest._id.equals(req.user._id)) {
      delete response.guestPhone;
      delete response.guest.phone;
      delete response.guest.email;
    }
    delete response.host.phone;
    delete response.host.email;
    if (response.host.hostProfile) delete response.host.hostProfile.phone;
  } else if (response.guest) {
    response.guest.phone = response.guestPhone || '';
  }
  res.json({ success: true, data: response });
});
