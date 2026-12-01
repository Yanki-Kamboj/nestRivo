const mockResendSend = jest.fn();
const mockResendConstructor = jest.fn(() => ({
  emails: { send: mockResendSend },
}));

jest.mock('resend', () => ({
  Resend: mockResendConstructor,
}));

const nodemailer = require('nodemailer');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const emailService = require('../services/emailService');
const emailOutbox = require('../services/emailOutbox');
const EmailOutbox = require('../models/EmailOutbox');
const User = require('../models/User');

describe('emailService provider selection, Gmail SMTP, Resend HTTPS API & outbox retry', () => {
  const originalEnv = { ...process.env };
  let mongo;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri(), { dbName: 'email-service-test' });
  }, 30000);

  afterEach(async () => {
    jest.restoreAllMocks();
    mockResendSend.mockReset();
    mockResendConstructor.mockClear();
    process.env = { ...originalEnv };
    await EmailOutbox.deleteMany({});
    await User.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  }, 30000);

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

  test('uses Resend HTTPS API in production when EMAIL_PROVIDER=resend and preserves templates', async () => {
    process.env.NODE_ENV = 'production';
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_synthetic_key';
    delete process.env.RESEND_FROM;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    mockResendSend.mockResolvedValue({ data: { id: 'resend-msg-1' }, error: null });
    const createTransportSpy = jest.spyOn(nodemailer, 'createTransport');

    const connection = await emailService.verifyEmailConnection();
    expect(connection).toEqual({ provider: 'resend', configured: true, ok: true });

    const health = await request(app).get('/api/health').expect(200);
    expect(health.body.services).toEqual({
      database: 'connected',
      email: 'configured',
    });

    const verifyResult = await emailService.sendVerificationEmail('delivered@resend.dev', 'a'.repeat(64));
    expect(verifyResult).toEqual({ status: 'sent' });
    expect(mockResendConstructor).toHaveBeenCalledWith('re_test_synthetic_key');
    expect(mockResendSend).toHaveBeenCalledWith(expect.objectContaining({
      from: 'NestRivo <onboarding@resend.dev>',
      to: 'delivered@resend.dev',
      subject: 'Verify your NESTRIVO account',
      html: expect.stringContaining(`/verify-email?token=${'a'.repeat(64)}`),
    }));

    process.env.RESEND_FROM = 'NestRivo <reservations@verified-domain.example>';
    const booking = {
      _id: '507f1f77bcf86cd799439011',
      bookingReference: 'NR-TEST-101',
      checkIn: new Date('2027-06-10'),
      checkOut: new Date('2027-06-12'),
      guestsCount: 2,
      totalPrice: 9500,
      refundAmount: 0,
      refundStatus: 'none',
      property: { title: 'Cedar Glass Cabin', location: 'Manali' },
    };
    const guest = { name: 'Asha', email: 'asha@example.com' };
    const host = { name: 'Kabir', email: 'kabir@example.com', hostProfile: { displayName: 'Kabir Stays' } };

    const confirmedResult = await emailService.sendBookingConfirmedGuest(guest, booking, host);
    const cancelledResult = await emailService.sendBookingCancelled(guest, booking, 'Asha', 'Plans changed');
    expect(confirmedResult).toEqual({ status: 'sent' });
    expect(cancelledResult).toEqual({ status: 'sent' });
    expect(mockResendSend).toHaveBeenCalledWith(expect.objectContaining({
      from: 'NestRivo <reservations@verified-domain.example>',
      to: 'asha@example.com',
      subject: 'Your NESTRIVO reservation is confirmed!',
      html: expect.stringContaining('NR-TEST-101'),
    }));
    expect(createTransportSpy).not.toHaveBeenCalled();
  });

  test('does not mark Resend emails sent on API errors and retries through EmailOutbox without leaking secrets', async () => {
    process.env.NODE_ENV = 'production';
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_secret_never_log';
    process.env.JWT_SECRET = 'email-outbox-test-secret';

    mockResendSend
      .mockResolvedValueOnce({
        data: null,
        error: {
          name: 'validation_error',
          statusCode: 422,
          message: 'Sender validation failed for re_test_secret_never_log',
        },
      })
      .mockRejectedValueOnce(Object.assign(new Error('ETIMEDOUT re_test_secret_never_log'), { code: 'ETIMEDOUT' }))
      .mockResolvedValueOnce({ data: { id: 'resend-msg-ok' }, error: null });

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const user = await User.create({
      name: 'Resend Retry Guest',
      email: 'resend-retry@example.com',
      password: 'TestPassword9!',
      isEmailVerified: true,
      emailVerified: true,
    });

    const job = await emailOutbox.enqueueAuthEmail({
      type: 'password_reset_confirmation',
      recipient: user._id,
      email: user.email,
    });

    const firstAttempt = await emailOutbox.deliverOutboxItem(job._id);
    expect(firstAttempt).toEqual({
      status: 'queued',
      attempts: 1,
      error: 'Resend rejected the email payload.',
    });

    await EmailOutbox.updateOne({ _id: job._id }, { $set: { nextAttemptAt: new Date(0) } });
    await emailOutbox.processPendingEmails();

    const afterSecondAttempt = await EmailOutbox.findById(job._id);
    expect(afterSecondAttempt.status).toBe('queued');
    expect(afterSecondAttempt.attempts).toBe(2);
    expect(afterSecondAttempt.lastError).toBe('Resend connection failed.');

    await EmailOutbox.updateOne({ _id: job._id }, { $set: { nextAttemptAt: new Date(0) } });
    await emailOutbox.processPendingEmails();

    const afterThirdAttempt = await EmailOutbox.findById(job._id);
    expect(afterThirdAttempt.status).toBe('sent');
    expect(afterThirdAttempt.attempts).toBe(3);
    expect(afterThirdAttempt.lastError).toBeUndefined();
    expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('re_test_secret_never_log');
  });

  test('fails in production and previews safely in development when RESEND_API_KEY is missing', async () => {
    process.env.EMAIL_PROVIDER = 'resend';
    delete process.env.RESEND_API_KEY;

    const status = await emailService.verifyEmailConnection();
    expect(status).toEqual({
      provider: 'resend',
      configured: false,
      ok: false,
      missing: ['RESEND_API_KEY'],
      error: 'Resend is not fully configured (missing: RESEND_API_KEY).',
    });

    process.env.NODE_ENV = 'production';
    const prodResult = await emailService.sendResetPasswordEmail('guest@example.com', 'd'.repeat(64));
    expect(prodResult).toEqual({
      status: 'failed',
      error: 'Resend API key is not configured.',
    });

    process.env.NODE_ENV = 'development';
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const secretToken = 'e'.repeat(64);
    const devResult = await emailService.sendResetPasswordEmail('guest@example.com', secretToken);
    expect(devResult).toMatchObject({ status: 'skipped', preview: true });
    expect(infoSpy.mock.calls.flat().join(' ')).not.toContain(secretToken);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  test('respects EMAIL_PROVIDER selection between smtp, resend, and unsupported providers', async () => {
    delete process.env.EMAIL_PROVIDER;
    expect(emailService.getEmailProvider()).toBe('smtp');

    process.env.EMAIL_PROVIDER = 'smtp';
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_USER = 'sender@example.com';
    process.env.SMTP_PASS = 'test-only-app-pass';
    const sendMailMock = jest.fn().mockResolvedValue({ messageId: 'smtp-1' });
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail: sendMailMock });

    const smtpResult = await emailService.sendPasswordResetConfirmationEmail('guest@example.com');
    expect(smtpResult).toEqual({ status: 'sent' });
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(mockResendSend).not.toHaveBeenCalled();

    process.env.EMAIL_PROVIDER = 'unsupported-provider';
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const badProviderStatus = await emailService.verifyEmailConnection();
    expect(badProviderStatus.ok).toBe(false);
    const badProviderResult = await emailService.sendVerificationEmail('guest@example.com', 'f'.repeat(64));
    expect(badProviderResult).toEqual({
      status: 'failed',
      error: 'Unsupported email provider configuration.',
    });
  });
});
