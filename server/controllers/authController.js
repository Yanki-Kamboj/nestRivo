const bcrypt = require('bcrypt');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { AppError } = require('../utils/AppError');
const emailOutbox = require('../services/emailOutbox');

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
const createToken = () => crypto.randomBytes(32).toString('hex');
const ACCESS_TOKEN_MAX_AGE = 15 * 60 * 1000;
const REFRESH_TOKEN_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const cookieSecurityOptions = () => ({
  httpOnly: true,
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  secure: process.env.NODE_ENV === 'production',
});

const isEmailVerified = user => user?.isEmailVerified === true || user?.emailVerified === true;

const deliverAuthEmail = async job => {
  try {
    const result = await emailOutbox.deliverOutboxItem(job._id);
    if (result?.status === 'queued' || result?.status === 'failed') {
      console.error('Authentication email delivery failed; retry is scheduled.');
    }
    return result;
  } catch (error) {
    console.error('Authentication email delivery attempt failed; the queued job remains available for retry:', error?.code || 'UNKNOWN');
    return { status: 'queued' };
  }
};

const queueAuthEmail = async email => {
  let job;
  try {
    job = await emailOutbox.enqueueAuthEmail(email);
  } catch (error) {
    console.error('Authentication email could not be queued:', error?.message || error);
    return { queued: false, status: 'not_queued' };
  }
  const result = await deliverAuthEmail(job);
  return { queued: true, status: result?.status || 'queued' };
};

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
    isEmailVerified: isEmailVerified(user),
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
    return next(new AppError('User already exists', 409));
  }

  const verificationToken = createToken();
  const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const user = await User.create({
    name,
    email,
    password,
    role: 'guest',
    roles: ['guest'],
    isAdmin: false,
    isEmailVerified: false,
    emailVerificationToken: hashToken(verificationToken),
    emailVerificationTokenExpires: verificationExpiresAt,
  });
  const verificationEmail = await queueAuthEmail({
    type: 'email_verification',
    recipient: user._id,
    email: user.email,
    token: verificationToken,
    expiresAt: verificationExpiresAt,
  });

  res.status(201).json({
    success: true,
    message: !verificationEmail.queued
      ? 'Account created. Request another verification email before logging in.'
      : verificationEmail.status === 'sent'
        ? 'Account created. Verify your email before logging in.'
        : verificationEmail.status === 'queued'
          ? 'Account created. Verification email is queued for delivery.'
          : 'Account created. Email delivery is unavailable; configure email before requesting a new link.',
    verificationEmailQueued: verificationEmail.queued,
    verificationEmailStatus: verificationEmail.status,
    data: serializeUser(user),
  });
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
  if (!isEmailVerified(user)) {
    return next(new AppError('Verify your email address before signing in.', 403));
  }

  const tokenVersion = Number(user.tokenVersion || 0);
  const accessToken = signToken(user._id, '15m', tokenVersion);
  const refreshToken = signToken(user._id, '7d', tokenVersion);

  res
    .cookie('accessToken', accessToken, { ...cookieSecurityOptions(), maxAge: ACCESS_TOKEN_MAX_AGE })
    .cookie('refreshToken', refreshToken, { ...cookieSecurityOptions(), maxAge: REFRESH_TOKEN_MAX_AGE })
    .json({ success: true, data: { accessToken, user: serializeUser(user) } });
});

// Logout
exports.logout = asyncHandler(async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const bearerToken = /^Bearer\s+/i.test(authHeader)
    ? authHeader.replace(/^Bearer\s+/i, '').trim()
    : undefined;
  const token = req.cookies?.refreshToken || req.cookies?.accessToken || bearerToken;
  if (token) {
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
    } catch (error) {
      if (!(error instanceof jwt.JsonWebTokenError) || error.message === 'secretOrPublicKey must have a value') {
        throw error;
      }
    }

    if (decoded?.id) {
      await User.updateOne(
        { _id: decoded.id, tokenVersion: Number(decoded.tokenVersion || 0) },
        { $inc: { tokenVersion: 1 } },
      );
    }
  }

  res
    .clearCookie('accessToken', cookieSecurityOptions())
    .clearCookie('refreshToken', cookieSecurityOptions())
    .json({ success: true, message: 'Logged out' });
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
  if (
    !user
    || user.isSuspended
    || !isEmailVerified(user)
    || Number(decoded.tokenVersion || 0) !== Number(user.tokenVersion || 0)
  ) {
    throw new AppError('Invalid refresh token', 401);
  }
  const newAccess = signToken(user._id, '15m', Number(user.tokenVersion || 0));
  res.cookie('accessToken', newAccess, { ...cookieSecurityOptions(), maxAge: ACCESS_TOKEN_MAX_AGE })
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

    await queueAuthEmail({
      type: 'password_reset',
      recipient: user._id,
      email: user.email,
      token: resetToken,
      expiresAt: user.resetTokenExpires,
    });
  }
  res.json({ success: true, message: 'If that email exists, reset instructions will be sent if email is available.' });
});

