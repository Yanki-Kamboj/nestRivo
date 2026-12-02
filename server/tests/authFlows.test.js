process.env.JWT_SECRET = 'auth-flow-test-secret';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.TURNSTILE_SECRET_KEY = 'turnstile-test-secret';

const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/User');
const EmailOutbox = require('../models/EmailOutbox');
const emailService = require('../services/emailService');
const emailOutbox = require('../services/emailOutbox');
const loginLimiter = require('../middleware/rateLimiter');

let mongo;
let originalFetch;

beforeAll(async () => {
  originalFetch = global.fetch;
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'auth-flows-test' });
  jest.spyOn(emailService, 'sendVerificationEmail').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendResetPasswordEmail').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendPasswordResetConfirmationEmail').mockResolvedValue({ status: 'sent' });
});

beforeEach(async () => {
  await User.deleteMany({});
  await EmailOutbox.deleteMany({});
  loginLimiter.resetKey('::ffff:127.0.0.1');
  loginLimiter.resetKey('127.0.0.1');
  loginLimiter.resendVerificationLimiter.resetKey('::ffff:127.0.0.1');
  loginLimiter.resendVerificationLimiter.resetKey('127.0.0.1');
  emailService.sendVerificationEmail.mockClear();
  emailService.sendResetPasswordEmail.mockClear();
  emailService.sendPasswordResetConfirmationEmail.mockClear();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ success: true }),
  });
});

afterAll(async () => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
  await mongoose.disconnect();
  await mongo.stop();
});

const registerAccount = async (email = 'guest@auth.test', verify = true) => {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Guest Test', email, password: 'StayReady9!' })
    .expect(201);
  if (verify) {
    const verificationToken = emailService.sendVerificationEmail.mock.calls.at(-1)[1];
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: verificationToken })
      .expect(200);
  }
  return response;
};

const cookieHeader = response => response.headers['set-cookie']
  .map(cookie => cookie.split(';')[0])
  .join('; ');

