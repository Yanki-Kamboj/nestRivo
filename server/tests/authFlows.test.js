process.env.JWT_SECRET = 'auth-flow-test-secret';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.TURNSTILE_SECRET_KEY = 'turnstile-test-secret';

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/User');
const EmailOutbox = require('../models/EmailOutbox');
const emailService = require('../services/emailService');

let mongo;
let originalFetch;

beforeAll(async () => {
  originalFetch = global.fetch;
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'auth-flows-test' });
  jest.spyOn(emailService, 'sendVerificationEmail').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendResetPasswordEmail').mockResolvedValue({ status: 'sent' });
});

beforeEach(async () => {
  await User.deleteMany({});
  emailService.sendVerificationEmail.mockClear();
  emailService.sendResetPasswordEmail.mockClear();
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

const registerAccount = async (email = 'guest@auth.test') => {
  await request(app)
    .post('/api/auth/register')
    .send({ name: 'Guest Test', email, password: 'StayReady9!' })
    .expect(201);
};

const cookieHeader = response => response.headers['set-cookie']
  .map(cookie => cookie.split(';')[0])
  .join('; ');

describe('authentication API flows', () => {
  test('registers once, rejects duplicate email, and verifies a one-time email token', async () => {
    await registerAccount('Guest@auth.test');
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Another Guest', email: 'guest@AUTH.test', password: 'StayReady9!' })
      .expect(400);

    const verificationToken = emailService.sendVerificationEmail.mock.calls[0][1];
    const user = await User.findOne({ email: 'guest@auth.test' });
    expect(user.emailVerificationToken).not.toBe(verificationToken);

    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: verificationToken })
      .expect(200, { success: true, message: 'Email verified' });
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: verificationToken })
      .expect(400);
    expect((await User.findById(user._id)).emailVerified).toBe(true);
  });

  test('keeps verification email failures queued with encrypted tokens for retry', async () => {
    emailService.sendVerificationEmail.mockRejectedValueOnce(new Error('SMTP password leaked'));

    await registerAccount('retry@auth.test');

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
      .expect(200, { success: true, message: 'If that email exists, a reset link was sent' });
    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'guest@auth.test' })
      .expect(200, { success: true, message: 'If that email exists, a reset link was sent' });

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
});
