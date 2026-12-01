// server/tests/hostBlockedDates.test.js
// Jest test to ensure host blocked dates are respected by the booking engine.

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const app = require('../app'); // Express app
const User = require('../models/User');
const Property = require('../models/Property');
const Booking = require('../models/Booking');
const HostBlockedDate = require('../models/HostBlockedDate');
const EmailOutbox = require('../models/EmailOutbox');
const emailOutbox = require('../services/emailOutbox');
const emailService = require('../services/emailService');
const jwt = require('jsonwebtoken');

let mongo;
let guestToken;
let hostToken;
let hostId;
let guestId;
let propertyId;

beforeAll(async () => {
  process.env.JWT_SECRET = 'testsecret';
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri(), { dbName: 'test' });

  // create a host user
  const host = await User.create({
    name: 'Host Test',
    email: 'host@test.com',
    password: 'hashed', // assume password hashing is in pre save hook
    role: 'host',
    isEmailVerified: true,
  });
  hostId = host._id;
  hostToken = jwt.sign({ id: host._id, role: 'host' }, process.env.JWT_SECRET || 'testsecret');

  // sign JWT (use same secret as your auth middleware – adjust if needed)
  const guest = await User.create({
    name: 'Guest Test',
    email: 'guest@test.com',
    password: 'hashed',
    role: 'guest',
    isEmailVerified: true,
  });
  guestId = guest._id;
  guestToken = jwt.sign({ id: guest._id, role: 'guest' }, process.env.JWT_SECRET || 'testsecret');

  // create a property owned by host
  const prop = await Property.create({
    title: 'Test Property',
    description: 'A nice place',
    location: 'Test City',
    price: 100,
    host: host._id,
    isActive: true,
    approvalStatus: 'approved',
  });
  propertyId = prop._id;
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
}, 30000);

beforeEach(async () => {
  await EmailOutbox.deleteMany({});
});

