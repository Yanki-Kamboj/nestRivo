const express = require('express');
const protect = require('../middleware/protect');
const {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} = require('../controllers/notificationController');

const router = express.Router();
router.get('/', protect, listNotifications);
router.patch('/:notificationId/read', protect, markNotificationRead);
router.patch('/read-all', protect, markAllNotificationsRead);

module.exports = router;