describe('authentication API flows', () => {
  test('reconciles a conflicting legacy email outbox index and delivers mixed-case user auth emails', async () => {
    await EmailOutbox.init();
    await EmailOutbox.collection.dropIndex('booking_1_type_1_recipient_1').catch(() => {});
    await EmailOutbox.collection.createIndex(
      { booking: 1, type: 1, recipient: 1 },
      { name: 'booking_1_type_1_recipient_1', unique: true },
    );

    await registerAccount('mixed@auth.test', false);
    await User.updateOne({ email: 'mixed@auth.test' }, { $set: { email: 'Mixed@Auth.Test' } });

    await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'mixed@auth.test' })
      .expect(200);

    const verificationToken = emailService.sendVerificationEmail.mock.calls.at(-1)[1];
    expect(emailService.sendVerificationEmail.mock.calls.at(-1)[0]).toBe('mixed@auth.test');
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: verificationToken })
      .expect(200);

    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'mixed@auth.test' })
      .expect(200);

    expect(emailService.sendResetPasswordEmail).toHaveBeenCalledTimes(1);
    const resetToken = emailService.sendResetPasswordEmail.mock.calls[0][1];
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword: 'MixedCase9!' })
      .expect(200);
  });

  test('reports account creation when verification email cannot be queued', async () => {
    jest.spyOn(emailOutbox, 'enqueueAuthEmail').mockRejectedValueOnce(new Error('Outbox unavailable'));

    const response = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Guest Test', email: 'partial@auth.test', password: 'StayReady9!' })
      .expect(201);

    expect(response.body.verificationEmailQueued).toBe(false);
    expect(response.body.verificationEmailStatus).toBe('not_queued');
    expect(response.body.data.isEmailVerified).toBe(false);
    expect(await User.findOne({ email: 'partial@auth.test' })).not.toBeNull();
  });

  test('maps concurrent duplicate registrations to one success and one conflict', async () => {
    const responses = await Promise.all([
      request(app)
        .post('/api/auth/register')
        .send({ name: 'Guest Test', email: 'race@auth.test', password: 'StayReady9!' }),
      request(app)
        .post('/api/auth/register')
        .send({ name: 'Guest Test', email: 'race@auth.test', password: 'StayReady9!' }),
    ]);

    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect(await User.countDocuments({ email: 'race@auth.test' })).toBe(1);
  });

  test('keeps forgot-password response generic when reset email cannot be queued', async () => {
    await registerAccount('reset@auth.test');
    jest.spyOn(emailOutbox, 'enqueueAuthEmail').mockRejectedValueOnce(new Error('Outbox unavailable'));

    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'reset@auth.test' })
      .expect(200, {
        success: true,
        message: 'If that email exists, reset instructions will be sent if email is available.',
      });

    const user = await User.findOne({ email: 'reset@auth.test' });
    expect(user.resetToken).toMatch(/^[a-f\d]{64}$/i);
  });

  test('registers once, rejects duplicate email, and verifies a one-time email token', async () => {
    const registration = await registerAccount('Guest@auth.test', false);
    expect(registration.body.verificationEmailQueued).toBe(true);
    expect(registration.body.verificationEmailStatus).toBe('sent');
    expect(registration.body.data.isEmailVerified).toBe(false);
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Another Guest', email: 'guest@AUTH.test', password: 'StayReady9!' })
      .expect(409);

    const verificationToken = emailService.sendVerificationEmail.mock.calls[0][1];
    const user = await User.findOne({ email: 'guest@auth.test' });
    expect(user.emailVerificationToken).not.toBe(verificationToken);

    const verificationResponses = await Promise.all([
      request(app).post('/api/auth/verify-email').send({ token: verificationToken }),
      request(app).post('/api/auth/verify-email').send({ token: verificationToken }),
    ]);
    expect(verificationResponses.map(response => response.status).sort()).toEqual([200, 400]);
    expect((await User.findById(user._id)).isEmailVerified).toBe(true);
  });

  test('keeps verification email failures queued with encrypted tokens for retry', async () => {
    emailService.sendVerificationEmail.mockRejectedValueOnce(new Error('SMTP password leaked'));

    await registerAccount('retry@auth.test', false);

    const user = await User.findOne({ email: 'retry@auth.test' });
    const job = await EmailOutbox.findOne({
      recipient: user._id,
      type: 'email_verification',
    }).select('+encryptedToken +tokenDigest');
    expect(job.status).toBe('queued');
    expect(job.lastError).toBe('Email delivery failed.');
    expect(job.encryptedToken).not.toBe(emailService.sendVerificationEmail.mock.calls.at(-1)[1]);
    expect(user.emailVerificationToken).toBe(job.tokenDigest);
  });

  test('blocks unverified login and rotates verification links when resent', async () => {
    await registerAccount('unverified@auth.test', false);
    const firstToken = emailService.sendVerificationEmail.mock.calls[0][1];
    const user = await User.findOne({ email: 'unverified@auth.test' });
    const originalTokenHash = user.emailVerificationToken;

    const blockedLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'unverified@auth.test', password: 'StayReady9!', captchaToken: 'valid-token' })
      .expect(403);
    expect(blockedLogin.headers['set-cookie']).toBeUndefined();
    const accessToken = jwt.sign(
      { id: user._id, tokenVersion: user.tokenVersion },
      process.env.JWT_SECRET,
    );
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);

    await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'unverified@auth.test' })
      .expect(200, {
        success: true,
        message: 'If that account needs verification, a link will be sent when email is available.',
      });

    const secondToken = emailService.sendVerificationEmail.mock.calls.at(-1)[1];
    expect(secondToken).not.toBe(firstToken);
    expect((await User.findById(user._id)).emailVerificationToken).not.toBe(originalTokenHash);
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: firstToken })
      .expect(400);
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: secondToken })
      .expect(200);
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'unverified@auth.test', password: 'StayReady9!', captchaToken: 'valid-token' })
      .expect(200);

    const unknownAccountResponse = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'unknown@auth.test' })
      .expect(200);
    const verifiedAccountResponse = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'unverified@auth.test' })
      .expect(200);
    expect(verifiedAccountResponse.body).toEqual(unknownAccountResponse.body);
  });

  test('logs in, persists cookie authentication across requests, refreshes, and clears cookies on logout', async () => {
    await registerAccount();
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'guest@auth.test', password: 'StayReady9!', captchaToken: 'valid-token' })
      .expect(200);
    const cookies = cookieHeader(login);
    expect(login.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringMatching(/accessToken=.*Max-Age=900;.*HttpOnly/),
      expect.stringMatching(/refreshToken=.*Max-Age=604800;.*HttpOnly/),
    ]));

    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookies)
      .expect(200);

    const refresh = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    expect(refresh.headers['set-cookie'][0]).toMatch(/^accessToken=/);

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    expect(logout.headers['set-cookie'].join(';')).toMatch(/accessToken=;/);
    expect(logout.headers['set-cookie'].join(';')).toMatch(/refreshToken=;/);
    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookies)
      .expect(401);
    await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(401);
  });

  test('revokes Bearer access tokens when logging out without cookies', async () => {
    await registerAccount();
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'guest@auth.test', password: 'StayReady9!', captchaToken: 'valid-token' })
      .expect(200);
    const accessToken = login.body.data.accessToken;

    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Origin', 'http://localhost:5173')
      .expect(200);

    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
  });

  test('rejects incorrect credentials after CAPTCHA verification', async () => {
    await registerAccount();
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'guest@auth.test', password: 'WrongPassword9!', captchaToken: 'valid-token' })
      .expect(401, { success: false, message: 'Invalid credentials' });
  });

  test('resets passwords with single-use reset tokens, not access tokens', async () => {
    await registerAccount();
    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'unknown@auth.test' })
      .expect(200, {
        success: true,
        message: 'If that email exists, reset instructions will be sent if email is available.',
      });
    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'guest@auth.test' })
      .expect(200, {
        success: true,
        message: 'If that email exists, reset instructions will be sent if email is available.',
      });

    const resetToken = emailService.sendResetPasswordEmail.mock.calls[0][1];
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'guest@auth.test', password: 'StayReady9!', captchaToken: 'valid-token' })
      .expect(200);
    const accessToken = login.body.data.accessToken;

    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: accessToken, newPassword: 'NewPassword8!' })
      .expect(400);
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword: 'NewPassword8!' })
      .expect(200);
    expect(emailService.sendPasswordResetConfirmationEmail).toHaveBeenCalledWith('guest@auth.test');
    const confirmationJob = await EmailOutbox.findOne({ type: 'password_reset_confirmation' });
    expect(confirmationJob?.status).toBe('sent');
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword: 'AnotherPassword7!' })
      .expect(400);

    await request(app)
      .post('/api/auth/login')
      .send({ email: 'guest@auth.test', password: 'NewPassword8!', captchaToken: 'valid-token' })
      .expect(200);
    await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookieHeader(login))
      .set('Origin', 'http://localhost:5173')
      .expect(401);
  });

  test('allows a reset token to be consumed only once during concurrent requests', async () => {
    await registerAccount('concurrent-reset@auth.test');
    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'concurrent-reset@auth.test' })
      .expect(200);
    const resetToken = emailService.sendResetPasswordEmail.mock.calls[0][1];

    const responses = await Promise.all([
      request(app)
        .post('/api/auth/reset-password')
        .send({ token: resetToken, newPassword: 'FirstPassword9!' }),
      request(app)
        .post('/api/auth/reset-password')
        .send({ token: resetToken, newPassword: 'SecondPassword9!' }),
    ]);

    expect(responses.map(response => response.status).sort()).toEqual([200, 400]);
  });

  test('rejects expired verification and password-reset tokens', async () => {
    await registerAccount('expired@auth.test', false);
    const verificationToken = emailService.sendVerificationEmail.mock.calls[0][1];
    await User.updateOne(
      { email: 'expired@auth.test' },
      { $set: { emailVerificationTokenExpires: new Date(Date.now() - 1000) } },
    );
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: verificationToken })
      .expect(400);

    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'expired@auth.test' })
      .expect(200);
    const resetToken = emailService.sendResetPasswordEmail.mock.calls[0][1];
    await User.updateOne(
      { email: 'expired@auth.test' },
      { $set: { resetTokenExpires: new Date(Date.now() - 1000) } },
    );
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword: 'UpdatedPassword9!' })
      .expect(400);
  });

  test('accepts verification links through the GET query endpoint', async () => {
    await registerAccount('get-verification@auth.test', false);
    const token = emailService.sendVerificationEmail.mock.calls[0][1];

    await request(app)
      .get(`/api/auth/verify-email?token=${token}`)
      .expect(200, { success: true, message: 'Email verified' });
  });

  test('validates profile updates and prevents role mass assignment', async () => {
    await registerAccount('owner@auth.test');
    await registerAccount('other@auth.test');
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@auth.test', password: 'StayReady9!', captchaToken: 'valid-token' })
      .expect(200);

    await request(app)
      .put('/api/auth/profile')
      .set('Cookie', cookieHeader(login))
      .set('Origin', 'http://localhost:5173')
      .send({ roles: ['admin'] })
      .expect(400);

    await request(app)
      .put('/api/auth/profile')
      .set('Cookie', cookieHeader(login))
      .set('Origin', 'http://localhost:5173')
      .send({ email: 'other@auth.test' })
      .expect(409);
  });

  test('rate limits verification resend requests', async () => {
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      responses.push(await request(app)
        .post('/api/auth/resend-verification')
        .send({ email: 'unknown@auth.test' }));
    }

    expect(responses.slice(0, 5).every(response => response.status === 200)).toBe(true);
    expect(responses[5].status).toBe(429);
  });
});
