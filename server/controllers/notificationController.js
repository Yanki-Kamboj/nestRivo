const Notification = require('../models/Notification');
const asyncHandler = require('../utils/asyncHandler');
const { AppError } = require('../utils/AppError');
const createReviewReminders = require('../services/reviewReminderService');

exports.listNotifications = asyncHandler(async (req, res) => {
  await createReviewReminders(req.user._id);
  const notifications = await Notification.find({ recipient: req.user._id })
    .sort({ createdAt: -1 })
    .limit(50);
  const unreadCount = await Notification.countDocuments({ recipient: req.user._id, isRead: false });
  res.json({ success: true, data: { notifications, unreadCount } });
});

exports.markNotificationRead = asyncHandler(async (req, res) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.notificationId, recipient: req.user._id },
    { isRead: true },
    { new: true },
  );
  if (!notification) throw new AppError('Notification not found', 404);
  res.json({ success: true, data: notification });
});

exports.markAllNotificationsRead = asyncHandler(async (req, res) => {
  await Notification.updateMany({ recipient: req.user._id, isRead: false }, { isRead: true });
  res.json({ success: true, message: 'Notifications marked as read' });
});
