const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const models = [
  require('../models/User'),
  require('../models/Property'),
  require('../models/Booking'),
  require('../models/Review'),
  require('../models/Wishlist'),
  require('../models/Conversation'),
  require('../models/Message'),
  require('../models/Notification'),
  require('../models/HostBlockedDate'),
  require('../models/Payment'),
  require('../models/PlatformSettings'),
  require('../models/ActivityLog'),
];

const MONGO_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/nestrivo_check';

const checkModels = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('Connected to MongoDB');
    for (const model of models) {
      await model.createIndexes();
      console.log(`Indexes verified for ${model.modelName}`);
    }
    console.log('All model indexes verified successfully');
  } finally {
    await mongoose.disconnect();
  }
};

checkModels().catch(err => {
  console.error('Error verifying model indexes:', err.message);
  process.exitCode = 1;
});
