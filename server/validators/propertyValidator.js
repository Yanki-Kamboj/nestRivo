const { z } = require('zod');

const propertySchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(5000),
  location: z.string().trim().min(2).max(200),
  price: z.coerce.number().positive().max(1000000),
  maxGuests: z.coerce.number().int().min(1).max(50).default(2),
  amenities: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  isActive: z.boolean().optional(),
  replaceImages: z.boolean().optional(),
}).strict();

const booleanQueryValue = z.enum(['true', 'false']).optional();
const propertySearchSchema = z.object({
  destination: z.string().trim().max(120).optional(),
  minPrice: z.coerce.number().min(0).max(1000000).optional(),
  maxPrice: z.coerce.number().min(0).max(1000000).optional(),
  guests: z.coerce.number().int().min(1).max(50).optional(),
  bedrooms: z.coerce.number().int().min(0).max(100).optional(),
  bathrooms: z.coerce.number().int().min(0).max(100).optional(),
  type: z.string().trim().max(80).optional(),
  category: z.string().trim().max(80).optional(),
  entireHome: booleanQueryValue,
  instant: booleanQueryValue,
  freeCancel: booleanQueryValue,
  petFriendly: booleanQueryValue,
  amenities: z.union([
    z.string().trim().min(1).max(80),
    z.array(z.string().trim().min(1).max(80)).max(50),
  ]).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  checkIn: z.coerce.date().optional(),
  checkOut: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  sort: z.enum(['recommended', 'price-asc', 'price-desc', 'rating', 'reviews']).default('recommended'),
}).strict()
  .refine(query => Boolean(query.checkIn) === Boolean(query.checkOut), {
    message: 'Both check-in and check-out dates are required',
  })
  .refine(query => !query.checkIn || query.checkOut > query.checkIn, {
    message: 'Check-out must be after check-in',
  })
  .refine(query => !query.minPrice || !query.maxPrice || query.maxPrice >= query.minPrice, {
    message: 'Maximum price must be greater than or equal to minimum price',
  });

module.exports = { propertySchema, propertySearchSchema };
