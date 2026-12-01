process.env.JWT_SECRET = 'pre-deploy-functional-test-secret-key';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.TURNSTILE_SECRET_KEY = 'turnstile-test-secret';

const request = require('supertest');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/User');
const Property = require('../models/Property');
const Booking = require('../models/Booking');
const HostBlockedDate = require('../models/HostBlockedDate');
const EmailOutbox = require('../models/EmailOutbox');
const emailService = require('../services/emailService');
const adminMiddleware = require('../middleware/admin');
const protect = require('../middleware/protect');

let mongo;
let originalFetch;

const cookieHeader = response => response.headers['set-cookie']
  .map(cookie => cookie.split(';')[0])
  .join('; ');

const createAndSignIn = async (name, email, password = 'StayReady9!') => {
  await request(app)
    .post('/api/auth/register')
    .send({ name, email, password })
    .expect(201);

  const token = emailService.sendVerificationEmail.mock.calls.at(-1)[1];
  await request(app)
    .post('/api/auth/verify-email')
    .send({ token })
    .expect(200);

  const login = await request(app)
    .post('/api/auth/login')
    .send({ email, password, captchaToken: 'valid-captcha' })
    .expect(200);

  return {
    user: login.body.data.user,
    cookies: cookieHeader(login),
  };
};

beforeAll(async () => {
  originalFetch = global.fetch;
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri(), { dbName: 'pre-deploy-functional' });

  jest.spyOn(emailService, 'sendVerificationEmail').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendResetPasswordEmail').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendPasswordResetConfirmationEmail').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendBookingRequestGuest').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendBookingRequestHost').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendBookingConfirmedGuest').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendBookingConfirmedHost').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendBookingRejectedGuest').mockResolvedValue({ status: 'sent' });
  jest.spyOn(emailService, 'sendBookingCancelled').mockResolvedValue({ status: 'sent' });
}, 30000);

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Property.deleteMany({}),
    Booking.deleteMany({}),
    HostBlockedDate.deleteMany({}),
    EmailOutbox.deleteMany({}),
  ]);
  jest.clearAllMocks();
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
}, 30000);

