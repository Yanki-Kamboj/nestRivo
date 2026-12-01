const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const connectDB = async () => {
  try {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE || 20),
      minPoolSize: 2,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });
    const topology = await conn.connection.db.admin().command({ hello: 1 });
    const supportsTransactions = Boolean(topology.setName || topology.msg === 'isdbgrid');
    if (!supportsTransactions && process.env.NODE_ENV === 'production') {
      throw new Error('Production MongoDB must be a replica set or sharded cluster to support booking transactions.');
    }
    if (!supportsTransactions) {
      console.warn('MongoDB is standalone; booking and availability mutations require replica-set support.');
    }
    console.log(`MongoDB connected: ${conn.connection.host}`);
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
    throw err;
  }
};

module.exports = connectDB;
