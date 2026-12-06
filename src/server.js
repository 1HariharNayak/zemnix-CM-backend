import 'dotenv/config';
import app from './app.js';
import { connectDB } from './config/db.js';
import { ensureFoundersSeeded } from './seed/seedFounders.js';

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET must be defined in environment variables');
  }

  await connectDB();
  await ensureFoundersSeeded();

  app.listen(PORT, () => {
    console.log(`Zemnix API server running on http://localhost:${PORT}`);
  });
};

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
