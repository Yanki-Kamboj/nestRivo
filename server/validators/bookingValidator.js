const { z } = require('zod');

const bookingSchema = z.object({
  propertyId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid property ID'),
  checkIn: z.coerce.date(),
  checkOut: z.coerce.date(),
  guests: z.coerce.number().int().min(1).max(50),
}).strict();

const createBookingSchema = bookingSchema.extend({
  guestPhone: z.string().trim().min(7).max(30).regex(/^[+\d().\-\s]+$/, 'Enter a valid contact number'),
});

const cancelBookingSchema = z.object({
  reason: z.string().trim().max(500).optional().default(''),
}).strict();

module.exports = { bookingSchema, createBookingSchema, cancelBookingSchema };
