const Property = require('../models/Property');

const acquirePropertyBookingLock = (propertyId, session, hostId) => {
  const filter = { _id: propertyId };
  if (hostId) filter.host = hostId;

  return Property.findOneAndUpdate(
    filter,
    { $inc: { bookingLockVersion: 1 } },
    { new: true, session, runValidators: true },
  );
};

module.exports = acquirePropertyBookingLock;
