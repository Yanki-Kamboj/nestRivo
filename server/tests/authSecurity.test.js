const {
  passwordSchema,
  registerSchema,
  loginSchema,
} = require('../validators/authValidator');
const verifyTurnstile = require('../middleware/verifyTurnstile');
const loginLimiter = require('../middleware/rateLimiter');
const express = require('express');
const request = require('supertest');

describe('authentication validation', () => {
  test('accepts a password meeting the configured policy', () => {
    expect(passwordSchema.safeParse('StayReady9!').success).toBe(true);
  });

  test.each([
    'Short1!',
    'lowercase1!',
    'UPPERCASE1!',
    'NoNumber!!',
    'MissingSpecial9',
    'AaBbCcDd\u0301',
    `aA!${'é'.repeat(36)}`,
  ])('rejects a password outside the policy: %s', password => {
    expect(passwordSchema.safeParse(password).success).toBe(false);
  });

  test('normalizes registration and sign-in email addresses', () => {
    const registration = registerSchema.parse({
      name: ' Guest Name ',
      email: '  USER@example.com ',
      password: 'StayReady9!',
    });
    expect(registration).toMatchObject({ name: 'Guest Name', email: 'user@example.com' });

    const login = loginSchema.parse({
      email: 'USER@example.com',
      password: 'legacy-password',
      captchaToken: 'turnstile-token',
    });
    expect(login.email).toBe('user@example.com');
  });

  test('limits repeated sign-in requests from the same IP', async () => {
    const limiterApp = express();
    limiterApp.post('/login', loginLimiter, (req, res) => res.sendStatus(204));
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      responses.push(await request(limiterApp).post('/login'));
    }

    expect(responses.slice(0, 5).every(response => response.status === 204)).toBe(true);
    expect(responses[5].status).toBe(429);
  });
});

describe('Turnstile verification', () => {
  const originalSecret = process.env.TURNSTILE_SECRET_KEY;
  const originalFetch = global.fetch;

  const runMiddleware = token => {
    let resolveNext;
    const result = new Promise(resolve => {
      resolveNext = resolve;
    });
    const next = jest.fn(error => resolveNext(error));
    verifyTurnstile({ body: { captchaToken: token } }, {}, next);
    return { next, result };
  };

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.NODE_ENV;
    if (originalSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = originalSecret;
  });

  test('allows a verified token to continue to login', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    const { next, result } = runMiddleware('valid-token');
    await result;

    expect(global.fetch).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(next).toHaveBeenCalledWith();
  });

  test('rejects tokens that Turnstile does not verify', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: false }),
    });
    const { result } = runMiddleware('invalid-token');
    const error = await result;

    expect(error).toMatchObject({ statusCode: 403 });
  });

  test('fails closed when the server secret is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    global.fetch = jest.fn();
    const { result } = runMiddleware('valid-token');
    const error = await result;

    expect(global.fetch).not.toHaveBeenCalled();
    expect(error).toMatchObject({ statusCode: 503 });
  });

  test('fails closed in production when a Cloudflare test Turnstile secret is used', async () => {
    process.env.NODE_ENV = 'production';
    process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';
    global.fetch = jest.fn();
    const { result } = runMiddleware('valid-token');
    const error = await result;

    expect(global.fetch).not.toHaveBeenCalled();
    expect(error).toMatchObject({ statusCode: 503 });
  });
});
