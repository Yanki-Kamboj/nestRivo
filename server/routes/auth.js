const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { register, login, logout, getMe, refreshToken, forgotPassword, resetPassword, verifyEmail, updateProfile, changePassword } = require('../controllers/authController');
const {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  updateProfileSchema,
  verifyEmailSchema,
} = require('../validators/authValidator');
const validate = require('../middleware/validate');
const protect = require('../middleware/protect');
const loginLimiter = require('../middleware/rateLimiter');
const verifyTurnstile = require('../middleware/verifyTurnstile');

const router = express.Router();

router.post('/register', validate(registerSchema), asyncHandler(register));
router.post('/login', loginLimiter, validate(loginSchema), verifyTurnstile, asyncHandler(login));
router.post('/logout', asyncHandler(logout));
router.get('/me', protect, asyncHandler(getMe));
router.post('/refresh', asyncHandler(refreshToken));
router.post('/forgot-password', validate(forgotPasswordSchema), asyncHandler(forgotPassword));
router.post('/reset-password', validate(resetPasswordSchema), asyncHandler(resetPassword));
router.post('/verify-email', validate(verifyEmailSchema), asyncHandler(verifyEmail));
router.put('/profile', protect, validate(updateProfileSchema), asyncHandler(updateProfile));
router.put('/change-password', protect, validate(changePasswordSchema), asyncHandler(changePassword));

module.exports = router;
