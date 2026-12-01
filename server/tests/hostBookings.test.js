const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const app = require('../app');
const User = require('../models/User');
const Property = require('../models/Property');
const Booking = require('../models/Booking');
const Notification = require('../models/Notification');
const EmailOutbox = require('../models/EmailOutbox');

let mongo;
let host;
let hostToken;
let guestToken;
let guest;
let property;

beforeAll(async () => {
  process.env.JWT_SECRET = 'testsecret';
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri(), { dbName: 'host-bookings-test' });

  host = await User.create({
    name: 'Host Test',
    email: 'host-bookings@test.com',
    password: 'password',
    role: 'host',
    isEmailVerified: true,
  });
  guest = await User.create({
    name: 'Guest Test',
    email: 'guest-bookings@test.com',
    phone: '555-0100',
    password: 'password',
    isEmailVerified: true,
  });
  hostToken = jwt.sign({ id: host._id }, process.env.JWT_SECRET);
  guestToken = jwt.sign({ id: guest._id }, process.env.JWT_SECRET);
  property = await Property.create({
    title: 'Reservation Test Home',
    description: 'A home for testing host reservations.',
    location: 'Test City',
    price: 100,
    host: host._id,
  });
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
}, 30000);

test('host can load pending requests without guest contact details', async () => {
  await Booking.create({
    property: property._id,
    guest: guest._id,
    host: property.host,
    checkIn: new Date('2027-12-10'),
    checkOut: new Date('2027-12-12'),
    guestsCount: 2,
    totalPrice: 200,
    bookingReference: 'NR-HOST-REQUEST',
    guestPhone: '+1 555 222 3344',
    status: 'pending',
  });
  await Booking.create({
    property: property._id,
    guest: guest._id,
    host: property.host,
    checkIn: new Date('2027-12-20'),
    checkOut: new Date('2027-12-22'),
    guestsCount: 1,
    totalPrice: 200,
    bookingReference: 'NR-HOST-CONFIRMED',
    guestPhone: '+1 555 444 5566',
    status: 'confirmed',
  });

  const response = await request(app)
    .get('/api/host/bookings')
    .set('Authorization', `Bearer ${hostToken}`)
    .expect(200);

  expect(response.body.data).toHaveLength(2);
  const pending = response.body.data.find(booking => booking.status === 'pending');
  const confirmed = response.body.data.find(booking => booking.status === 'confirmed');
  expect(pending.property.title).toBe('Reservation Test Home');
  expect(pending.guest.name).toBe('Guest Test');
  expect(pending.guest.email).toBeUndefined();
  expect(pending.guest.phone).toBeUndefined();
  expect(pending.guestPhone).toBeUndefined();
  expect(confirmed.guest.email).toBe(guest.email);
  expect(confirmed.guest.phone).toBe('+1 555 444 5566');
  expect(confirmed.guestPhone).toBe('+1 555 444 5566');
});

test('guest receives one review reminder after checkout day', async () => {
  const checkOut = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const checkIn = new Date(checkOut.getTime() - 3 * 24 * 60 * 60 * 1000);
  const completedBooking = await Booking.create({
    property: property._id,
    guest: guest._id,
    host: property.host,
    guestPhone: '+1 555 111 2233',
    checkIn,
    checkOut,
    guestsCount: 1,
    totalPrice: 300,
    bookingReference: 'NR-REVIEW-REMINDER',
    status: 'completed',
  });

  await request(app)
    .get('/api/notifications')
    .set('Authorization', `Bearer ${guestToken}`)
    .expect(200);
  await request(app)
    .get('/api/notifications')
    .set('Authorization', `Bearer ${guestToken}`)
    .expect(200);

  const reminders = await Notification.find({
    recipient: guest._id,
    booking: completedBooking._id,
    type: 'review_reminder',
  });
  expect(reminders).toHaveLength(1);
});

test('a suspended host cannot cancel a booking they host', async () => {
  const booking = await Booking.create({
    property: property._id,
    guest: guest._id,
    host: host._id,
    checkIn: new Date('2027-12-30'),
    checkOut: new Date('2028-01-02'),
    guestsCount: 1,
    totalPrice: 300,
    bookingReference: 'NR-SUSPENDED-HOST-CANCEL',
    status: 'confirmed',
  });
  host.hostProfile.status = 'suspended';
  await host.save();

  const response = await request(app)
    .patch(`/api/bookings/${booking._id}/cancel`)
    .set('Authorization', `Bearer ${hostToken}`)
    .expect(403);

  expect(response.body.message).toMatch(/host access/i);
  expect((await Booking.findById(booking._id)).status).toBe('confirmed');
});

test('a guest cannot cancel a booking owned by another guest', async () => {
  const otherGuest = await User.create({
    name: 'Other Guest',
    email: 'other-guest-bookings@test.com',
    password: 'password',
  });
  const booking = await Booking.create({
    property: property._id,
    guest: otherGuest._id,
    host: host._id,
    checkIn: new Date('2028-01-10'),
    checkOut: new Date('2028-01-12'),
    guestsCount: 1,
    totalPrice: 200,
    bookingReference: 'NR-OTHER-GUEST-CANCEL',
    status: 'confirmed',
  });

  await request(app)
    .patch(`/api/bookings/${booking._id}/cancel`)
    .set('Authorization', `Bearer ${guestToken}`)
    .send({ reason: 'try another account' })
    .expect(404);
  expect((await Booking.findById(booking._id)).status).toBe('confirmed');
});

test('a guest can cancel their booking and queues cancellation emails without blocking the update', async () => {
  const booking = await Booking.create({
    property: property._id,
    guest: guest._id,
    host: host._id,
    checkIn: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
    checkOut: new Date(Date.now() + 12 * 24 * 60 * 60 * 1000),
    guestsCount: 1,
    totalPrice: 200,
    bookingReference: 'NR-GUEST-CANCEL',
    status: 'pending',
  });

  await request(app)
    .patch(`/api/bookings/${booking._id}/cancel`)
    .set('Authorization', `Bearer ${guestToken}`)
    .send({ reason: 'Plans changed' })
    .expect(200);

  expect((await Booking.findById(booking._id)).status).toBe('cancelled');
  const emails = await EmailOutbox.find({ booking: booking._id });
  expect(emails).toHaveLength(2);
});
