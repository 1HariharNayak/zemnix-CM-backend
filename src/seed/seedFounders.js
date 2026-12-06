import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';

export const ensureFoundersSeeded = async ({ resetPasswords = false } = {}) => {
  const founders = [
    {
      slot: 'founder1',
      name: process.env.FOUNDER1_NAME || 'Founder 1',
      email: (process.env.FOUNDER1_EMAIL || 'founder1@zemnix.com').toLowerCase(),
      password: process.env.FOUNDER1_PASSWORD || 'ZemnixFounder1#2026',
      title: 'Founder',
    },
    {
      slot: 'founder2',
      name: process.env.FOUNDER2_NAME || 'Co-Founder 2',
      email: (process.env.FOUNDER2_EMAIL || 'founder2@zemnix.com').toLowerCase(),
      password: process.env.FOUNDER2_PASSWORD || 'ZemnixFounder2#2026',
      title: 'Co-Founder',
    },
  ];

  // Enforce strictly two founder accounts
  await User.deleteMany({ slot: { $nin: ['founder1', 'founder2'] } });

  for (const data of founders) {
    const existing = await User.findOne({ slot: data.slot }).select('+password');
    if (!existing) {
      await User.create(data);
      console.log(`Seeded ${data.slot}: ${data.email}`);
    } else if (resetPasswords) {
      existing.name = data.name;
      existing.email = data.email;
      existing.password = data.password;
      existing.title = data.title;
      await existing.save();
      console.log(`Reset ${data.slot}: ${data.email}`);
    }
  }
};

// Run directly via CLI: node src/seed/seedFounders.js
const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectRun) {
  const resetPasswords = process.argv.includes('--reset');
  connectDB()
    .then(() => ensureFoundersSeeded({ resetPasswords }))
    .then(() => {
      console.log('Founder accounts check complete.');
      return mongoose.disconnect();
    })
    .catch((err) => {
      console.error('Seed error:', err);
      process.exit(1);
    });
}
