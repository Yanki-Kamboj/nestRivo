const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('mongo-sanitize');
const morgan = require('morgan');
const path = require('path');

const healthRouter = require('./routes/health');
const authRouter = require('./routes/auth');
const hostRouter = require('./routes/host');
const { errorHandler } = require('./middleware/errorHandler');





const propertyRouter = require('./routes/property');
const bookingRouter = require('./routes/booking');
const wishlistRouter = require('./routes/wishlist');
const reviewRouter = require('./routes/review');
const dashboardRouter = require('./routes/dashboard');
const notificationRouter = require('./routes/notification');
const verifyRequestOrigin = require('./middleware/verifyRequestOrigin');


const app = express();

const getClientOrigin = () => {
  const configuredUrl = process.env.CLIENT_URL;
  if (!configuredUrl) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('CLIENT_URL must be configured in production.');
    }
    return 'http://localhost:5173';
  }

  let url;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error('CLIENT_URL must be a valid HTTP(S) URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('CLIENT_URL must be a valid HTTP(S) URL.');
  }
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('CLIENT_URL must use HTTPS in production.');
  }
  return url.origin;
};

const clientOrigin = getClientOrigin();

if (process.env.TRUST_PROXY_HOPS !== undefined) {
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS);
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
  }
  app.set('trust proxy', trustProxyHops);
}

// Security headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// CORS configuration
app.use(cors({
  origin: clientOrigin,
  credentials: true,
}));

// Body parsing
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Cookie parser
app.use(cookieParser());
app.use(verifyRequestOrigin(clientOrigin));

app.use('/api/uploads', express.static(path.resolve(__dirname, '../uploads'), { index: false }));

// Rate limiting (skip health checks; keep strict per-route limits in auth router)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX || 1200),
  standardHeaders: true,
  legacyHeaders: false,
  skip: req => req.path === '/api/health',
});
app.use(limiter);

// Data sanitization against NoSQL injection
app.use((req, res, next) => {
  req.body = mongoSanitize(req.body);
  next();
});

// Logging
app.use(morgan('dev'));

// Routes
app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/host', hostRouter);
app.use('/api/properties', propertyRouter);
app.use('/api/bookings', bookingRouter);
app.use('/api/wishlist', wishlistRouter);
app.use('/api/reviews', reviewRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/notifications', notificationRouter);

// Centralized error handling
app.use(errorHandler);

module.exports = app;
