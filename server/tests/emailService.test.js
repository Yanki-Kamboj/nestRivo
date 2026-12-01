const nodemailer = require('nodemailer');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const emailService = require('../services/emailService');
const emailOutbox = require('../services/emailOutbox');
const EmailOutbox = require('../models/EmailOutbox');
const User = require('../models/User');

describe('emailService Gmail SMTP configuration & outbox retry', () => {
  const originalEnv = { ...process.env };
  let mongo;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri(), { dbName: 'email-service-test' });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
    await EmailOutbox.deleteMany({});
    await User.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  test('reports missing SMTP_PASS cleanly without exposing credentials', async () => {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'sender@example.com';
    process.env.SMTP_PASS = '';
    process.env.SMTP_FROM = 'NestRivo <sender@example.com>';

    const status = await emailService.verifySmtpConnection();
    expect(status).toEqual({
      configured: false,
      ok: false,
      missing: ['SMTP_PASS'],
      error: 'SMTP is not fully configured (missing: SMTP_PASS).',
    });
  });

  test('uses Gmail SMTP transport in development when configured and keeps secrets/tokens out of logs', async () => {
    process.env.NODE_ENV = 'development';
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'sender@example.com';
    process.env.SMTP_PASS = 'test-only-app-pass';
    process.env.SMTP_FROM = 'NestRivo <sender@example.com>';

    const verifyMock = jest.fn().mockResolvedValue(true);
    const sendMailMock = jest.fn().mockResolvedValue({ messageId: 'msg-1' });
    const createTransportSpy = jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
      verify: verifyMock,
      sendMail: sendMailMock,
    });
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});

    const connection = await emailService.verifySmtpConnection();
    expect(connection).toEqual({ configured: true, ok: true });
    expect(createTransportSpy).toHaveBeenCalledWith(expect.objectContaining({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: 'sender@example.com', pass: 'test-only-app-pass' },
    }));

    const result = await emailService.sendVerificationEmail('guest@example.com', 'a'.repeat(64));
    expect(result).toEqual({ status: 'sent' });
    expect(sendMailMock).toHaveBeenCalledWith(expect.objectContaining({
      from: 'NestRivo <sender@example.com>',
      to: 'guest@example.com',
      subject: 'Verify your NESTRIVO account',
    }));

    const resetResult = await emailService.sendResetPasswordEmail('guest@example.com', 'b'.repeat(64));
    expect(resetResult).toEqual({ status: 'sent' });
    expect(sendMailMock).toHaveBeenLastCalledWith(expect.objectContaining({
      to: 'guest@example.com',
      subject: 'Reset your NESTRIVO password',
      html: expect.stringContaining(`/reset-password?token=${'b'.repeat(64)}`),
    }));
    expect(infoSpy).not.toHaveBeenCalled();
  });

  test('never logs verification or reset tokens in development preview mode', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.SMTP_PASS;
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const secretToken = 'f'.repeat(64);

    const result = await emailService.sendResetPasswordEmail('guest@example.com', secretToken);
    expect(result).toMatchObject({ status: 'skipped', preview: true });
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy.mock.calls[0].join(' ')).not.toContain(secretToken);
  });

  test('logs safe SMTP failure metadata and retries queued outbox items to sent', async () => {
    process.env.NODE_ENV = 'development';
    process.env.JWT_SECRET = 'email-outbox-test-secret';
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'sender@example.com';
    process.env.SMTP_PASS = 'test-only-app-pass';
    process.env.SMTP_FROM = 'NestRivo <sender@example.com>';

    const authError = Object.assign(new Error('Invalid login with test-only-app-pass'), {
      code: 'ECONNECTION',
      command: 'CONN',
      responseCode: 421,
    });
    const sendMailMock = jest.fn()
      .mockRejectedValueOnce(authError)
      .mockResolvedValueOnce({ messageId: 'msg-2' });
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail: sendMailMock,
    });
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const user = await User.create({
      name: 'Retry Guest',
      email: 'retry-smtp@example.com',
      password: 'Password123!',
      isEmailVerified: true,
      emailVerified: true,
    });

    const job = await emailOutbox.enqueueAuthEmail({
      type: 'password_reset_confirmation',
      recipient: user._id,
      email: user.email,
    });

    const firstAttempt = await emailOutbox.deliverOutboxItem(job._id);
    expect(firstAttempt).toMatchObject({
      status: 'queued',
      attempts: 1,
      error: 'SMTP connection failed.',
    });
    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('test-only-app-pass');

    await EmailOutbox.updateOne({ _id: job._id }, { $set: { nextAttemptAt: new Date(0) } });
    await emailOutbox.processPendingEmails();

    const updatedJob = await EmailOutbox.findById(job._id);
    expect(updatedJob.status).toBe('sent');
    expect(updatedJob.attempts).toBe(2);
    expect(updatedJob.lastError).toBeUndefined();
  });
});
