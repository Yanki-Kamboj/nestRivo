require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const Property = require('../models/Property');
const { passwordSchema } = require('../validators/authValidator');

const HOST_EMAIL = process.env.SEED_HOST_EMAIL?.trim().toLowerCase();
const HOST_PASSWORD = process.env.SEED_HOST_PASSWORD;
const HOST_NAME = process.env.SEED_HOST_NAME?.trim() || 'NestRivo Demo Host';
const HOST_PHONE = process.env.SEED_HOST_PHONE?.trim() || '+91 00000 00000';
const HOST_BIO = process.env.SEED_HOST_BIO?.trim() || 'Curating memorable stays across India.';

const houses = [
  ['Lakeview Glass Villa', 'Shimla, Himachal Pradesh', 14500, 6, 'A peaceful glass-front villa overlooking pine-covered hills.', ['Wifi', 'Parking', 'Mountain view', 'Kitchen']],
  ['Old Town Heritage House', 'Jaipur, Rajasthan', 9800, 5, 'A restored heritage home with traditional interiors and a private courtyard.', ['Wifi', 'Courtyard', 'Air conditioning', 'Breakfast']],
  ['Sea Breeze Cottage', 'Goa', 11200, 4, 'A breezy coastal cottage minutes from the beach and local cafes.', ['Wifi', 'Beach access', 'Pool', 'Kitchen']],
  ['Forest Canopy Retreat', 'Rishikesh, Uttarakhand', 8600, 4, 'A quiet forest retreat beside the river with screened balconies.', ['Wifi', 'Parking', 'River view', 'Yoga deck']],
  ['Royal Desert Haveli', 'Jaisalmer, Rajasthan', 10500, 8, 'A spacious haveli blending sandstone architecture with modern comforts.', ['Wifi', 'Pool', 'Courtyard', 'Breakfast']],
  ['Alpine Pine Chalet', 'Manali, Himachal Pradesh', 13200, 6, 'A warm chalet with mountain views and a wood-burning fireplace.', ['Wifi', 'Fireplace', 'Parking', 'Mountain view']],
  ['Backwater Garden Villa', 'Alleppey, Kerala', 11900, 5, 'A lush garden villa close to the backwaters and village markets.', ['Wifi', 'Garden', 'Kitchen', 'Parking']],
  ['Coffee Estate Bungalow', 'Coorg, Karnataka', 12500, 6, 'An elegant estate bungalow surrounded by coffee plantations.', ['Wifi', 'Garden', 'Breakfast', 'Parking']],
  ['City Lights Penthouse', 'Mumbai, Maharashtra', 22000, 4, 'A contemporary penthouse with skyline views and premium furnishings.', ['Wifi', 'Pool', 'Gym', 'Air conditioning']],
  ['Lakeside Family House', 'Nainital, Uttarakhand', 9100, 7, 'A large family home near the lake with balconies and valley views.', ['Wifi', 'Parking', 'Balcony', 'Kitchen']],
  ['Palm Grove Pool Villa', 'Pondicherry', 12800, 6, 'A private pool villa with tropical landscaping and sunny open spaces.', ['Wifi', 'Pool', 'Kitchen', 'Parking']],
  ['Tea Valley Cottage', 'Darjeeling, West Bengal', 8900, 4, 'A charming cottage overlooking tea gardens and the eastern hills.', ['Wifi', 'Mountain view', 'Breakfast', 'Fireplace']],
  ['Minimalist Riverside Loft', 'Almora, Uttarakhand', 7600, 3, 'A minimalist loft with river views, natural light, and local stone details.', ['Wifi', 'Kitchen', 'Workspace', 'River view']],
  ['Snowfall Cabin', 'Auli, Uttarakhand', 15000, 5, 'A cozy all-season cabin close to ski slopes and panoramic trails.', ['Wifi', 'Fireplace', 'Parking', 'Mountain view']],
  ['Courtyard Design Villa', 'Udaipur, Rajasthan', 17000, 8, 'A refined designer villa with a courtyard pool and lake-inspired interiors.', ['Wifi', 'Pool', 'Kitchen', 'Air conditioning']],
];

async function destroy() {
  const host = await User.findOne({ email: HOST_EMAIL });
  if (host) await Property.deleteMany({ host: host._id });
  console.log(`Removed sample properties for ${HOST_EMAIL}.`);
}

async function seed() {
  if (!HOST_PASSWORD) {
    throw new Error('SEED_HOST_PASSWORD environment variable is required.');
  }
  if (!passwordSchema.safeParse(HOST_PASSWORD).success) {
    throw new Error('SEED_HOST_PASSWORD must meet the password requirements.');
  }

  let host = await User.findOne({ email: HOST_EMAIL }).select('+password');
  if (!host) {
    host = await User.create({
      name: HOST_NAME,
      email: HOST_EMAIL,
      phone: HOST_PHONE,
      password: HOST_PASSWORD,
      roles: ['guest', 'host'],
      role: 'host',
      emailVerified: true,
      isEmailVerified: true,
      hostProfile: {
        displayName: HOST_NAME,
        phone: HOST_PHONE,
        bio: HOST_BIO,
        status: 'active',
        onboardedAt: new Date(),
      },
    });
  } else {
    host.roles = [...new Set([...(host.roles || []), 'guest', 'host'])];
    host.role = 'host';
    host.hostProfile = {
      ...(host.hostProfile?.toObject?.() || host.hostProfile || {}),
      displayName: host.hostProfile?.displayName || HOST_NAME,
      phone: host.hostProfile?.phone || HOST_PHONE,
      status: 'active',
      onboardedAt: host.hostProfile?.onboardedAt || new Date(),
    };
    await host.save();
  }

  await Property.deleteMany({ host: host._id });
  const properties = houses.map(([title, location, price, maxGuests, description, amenities], index) => ({
    title,
    description,
    location,
    price,
    maxGuests,
    host: host._id,
    amenities,
    images: [
      `https://images.unsplash.com/photo-${[
        '1600607687920-4e2a09cf159d',
        '1600566753086-00f18fb6b3ea',
        '1600585154340-be6161a56a0c',
      ][index % 3]}?auto=format&fit=crop&w=1200&q=80`,
    ],
    bedrooms: Math.max(1, Math.ceil(maxGuests / 2)),
    bathrooms: Math.max(1, Math.ceil(maxGuests / 3)),
    type: index % 4 === 0 ? 'Villa' : index % 3 === 0 ? 'Cottage' : 'House',
    entireHome: true,
    instantBooking: index % 2 === 0,
    freeCancellation: index % 3 !== 0,
    petFriendly: index % 4 === 0,
    averageRating: Number((4.2 + (index % 8) * 0.1).toFixed(1)),
    reviewCount: 18 + index * 3,
    viewCount: 120 + index * 47,
    isFeatured: index < 5,
    approvalStatus: 'approved',
    isActive: true,
  }));

  await Property.insertMany(properties);
  console.log(`Seeded ${properties.length} properties for configured seed host.`);
}

async function main() {
  const isDestroy = process.argv.includes('destroy');
  if (!process.env.MONGODB_URI?.trim()) throw new Error('MONGODB_URI environment variable is required.');
  if (!HOST_EMAIL) throw new Error('SEED_HOST_EMAIL environment variable is required.');
  if (!isDestroy && !HOST_PASSWORD) {
    throw new Error('SEED_HOST_PASSWORD environment variable is required.');
  }
  await mongoose.connect(process.env.MONGODB_URI);
  if (isDestroy) await destroy();
  else await seed();
}

main()
  .catch(error => {
    console.error(`Seed failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
