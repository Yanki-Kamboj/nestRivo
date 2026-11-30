// server/tests/hostBlockedDates.test.js
// Jest test to ensure host blocked dates are respected by the booking engine.

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app'); // Express app
const User = require('../models/User');
const Property = require('../models/Property');
const Booking = require('../models/Booking');
const HostBlockedDate = require('../models/HostBlockedDate');
const emailService = require('../services/emailService');
const jwt = require('jsonwebtoken');

let mongo;
let guestToken;
let propertyId;

beforeAll(async () => {
  process.env.JWT_SECRET = 'testsecret';
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'test' });

  // create a host user
  const host = await User.create({
    name: 'Host Test',
    email: 'host@test.com',
    password: 'hashed', // assume password hashing is in pre save hook
    role: 'host',
    isVerified: true,
  });

  // sign JWT (use same secret as your auth middleware – adjust if needed)
  const guest = await User.create({
    name: 'Guest Test',
    email: 'guest@test.com',
    password: 'hashed',
    role: 'guest',
  });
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
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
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
    } finally {
      guestEmail.mockRestore();
      hostEmail.mockRestore();
    }
  });
});
