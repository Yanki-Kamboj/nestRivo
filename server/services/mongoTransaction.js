const mongoose = require('mongoose');
const { AppError } = require('../utils/AppError');

const transactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
};

const withMongoTransaction = async callback => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await callback(session);
    }, transactionOptions);
    return result;
  } catch (error) {
    if (
      error.code === 20
      || (error.codeName === 'IllegalOperation' && /transaction numbers.*replica set|replica set.*transaction numbers/i.test(error.message))
    ) {
      throw new AppError('This operation requires MongoDB replica-set or sharded-cluster support.', 503);
    }
    throw error;
  } finally {
    await session.endSession();
  }
};

module.exports = withMongoTransaction;
