const express = require('express');
const { pool } = require('./db');

const app = express();
app.use(express.json());

// Liveness probe for Kubernetes / Docker smoke tests
app.get('/live', (_req, res) => {
  res.status(200).json({ status: 'live' });
});

// List items from PostgreSQL
app.get('/items', async (_req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, created_at FROM items ORDER BY id ASC'
    );
    res.status(200).json(result.rows);
  } catch (err) {
    console.error('GET /items error:', err.message);
    res.status(500).json({ error: 'database_error' });
  }
});

// Create an item in PostgreSQL
app.post('/items', async (req, res) => {
  const { name } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }

  try {
    const result = await pool.query(
      'INSERT INTO items (name) VALUES ($1) RETURNING id, name, created_at',
      [name.trim()]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('POST /items error:', err.message);
    res.status(500).json({ error: 'database_error' });
  }
});

module.exports = app;
