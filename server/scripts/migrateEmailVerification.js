const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');

async function migrateEmailVerification() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  await mongoose.connect(process.env.MONGODB_URI);

  const users = await User.collection.find({}, {
    projection: {
      _id: 1,
      emailVerified: 1,
      isEmailVerified: 1,
    },
  }).toArray();

  if (users.length === 0) {
    console.log('No user accounts required email-verification migration.');
    return;
  }

  const operations = users.map(user => {
    return {
      updateOne: {
        filter: { _id: user._id },
        update: {
          $set: { isEmailVerified: true, emailVerified: true },
          $unset: { emailVerificationToken: 1, emailVerificationTokenExpires: 1 },
        },
      },
    };
  });

  const result = await User.collection.bulkWrite(operations);
  console.log(`Migrated email verification compatibility for ${result.modifiedCount} legacy account(s).`);
  console.log('New registrations remain unverified until they complete verification.');
}

migrateEmailVerification()
  .catch(error => {
    console.error(`Email-verification migration failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
