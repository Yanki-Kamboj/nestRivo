const request = require('supertest');
const app = require('../app');
const { propertySearchSchema } = require('../validators/propertyValidator');

describe('property search validation', () => {
  test('rejects unbounded pagination before querying the database', async () => {
    await request(app)
      .get('/api/properties?limit=100000')
      .expect(400);
  });

  test('rejects query operator objects and invalid date ranges', () => {
    expect(propertySearchSchema.safeParse({ destination: { $ne: '' } }).success).toBe(false);
    expect(propertySearchSchema.safeParse({
      checkIn: '2027-06-15',
      checkOut: '2027-06-10',
    }).success).toBe(false);
  });
});
