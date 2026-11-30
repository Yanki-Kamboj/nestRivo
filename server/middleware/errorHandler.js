module.exports.errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  let statusCode = err.statusCode;
  let message = err.message;
  if (err.code === 11000) {
    statusCode = 409;
    message = 'A record with these details already exists';
  } else if (err.name === 'ValidationError' || err.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid request data';
  } else if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
    statusCode = 500;
  }

  if (statusCode >= 500) {
    console.error(err);
    message = 'Internal Server Error';
  } else if (!err.isOperational && statusCode === 400) {
    message = 'Invalid request';
  }

  res.status(statusCode).json({ success: false, message });
};
