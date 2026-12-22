const request = require('supertest');
const app = require('../src/app');

describe('Unit tests (no database required)', () => {
  test('GET /live returns 200 and { status: "live" }', async () => {
    const res = await request(app).get('/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'live' });
  });

  test('POST /items returns 400 when name is missing', async () => {
    const res = await request(app).post('/items').send({});
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'name is required' });
  });
});
