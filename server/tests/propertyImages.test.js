jest.mock('cloudinary', () => ({
  v2: {
    config: jest.fn(),
    uploader: {
      upload_stream: jest.fn(),
      destroy: jest.fn(),
    },
  },
}));

process.env.JWT_SECRET = 'property-images-test-secret';
process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';

const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { v2: cloudinary } = require('cloudinary');
const app = require('../app');
const User = require('../models/User');
const Property = require('../models/Property');

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
let mongo;
let hostToken;
let otherHostToken;
let host;

const uploadMock = (publicId, error) => cloudinary.uploader.upload_stream.mockImplementationOnce((options, callback) => ({
  end: () => callback(error || null, error ? undefined : {
    secure_url: `https://res.cloudinary.com/test-cloud/image/upload/${publicId}.png`,
    public_id: publicId,
  }),
}));

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri(), { dbName: 'property-images-test' });

  host = await User.create({
    name: 'Image Host',
    email: 'image-host@test.com',
    password: 'TestPassword9!',
    role: 'host',
    isEmailVerified: true,
  });
  const otherHost = await User.create({
    name: 'Other Host',
    email: 'other-image-host@test.com',
    password: 'TestPassword9!',
    role: 'host',
    isEmailVerified: true,
  });
  hostToken = jwt.sign({ id: host._id }, process.env.JWT_SECRET);
  otherHostToken = jwt.sign({ id: otherHost._id }, process.env.JWT_SECRET);
}, 30000);

beforeEach(async () => {
  await Property.deleteMany({});
  cloudinary.uploader.upload_stream.mockReset();
  cloudinary.uploader.destroy.mockReset().mockResolvedValue({ result: 'ok' });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
}, 30000);

const createListing = (publicId = 'listing/first', error) => {
  uploadMock(publicId, error);
  return request(app)
    .post('/api/properties')
    .set('Authorization', `Bearer ${hostToken}`)
    .field('title', 'Cloud Home')
    .field('description', 'A lovely home for a Cloudinary upload test.')
    .field('location', 'Test City')
    .field('price', '100')
    .field('maxGuests', '2')
    .attach('images', png, { filename: 'home.png', contentType: 'image/png' });
};

test('uploads valid listing photos to Cloudinary and stores backward-compatible URLs and public IDs', async () => {
  const response = await createListing().expect(201);
  expect(response.body.data.images).toEqual([
    'https://res.cloudinary.com/test-cloud/image/upload/listing/first.png',
  ]);
  expect(response.body.data.imageAssets).toEqual([{
    url: 'https://res.cloudinary.com/test-cloud/image/upload/listing/first.png',
    publicId: 'listing/first',
    provider: 'cloudinary',
  }]);
  expect(await Property.countDocuments({ host: host._id })).toBe(1);
});

test('rejects spoofed image MIME types before uploading', async () => {
  const response = await request(app)
    .post('/api/properties')
    .set('Authorization', `Bearer ${hostToken}`)
    .field('title', 'Invalid Image Home')
    .field('description', 'A lovely home with an invalid image upload.')
    .field('location', 'Test City')
    .field('price', '100')
    .attach('images', Buffer.from('not a PNG'), { filename: 'fake.png', contentType: 'image/png' })
    .expect(400);

  expect(response.body.message).toMatch(/valid JPG, PNG, or WebP/i);
  expect(cloudinary.uploader.upload_stream).not.toHaveBeenCalled();
});

test('does not create a listing when Cloudinary upload fails', async () => {
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await createListing('listing/failed', new Error('provider unavailable')).expect(502, {
      success: false,
      message: 'Internal Server Error',
    });
    expect(await Property.countDocuments({ host: host._id })).toBe(0);
  } finally {
    consoleError.mockRestore();
  }
});

test('replaces listing images and deletes only its previously stored Cloudinary asset', async () => {
  const created = await createListing().expect(201);
  uploadMock('listing/replacement');

  const updated = await request(app)
    .patch(`/api/properties/${created.body.data._id}`)
    .set('Authorization', `Bearer ${hostToken}`)
    .field('replaceImages', 'true')
    .attach('images', png, { filename: 'replacement.png', contentType: 'image/png' })
    .expect(200);

  expect(updated.body.data.images).toEqual([
    'https://res.cloudinary.com/test-cloud/image/upload/listing/replacement.png',
  ]);
  expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('listing/first', {
    resource_type: 'image',
    invalidate: true,
  });
});

test('prevents a different host from deleting a listing or its image', async () => {
  const created = await createListing().expect(201);

  await request(app)
    .delete(`/api/properties/${created.body.data._id}`)
    .set('Authorization', `Bearer ${otherHostToken}`)
    .expect(404);

  expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  expect(await Property.exists({ _id: created.body.data._id })).toBeTruthy();
});

test('deletes a listing image from Cloudinary after the owned listing is removed', async () => {
  const created = await createListing().expect(201);

  await request(app)
    .delete(`/api/properties/${created.body.data._id}`)
    .set('Authorization', `Bearer ${hostToken}`)
    .expect(200);

  expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('listing/first', {
    resource_type: 'image',
    invalidate: true,
  });
  expect(await Property.exists({ _id: created.body.data._id })).toBeNull();
});