describe('Host blocked dates enforcement', () => {
  test('Booking overlapping a blocked date should be rejected', async () => {
    // create a blocked date range for the property
    await HostBlockedDate.create({
      property: propertyId,
      start: new Date('2027-06-10'),
      end: new Date('2027-06-15'),
      createdBy: new mongoose.Types.ObjectId(),
    });

    // attempt to create a booking that overlaps the blocked range
    const res = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        propertyId: String(propertyId),
        checkIn: '2027-06-12',
        checkOut: '2027-06-14',
        guests: 2,
        guestPhone: '+1 555 555 0100',
      });

    // Expect a 400 Bad Request with a message indicating unavailable dates
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/unavailable|blocked|conflict/i);
  });

  test('booking endpoints reject past and reversed date ranges', async () => {
    await request(app)
      .post('/api/bookings/quote')
      .send({
        propertyId: String(propertyId),
        checkIn: '2025-06-12',
        checkOut: '2025-06-14',
        guests: 2,
      })
      .expect(400);

    await request(app)
      .post('/api/bookings/quote')
      .send({
        propertyId: String(propertyId),
        checkIn: '2027-06-14',
        checkOut: '2027-06-12',
        guests: 2,
      })
      .expect(400);
  });

  test('creates an available booking, calculates a quote, and rejects an overlap', async () => {
    const body = {
      propertyId: String(propertyId),
      checkIn: '2027-08-01',
      checkOut: '2027-08-03',
      guests: 2,
      guestPhone: '+1 555 555 0100',
    };

    const bookingResponse = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send(body)
      .expect(201);
    expect(bookingResponse.body.data.priceBreakdown).toMatchObject({
      nights: 2,
      basePrice: 200,
      weekendSurcharge: 20,
    });
    expect(bookingResponse.body.data.totalPrice).toBe(292.5);

    await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send(body)
      .expect(409);
  });

  test('serializes simultaneous overlapping booking requests on a replica set', async () => {
    const body = {
      propertyId: String(propertyId),
      checkIn: '2027-10-10',
      checkOut: '2027-10-13',
      guests: 2,
      guestPhone: '+1 555 555 0100',
    };

    const responses = await Promise.all([
      request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`).send(body),
      request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`).send(body),
    ]);

    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    const acceptedBooking = responses.find(response => response.status === 201).body.data;
    expect(await Booking.countDocuments({
      property: propertyId,
      checkIn: new Date('2027-10-10'),
      checkOut: new Date('2027-10-13'),
      status: { $in: ['pending', 'confirmed'] },
    })).toBe(1);
    expect(await EmailOutbox.countDocuments({ booking: acceptedBooking._id })).toBe(2);
  });

  test('does not confirm a pending reservation when another active request overlaps', async () => {
    const body = {
      propertyId: String(propertyId),
      checkIn: '2027-12-10',
      checkOut: '2027-12-12',
      guests: 2,
      guestPhone: '+1 555 555 0100',
    };
    const first = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send(body)
      .expect(201);
    await Booking.create({
      property: propertyId,
      guest: guestId,
      host: hostId,
      checkIn: new Date('2027-12-11'),
      checkOut: new Date('2027-12-13'),
      guestsCount: 2,
      totalPrice: 200,
      status: 'pending',
    });

    await request(app)
      .patch(`/api/host/bookings/${first.body.data._id}/status`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ status: 'confirmed' })
      .expect(409);
    expect((await Booking.findById(first.body.data._id)).status).toBe('pending');
  });

  test('serializes simultaneous confirmations of separate pending reservations', async () => {
    const pendingBookings = await Booking.create([
      {
        property: propertyId,
        guest: guestId,
        host: hostId,
        checkIn: new Date('2028-03-10'),
        checkOut: new Date('2028-03-12'),
        guestsCount: 2,
        totalPrice: 200,
        status: 'pending',
      },
      {
        property: propertyId,
        guest: guestId,
        host: hostId,
        checkIn: new Date('2028-03-13'),
        checkOut: new Date('2028-03-15'),
        guestsCount: 2,
        totalPrice: 200,
        status: 'pending',
      },
    ]);

    const responses = await Promise.all(pendingBookings.map(booking => (
      request(app)
        .patch(`/api/host/bookings/${booking._id}/status`)
        .set('Authorization', `Bearer ${hostToken}`)
        .send({ status: 'confirmed' })
    )));

    expect(responses.map(response => response.status)).toEqual([200, 200]);
    expect(await Booking.countDocuments({
      _id: { $in: pendingBookings.map(booking => booking._id) },
      status: 'confirmed',
    })).toBe(2);
  });

  test.each(['rejected', 'cancelled'])('%s bookings no longer block availability', async status => {
    const checkIn = status === 'rejected' ? '2028-01-10' : '2028-01-20';
    const checkOut = status === 'rejected' ? '2028-01-12' : '2028-01-22';
    await Booking.create({
      property: propertyId,
      guest: new mongoose.Types.ObjectId(),
      host: hostId,
      checkIn: new Date(checkIn),
      checkOut: new Date(checkOut),
      guestsCount: 1,
      totalPrice: 200,
      status,
    });

    await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        propertyId: String(propertyId),
        checkIn,
        checkOut,
        guests: 2,
        guestPhone: '+1 555 555 0100',
      })
      .expect(201);
  });

  test('aborts the booking and property lock when creation fails within the transaction', async () => {
    const propertyBefore = await Property.findById(propertyId).select('+bookingLockVersion');
    const originalCreate = Booking.create.bind(Booking);
    const createSpy = jest.spyOn(Booking, 'create').mockImplementation(async (...args) => {
      await originalCreate(...args);
      throw new Error('Simulated transaction failure');
    });
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({
          propertyId: String(propertyId),
          checkIn: '2027-11-10',
          checkOut: '2027-11-12',
          guests: 2,
          guestPhone: '+1 555 555 0100',
        })
        .expect(500);
      expect(await Booking.countDocuments({ checkIn: new Date('2027-11-10') })).toBe(0);
      const property = await Property.findById(propertyId).select('+bookingLockVersion');
      expect(property.bookingLockVersion).toBe(propertyBefore.bookingLockVersion);
    } finally {
      createSpy.mockRestore();
      consoleError.mockRestore();
    }
  });

  test('keeps a booking when email delivery fails and records the failures', async () => {
    const guestEmail = jest.spyOn(emailService, 'sendBookingRequestGuest')
      .mockRejectedValue(new Error('SMTP unavailable'));
    const hostEmail = jest.spyOn(emailService, 'sendBookingRequestHost')
      .mockRejectedValue(new Error('SMTP unavailable'));

    try {
      const response = await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({
          propertyId: String(propertyId),
          checkIn: '2027-09-01',
          checkOut: '2027-09-03',
          guests: 2,
          guestPhone: '+1 555 555 0100',
        })
        .expect(201);

      const booking = await Booking.findById(response.body.data._id);
      expect(booking.emailNotifications).toHaveLength(2);
      expect(booking.emailNotifications.map(email => email.status)).toEqual(['failed', 'failed']);
      expect(booking.emailNotifications.map(email => email.error)).toEqual([
        'Email delivery failed.',
        'Email delivery failed.',
      ]);

      const queuedEmails = await EmailOutbox.find({ booking: booking._id });
      expect(queuedEmails).toHaveLength(2);
      expect(queuedEmails.map(email => email.status).sort()).toEqual(['queued', 'queued']);
      expect(queuedEmails.map(email => email.attempts).sort()).toEqual([1, 1]);

      await EmailOutbox.updateMany(
        { booking: booking._id },
        { $set: { nextAttemptAt: new Date(0) } },
      );
      await emailOutbox.processPendingEmails();
      const retriedEmails = await EmailOutbox.find({ booking: booking._id });
      expect(retriedEmails.map(email => email.attempts).sort()).toEqual([2, 2]);
      expect(retriedEmails.map(email => email.status).sort()).toEqual(['queued', 'queued']);
    } finally {
      guestEmail.mockRestore();
      hostEmail.mockRestore();
    }
  });
});
