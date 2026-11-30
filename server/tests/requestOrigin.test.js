const cookieParser = require('cookie-parser');
const express = require('express');
const request = require('supertest');
const verifyRequestOrigin = require('../middleware/verifyRequestOrigin');

const createApp = () => {
  const app = express();
  app.use(cookieParser());
  app.use(verifyRequestOrigin('https://app.example.test'));
  app.post('/mutate', (req, res) => res.sendStatus(204));
  return app;
};

describe('request origin protection', () => {
  const app = createApp();

  test('allows same-origin mutations', async () => {
    await request(app)
      .post('/mutate')
      .set('Origin', 'https://app.example.test')
      .expect(204);
  });

  test('rejects cross-origin mutations', async () => {
    await request(app)
      .post('/mutate')
      .set('Origin', 'https://attacker.example')
      .expect(403);
  });

  test('rejects cookie-authenticated mutations without an origin or referer', async () => {
    await request(app)
      .post('/mutate')
      .set('Cookie', 'accessToken=present')
      .expect(403);
  });

  test('allows non-cookie API clients without browser origin headers', async () => {
    await request(app)
      .post('/mutate')
      .set('Authorization', 'Bearer api-client-token')
      .expect(204);
  });
});
