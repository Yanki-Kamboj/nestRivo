const http = require('http');
const mongoose = require('mongoose');
require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/db');

const PORT = process.env.PORT || 5000;
if (process.env.NODE_ENV === 'production' && Buffer.byteLength(process.env.JWT_SECRET || '', 'utf8') < 32) {
  throw new Error('JWT_SECRET must be at least 32 bytes in production.');
}

const server = http.createServer(app);

const start = async () => {
  await connectDB();
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

let shuttingDown = false;
const shutdown = signal => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; closing server.`);

  if (!server.listening) {
    mongoose.disconnect().catch(error => {
      console.error('MongoDB disconnect failed:', error.message);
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
      await mongoose.disconnect();
    } catch (disconnectError) {
      console.error('MongoDB disconnect failed:', disconnectError.message);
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
