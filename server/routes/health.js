const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();

router.get('/', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  const smtpConfigured = Boolean(
    process.env.SMTP_HOST?.trim()
    && process.env.SMTP_USER?.trim()
    && process.env.SMTP_PASS?.trim()
  );
  res.status(connected ? 200 : 503).json({
    success: connected,
    message: connected ? 'OK' : 'Database unavailable',
    services: {
      database: connected ? 'connected' : 'unavailable',
      email: smtpConfigured ? 'configured' : 'not_configured',
    },
  });
});

module.exports = router;