// Reset password
exports.resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;
  if (!/^[\da-f]{64}$/i.test(token)) {
    throw new AppError('Invalid or expired reset token', 400);
  }
  const tokenHash = hashToken(token);
  const now = new Date();
  const user = await User.findOne({
    resetToken: tokenHash,
    resetTokenExpires: { $gt: now },
  }).select('_id');
  if (!user) throw new AppError('Invalid or expired reset token', 400);

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const updated = await User.findOneAndUpdate({
    _id: user._id,
    resetToken: tokenHash,
    resetTokenExpires: { $gt: new Date() },
  }, {
    $set: { password: passwordHash },
    $inc: { tokenVersion: 1 },
    $unset: { resetToken: 1, resetTokenExpires: 1 },
  });
  if (!updated) throw new AppError('Invalid or expired reset token', 400);
  await queueAuthEmail({
    type: 'password_reset_confirmation',
    recipient: updated._id,
    email: updated.email,
  });
  res.json({ success: true, message: 'Password reset' });
});

exports.verifyEmail = asyncHandler(async (req, res) => {
  const token = req.body?.token || req.query?.token;
  if (!/^[\da-f]{64}$/i.test(token)) {
    throw new AppError('Invalid or expired verification link', 400);
  }
  const user = await User.findOneAndUpdate({
    emailVerificationToken: hashToken(token),
    emailVerificationTokenExpires: { $gt: new Date() },
    isEmailVerified: { $ne: true },
    emailVerified: { $ne: true },
  }, {
    $set: { isEmailVerified: true, emailVerified: true },
    $unset: { emailVerificationToken: 1, emailVerificationTokenExpires: 1 },
  });
  if (!user) throw new AppError('Invalid or expired verification link', 400);

  res.json({ success: true, message: 'Email verified' });
});

exports.resendVerification = asyncHandler(async (req, res) => {
  const user = await findUserByEmail(req.body.email);
  if (user && !isEmailVerified(user)) {
    const token = createToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const updatedUser = await User.findOneAndUpdate({
      _id: user._id,
      isEmailVerified: { $ne: true },
      emailVerified: { $ne: true },
    }, {
      $set: {
        emailVerificationToken: hashToken(token),
        emailVerificationTokenExpires: expiresAt,
      },
    }, { new: true });

    if (updatedUser) {
      await queueAuthEmail({
        type: 'email_verification',
        recipient: updatedUser._id,
        email: updatedUser.email,
        token,
        expiresAt,
      });
    }
  }
  res.json({
    success: true,
    message: 'If that account needs verification, a link will be sent when email is available.',
  });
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
  let emailVerification;
  if (emailChanged) {
    const token = createToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    user.isEmailVerified = false;
    user.emailVerified = false;
    user.tokenVersion = Number(user.tokenVersion || 0) + 1;
    user.emailVerificationToken = hashToken(token);
    user.emailVerificationTokenExpires = expiresAt;
    emailVerification = { token, expiresAt };
  }

  await user.save();
  let verificationEmailQueued;
  if (emailVerification) {
    verificationEmailQueued = await queueAuthEmail({
      type: 'email_verification',
      recipient: user._id,
      email: user.email,
      token: emailVerification.token,
      expiresAt: emailVerification.expiresAt,
    });
  }
  res.json({
    success: true,
    ...(emailVerification ? {
      verificationEmailQueued: verificationEmailQueued.queued,
      verificationEmailStatus: verificationEmailQueued.status,
    } : {}),
    data: serializeUser(user),
  });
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
