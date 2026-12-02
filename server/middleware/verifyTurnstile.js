const asyncHandler = require('../utils/asyncHandler');
const { AppError } = require('../utils/AppError');

const isTurnstileTestSecret = secret => /^[123]x0+AA$/i.test(String(secret || '').trim());

module.exports = asyncHandler(async (req, res, next) => {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret || (process.env.NODE_ENV === 'production' && isTurnstileTestSecret(secret))) {
    return next(new AppError('CAPTCHA verification is not configured', 503));
  }

  let response;
  try {
    response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret,
        response: req.body.captchaToken,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return next(new AppError('CAPTCHA verification service is unavailable', 503));
  }

  if (!response.ok) {
    return next(new AppError('CAPTCHA verification service is unavailable', 503));
  }

  let result;
  try {
    result = await response.json();
  } catch {
    return next(new AppError('CAPTCHA verification returned an invalid response', 502));
  }

  if (!result.success) {
    return next(new AppError('CAPTCHA verification failed. Please try again.', 403));
  }

  return next();
});
