const express = require('express');
const mongoose = require('mongoose');
const emailService = require('../services/emailService');
const router = express.Router();

router.get('/', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  const emailStatus = emailService.getEmailConfigurationStatus();
  res.status(connected ? 200 : 503).json({
    success: connected,
    message: connected ? 'OK' : 'Database unavailable',
    services: {
      database: connected ? 'connected' : 'unavailable',
      email: emailStatus.configured ? 'configured' : 'not_configured',
    },
  });
});

module.exports = router;
