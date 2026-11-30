const Booking = require('../models/Booking');
const Notification = require('../models/Notification');
const Review = require('../models/Review');

module.exports = async function createReviewReminders(guestId) {
  const eligibleBookings = await Booking.find({
    guest: guestId,
    status: { $in: ['confirmed', 'completed'] },
    checkOut: { $lte: new Date() },
    reviewReminderSentAt: { $exists: false },
  }).select('_id');
  if (!eligibleBookings.length) return;

  const reviews = await Review.find({
    booking: { $in: eligibleBookings.map(booking => booking._id) },
  }).select('booking');
  const reviewedIds = new Set(reviews.map(review => String(review.booking)));

  for (const booking of eligibleBookings) {
    if (!reviewedIds.has(String(booking._id))) {
      await Notification.findOneAndUpdate(
        { recipient: guestId, booking: booking._id, type: 'review_reminder' },
        {
          $setOnInsert: {
            title: 'How was your stay?',
            message: 'Your stay has ended. Share a review to help other guests.',
            isRead: false,
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
    }
    await Booking.updateOne(
      { _id: booking._id, reviewReminderSentAt: { $exists: false } },
      { $set: { reviewReminderSentAt: new Date() } },
    );
  }
};
