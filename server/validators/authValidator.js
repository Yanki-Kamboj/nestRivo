const { z } = require('zod');

const passwordSchema = z.string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be no more than 72 characters')
  .regex(/\p{Ll}/u, 'Password must contain a lowercase letter')
  .regex(/\p{Lu}/u, 'Password must contain an uppercase letter')
  .regex(/\d/, 'Password must contain a number')
  .regex(/[\p{P}\p{S}]/u, 'Password must contain a special character')
  .refine(password => Buffer.byteLength(password, 'utf8') <= 72, 'Password must be no more than 72 bytes');
const emailSchema = z.string().trim().email('Enter a valid email address').max(254).transform(email => email.toLowerCase());

// Register schema
const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: emailSchema,
  password: passwordSchema,
}).strict();

// Login schema
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(1024),
  captchaToken: z.string().min(1).max(2048),
}).strict();

// Forgot password schema
const forgotPasswordSchema = z.object({
  email: emailSchema,
}).strict();

const resendVerificationSchema = z.object({
  email: emailSchema,
}).strict();

// Reset password schema
const resetPasswordSchema = z.object({
  token: z.string().regex(/^[\da-f]{64}$/i, 'Invalid or expired reset token'),
  newPassword: passwordSchema,
}).strict();

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: passwordSchema,
}).strict();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  email: emailSchema.optional(),
  phone: z.string().trim().max(30).regex(/^[+\d().\-\s]*$/).optional(),
}).strict().refine(data => Object.keys(data).length > 0, 'Provide at least one profile field to update');

// Verify email schema
const verifyEmailSchema = z.object({
  token: z.string().regex(/^[\da-f]{64}$/i, 'Invalid or expired verification link'),
}).strict();

const verifyEmailQuerySchema = z.object({
  token: z.string().regex(/^[\da-f]{64}$/i, 'Invalid or expired verification link'),
}).passthrough();

module.exports = {
  passwordSchema,
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  changePasswordSchema,
  updateProfileSchema,
  verifyEmailSchema,
  verifyEmailQuerySchema,
};
