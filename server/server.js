const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const app = require('./app');
const connectDB = require('./config/db');
const { validateImageStorageConfig } = require('./services/imageStorage');
const emailOutbox = require('./services/emailOutbox');
const emailService = require('./services/emailService');

const PORT = process.env.PORT || 5000;
if (process.env.NODE_ENV === 'production' && Buffer.byteLength(process.env.JWT_SECRET || '', 'utf8') < 32) {
  throw new Error('JWT_SECRET must be at least 32 bytes in production.');
}
if (process.env.NODE_ENV === 'production' && Buffer.byteLength(process.env.EMAIL_OUTBOX_ENCRYPTION_KEY || '', 'utf8') < 32) {
  throw new Error('EMAIL_OUTBOX_ENCRYPTION_KEY must be at least 32 bytes in production.');
}
if (
  process.env.NODE_ENV === 'production'
  && (!process.env.TURNSTILE_SECRET_KEY?.trim() || /^[123]x0+AA$/i.test(process.env.TURNSTILE_SECRET_KEY.trim()))
) {
  throw new Error('Production TURNSTILE_SECRET_KEY must be configured (do not use Cloudflare test keys).');
}
validateImageStorageConfig();

const server = http.createServer(app);

const start = async () => {
  await connectDB();
  const emailStatus = await emailService.verifyEmailConnection();
  if (emailStatus.ok) {
    if (emailStatus.provider === 'resend') {
      console.info('Email delivery ready (Resend HTTPS API)');
    } else {
      console.info(`SMTP connected (${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587})`);
    }
  } else {
    console.warn(`Email delivery not active (${emailStatus.provider}): ${emailStatus.error}`);
  }
  emailOutbox.startEmailOutboxWorker();
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

let shuttingDown = false;
const shutdown = signal => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; closing server.`);
  const stopWorker = () => emailOutbox.stopEmailOutboxWorker();

  if (!server.listening) {
    stopWorker()
      .then(() => mongoose.disconnect())
      .catch(error => {
        console.error('Service shutdown failed:', error.message);
        process.exitCode = 1;
      });
    return;
  }

  server.close(async error => {
    if (error) {
      console.error('HTTP server shutdown failed:', error.message);
      process.exitCode = 1;
    }
    try {
      await stopWorker();
      await mongoose.disconnect();
    } catch (shutdownError) {
      console.error('Service shutdown failed:', shutdownError.message);
      process.exitCode = 1;
    }
  });
};

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

start().catch(error => {
  console.error('Server startup failed:', error.message);
  process.exitCode = 1;
});
