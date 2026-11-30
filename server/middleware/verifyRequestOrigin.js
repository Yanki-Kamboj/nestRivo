const { AppError } = require('../utils/AppError');

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const getRequestOrigin = req => {
  const origin = req.get('origin');
  if (origin) {
    try {
      return new URL(origin).origin;
    } catch {
      return null;
    }
  }

  const referer = req.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      return null;
    }
  }

  return null;
};

module.exports = allowedOrigin => (req, res, next) => {
  if (safeMethods.has(req.method)) return next();

  const requestOrigin = getRequestOrigin(req);
  if (requestOrigin && requestOrigin !== allowedOrigin) {
    return next(new AppError('Request origin is not allowed', 403));
  }

  if (!requestOrigin && (req.cookies?.accessToken || req.cookies?.refreshToken)) {
    return next(new AppError('Request origin is required for cookie-authenticated requests', 403));
  }

  next();
};
