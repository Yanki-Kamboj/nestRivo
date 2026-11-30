const express = require('express');
const request = require('supertest');
const { errorHandler } = require('../middleware/errorHandler');
const { AppError } = require('../utils/AppError');

describe('error handling', () => {
  const app = express();
  app.get('/expected', (req, res, next) => next(new AppError('Not found', 404)));
  app.get('/duplicate', (req, res, next) => next({ code: 11000, message: 'private index details' }));
  app.get('/unexpected', (req, res, next) => next(new Error('private database details')));
  app.use(errorHandler);

  test('preserves expected application errors', async () => {
    await request(app)
      .get('/expected')
      .expect(404, { success: false, message: 'Not found' });
  });

  test('maps duplicate key errors to conflict responses', async () => {
    await request(app)
      .get('/duplicate')
      .expect(409, { success: false, message: 'A record with these details already exists' });
  });

  test('does not expose unexpected internal error messages', async () => {
    const response = await request(app).get('/unexpected').expect(500);
    expect(response.body.message).toBe('Internal Server Error');
    expect(response.body.message).not.toContain('private database details');
  });
});