describe('pre-deployment functional & authorization journeys', () => {
  test('enforces guest, host, and admin role boundaries and checks health endpoint', async () => {
    const health = await request(app).get('/api/health').expect(200);
    expect(health.body).toMatchObject({
      success: true,
      services: { database: 'connected' },
    });

    const guest = await createAndSignIn('Normal Guest', 'guest-role@test.com');

    await request(app)
      .get('/api/host/overview')
      .set('Cookie', guest.cookies)
      .expect(403);
    await request(app)
      .get('/api/host/bookings')
      .set('Cookie', guest.cookies)
      .expect(403);
    await request(app)
      .post('/api/properties')
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({
        title: 'Unauthorized Home',
        description: 'Should be rejected for non-hosts.',
        location: 'Jaipur',
        price: 2000,
      })
      .expect(403);

    const adminProbe = express();
    adminProbe.get('/admin-only', protect, adminMiddleware, (req, res) => res.json({ ok: true }));
    await request(adminProbe)
      .get('/admin-only')
      .set('Authorization', `Bearer ${(await request(app).post('/api/auth/refresh').set('Cookie', guest.cookies).set('Origin', 'http://localhost:5173')).body.accessToken}`)
      .expect(403);

    await User.updateOne({ _id: guest.user.id }, { $set: { isAdmin: true, role: 'admin' } });
    const refreshed = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    await request(adminProbe)
      .get('/admin-only')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200, { ok: true });
  });

  test('executes full guest + host + search + wishlist + booking + review + notification journeys', async () => {
    const host = await createAndSignIn('Host Owner', 'host-journey@test.com');
    const guest = await createAndSignIn('Guest Traveler', 'guest-journey@test.com');

    await request(app)
      .put('/api/host/onboarding')
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ displayName: 'Host Owner Co', phone: '+91 98765 00001', bio: 'Verified host' })
      .expect(200);

    // Duplicate titles should succeed with unique slugs
    const prop1 = await request(app)
      .post('/api/properties')
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({
        title: 'Pine Valley Villa',
        description: 'A quiet mountain villa surrounded by pine forests.',
        location: 'Shimla, Himachal Pradesh',
        price: 4000,
        maxGuests: 4,
        amenities: ['Wifi', 'Parking'],
      })
      .expect(201);

    const prop2 = await request(app)
      .post('/api/properties')
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({
        title: 'Pine Valley Villa',
        description: 'A second serene valley property with mountain views.',
        location: 'Manali, Himachal Pradesh',
        price: 6000,
        maxGuests: 6,
        amenities: ['Wifi', 'Fireplace'],
      })
      .expect(201);

    expect(prop1.body.data.slug).not.toBe(prop2.body.data.slug);

    // Block dates on prop2 and confirm search availability excludes prop2
    await request(app)
      .post(`/api/host/properties/${prop2.body.data._id}/blocked-dates`)
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ start: '2027-07-10', end: '2027-07-15', reason: 'Maintenance' })
      .expect(201);

    const search = await request(app)
      .get('/api/properties?destination=Himachal&checkIn=2027-07-11&checkOut=2027-07-13&sort=price-asc&page=1&limit=10')
      .expect(200);
    expect(search.body.total).toBe(1);
    expect(search.body.data[0]._id).toBe(prop1.body.data._id);

    // Wishlist toggle
    await request(app)
      .post(`/api/wishlist/${prop1.body.data._id}`)
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(201);
    const wishlistStatus = await request(app)
      .get(`/api/wishlist/${prop1.body.data._id}`)
      .set('Cookie', guest.cookies)
      .expect(200);
    expect(wishlistStatus.body.data.saved).toBe(true);
    await request(app)
      .delete(`/api/wishlist/${prop1.body.data._id}`)
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(200);

    // Create booking (server-side quote verified)
    const quote = await request(app)
      .post('/api/bookings/quote')
      .send({ propertyId: prop1.body.data._id, checkIn: '2027-08-02', checkOut: '2027-08-04', guests: 2 })
      .expect(200);

    const bookingRes = await request(app)
      .post('/api/bookings')
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({
        propertyId: prop1.body.data._id,
        checkIn: '2027-08-02',
        checkOut: '2027-08-04',
        guests: 2,
        guestPhone: '+91 99999 11111',
      })
      .expect(201);
    expect(bookingRes.body.data.totalPrice).toBe(quote.body.data.totalPrice);
    expect(emailService.sendBookingRequestGuest).toHaveBeenCalledTimes(1);
    expect(emailService.sendBookingRequestHost).toHaveBeenCalledTimes(1);

    // Confirm booking as host -> emails sent & contact details unmasked
    await request(app)
      .patch(`/api/host/bookings/${bookingRes.body.data._id}/status`)
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ status: 'confirmed' })
      .expect(200);
    expect(emailService.sendBookingConfirmedGuest).toHaveBeenCalledTimes(1);
    expect(emailService.sendBookingConfirmedHost).toHaveBeenCalledTimes(1);

    // Cannot review before checkout
    await request(app)
      .post('/api/reviews')
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ bookingId: bookingRes.body.data._id, rating: 5, comment: 'Early' })
      .expect(403);

    // Simulate checkout passed, complete stay, submit review & host response
    await Booking.updateOne(
      { _id: bookingRes.body.data._id },
      { $set: { checkIn: new Date('2026-01-01'), checkOut: new Date('2026-01-03') } },
    );
    await request(app)
      .patch(`/api/host/bookings/${bookingRes.body.data._id}/status`)
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ status: 'completed' })
      .expect(200);

    const reviewRes = await request(app)
      .post('/api/reviews')
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ bookingId: bookingRes.body.data._id, rating: 5, comment: 'Wonderful mountain stay!' })
      .expect(201);
    await request(app)
      .patch(`/api/reviews/${reviewRes.body.data._id}/response`)
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ response: 'Thank you for visiting!' })
      .expect(200);
    await request(app)
      .post('/api/reviews')
      .set('Cookie', guest.cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ bookingId: bookingRes.body.data._id, rating: 4, comment: 'Duplicate' })
      .expect(409);

    // Dashboards and notifications load real data
    const guestStats = await request(app)
      .get('/api/dashboard/guest/stats')
      .set('Cookie', guest.cookies)
      .expect(200);
    expect(guestStats.body.data.totalBookings).toBe(1);

    const hostNotifs = await request(app)
      .get('/api/notifications')
      .set('Cookie', host.cookies)
      .expect(200);
    expect(hostNotifs.body.data.unreadCount).toBeGreaterThanOrEqual(1);
    await request(app)
      .patch('/api/notifications/read-all')
      .set('Cookie', host.cookies)
      .set('Origin', 'http://localhost:5173')
      .expect(200);
  });
});
