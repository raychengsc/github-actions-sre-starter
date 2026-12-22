const request = require('supertest');
const app = require('../src/app');
const { pool, initDb } = require('../src/db');

describe('Integration tests (PostgreSQL)', () => {
  beforeAll(async () => {
    await initDb();
    await pool.query('TRUNCATE TABLE items RESTART IDENTITY');
  });

  afterAll(async () => {
    await pool.end();
  });

  test('POST /items inserts a row and GET /items returns it', async () => {
    const created = await request(app)
      .post('/items')
      .send({ name: 'sre-check' });

    expect(created.status).toBe(201);
    expect(created.body.id).toBe(1);
    expect(created.body.name).toBe('sre-check');

    const list = await request(app).get('/items');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].name).toBe('sre-check');
  });
});
