const app = require('./app');
const { initDb } = require('./db');

const PORT = process.env.PORT || 3000;

async function start() {
  try {
    await initDb();
    console.log('Database initialized');
  } catch (err) {
    // Allow container to start for /live smoke tests even without a DB attached
    console.warn('Database not ready on startup:', err.message);
  }

  app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

start();
