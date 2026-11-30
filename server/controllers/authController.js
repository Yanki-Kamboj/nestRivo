const bcrypt = require('bcrypt');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { AppError } = require('../utils/AppError');
const emailService = require('../services/emailService');

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
const createToken = () => crypto.randomBytes(32).toString('hex');

const findUserByEmail = (email, excludeId) => {
  const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filter = { email: new RegExp(`^${escapedEmail}$`, 'i') };
  if (excludeId) filter._id = { $ne: excludeId };
  return User.findOne(filter);
};

// Helper to create tokens
const signToken = (id, expiresIn, tokenVersion = 0) => {
  return jwt.sign({ id, tokenVersion }, process.env.JWT_SECRET, { expiresIn });
};

const serializeUser = user => {
  const roles = new Set(user.roles || []);
  roles.add('guest');
  if (user.role === 'host') roles.add('host');
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    roles: [...roles],
    isAdmin: Boolean(user.isAdmin || user.role === 'admin'),
    role: user.role,
    hostProfile: user.hostProfile,
  };
};

// Register
exports.register = asyncHandler(async (req, res, next) => {
  const { name, email, password } = req.body;

  const existing = await findUserByEmail(email);
  if (existing) {
    return next(new AppError('User already exists', 400));
  }

  const verificationToken = createToken();
  const user = await User.create({
    name,
    email,
    password,
    role: 'guest',
    roles: ['guest'],
    isAdmin: false,
    emailVerificationToken: hashToken(verificationToken),
    emailVerificationTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  const emailResult = await emailService.sendVerificationEmail(user.email, verificationToken);
  if (emailResult.status !== 'sent') {
    console.error('Verification email delivery failed:', emailResult.error);
  }

  res.status(201).json({ success: true, data: serializeUser(user) });
});

// Login
exports.login = asyncHandler(async (req, res, next) => {
  const { email, password } = req.body;
  const user = await findUserByEmail(email).select('+password');
  if (!user) {
    return next(new AppError('Invalid credentials', 401));
  }

  const match = await bcrypt.compare(password, user.password);
  if (!match) {
    return next(new AppError('Invalid credentials', 401));
  }

  const tokenVersion = Number(user.tokenVersion || 0);
  const accessToken = signToken(user._id, '15m', tokenVersion);
  const refreshToken = signToken(user._id, '7d', tokenVersion);

  res
    .cookie('accessToken', accessToken, { httpOnly: true, sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', secure: process.env.NODE_ENV === 'production' })
    .cookie('refreshToken', refreshToken, { httpOnly: true, sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', secure: process.env.NODE_ENV === 'production' })
    .json({ success: true, data: { accessToken, user: serializeUser(user) } });
});

// Logout
exports.logout = asyncHandler(async (req, res) => {
  res.clearCookie('accessToken').clearCookie('refreshToken').json({ success: true, message: 'Logged out' });
});

// Get current user
exports.getMe = asyncHandler(async (req, res) => {
  res.json({ success: true, data: serializeUser(req.user) });
});

// Refresh token
exports.refreshToken = asyncHandler(async (req, res) => {
  const token = req.cookies?.refreshToken || req.headers.authorization?.replace('Bearer ', '');
  if (!token) {
    throw new AppError('No refresh token provided', 401);
  }
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  const user = await User.findById(decoded.id);
  if (!user || user.isSuspended || Number(decoded.tokenVersion || 0) !== Number(user.tokenVersion || 0)) {
    throw new AppError('Invalid refresh token', 401);
  }
  const newAccess = signToken(user._id, '15m', Number(user.tokenVersion || 0));
  res.cookie('accessToken', newAccess, { httpOnly: true, sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', secure: process.env.NODE_ENV === 'production' })
    .json({ success: true, accessToken: newAccess });
});

// Forgot password (send reset email)
exports.forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await findUserByEmail(email);
  if (user) {
    const resetToken = createToken();
    user.resetToken = hashToken(resetToken);
    user.resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();

    const emailResult = await emailService.sendResetPasswordEmail(email, resetToken);
    if (emailResult.status !== 'sent') {
      user.resetToken = undefined;
      user.resetTokenExpires = undefined;
      await user.save();
      console.error('Password reset email delivery failed:', emailResult.error);
    }
  }
  res.json({ success: true, message: 'If that email exists, a reset link was sent' });
});

// Reset password
exports.resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;
  if (!/^[\da-f]{64}$/i.test(token)) {
    throw new AppError('Invalid or expired reset token', 400);
  }
  const user = await User.findOne({
    resetToken: hashToken(token),
    resetTokenExpires: { $gt: new Date() },
  });
  if (!user) throw new AppError('Invalid or expired reset token', 400);

  user.password = newPassword;
  user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  user.resetToken = undefined;
  user.resetTokenExpires = undefined;
  await user.save();
  res.json({ success: true, message: 'Password reset' });
});

exports.verifyEmail = asyncHandler(async (req, res) => {
  const { token } = req.body;
  if (!/^[\da-f]{64}$/i.test(token)) {
    throw new AppError('Invalid or expired verification link', 400);
  }
  const user = await User.findOne({
    emailVerificationToken: hashToken(token),
    emailVerificationTokenExpires: { $gt: new Date() },
  });
  if (!user) throw new AppError('Invalid or expired verification link', 400);

  user.emailVerified = true;
  user.emailVerificationToken = undefined;
  user.emailVerificationTokenExpires = undefined;
  await user.save();
  res.json({ success: true, message: 'Email verified' });
});

// Update profile
exports.updateProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user) throw new AppError('Account is unavailable', 401);

  const emailChanged = req.body.email && req.body.email !== user.email.toLowerCase();
  if (emailChanged) {
    const existing = await findUserByEmail(req.body.email, user._id);
    if (existing) throw new AppError('An account already uses that email address', 409);
  }

  Object.assign(user, req.body);
  if (emailChanged) {
    const verificationToken = createToken();
    user.emailVerified = false;
    user.emailVerificationToken = hashToken(verificationToken);
    user.emailVerificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const emailResult = await emailService.sendVerificationEmail(user.email, verificationToken);
    if (emailResult.status !== 'sent') {
      user.emailVerificationToken = undefined;
      user.emailVerificationTokenExpires = undefined;
      console.error('Verification email delivery failed:', emailResult.error);
    }
  }

  await user.save();
  res.json({ success: true, data: serializeUser(user) });
});

// Change password (authenticated)
exports.changePassword = asyncHandler(async (req, res, next) => {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(req.user.id).select('+password');
  const match = await bcrypt.compare(currentPassword, user.password);
  if (!match) {
    return next(new AppError('Current password incorrect', 401));
  }
  user.password = newPassword;
  user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  user.resetToken = undefined;
  user.resetTokenExpires = undefined;
  await user.save();
  res.json({ success: true, message: 'Password changed' });
});
