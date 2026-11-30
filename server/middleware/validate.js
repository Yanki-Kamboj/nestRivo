const { AppError } = require('../utils/AppError');

module.exports = schema => (req, res, next) => {
  const result = schema.safeParse(req.body);

  if (!result.success) {
    const message = result.error.issues.map(issue => issue.message).join(', ');
    return next(new AppError(message, 400));
  }

  req.body = result.data;
  next();
};

module.exports.query = schema => (req, res, next) => {
  const result = schema.safeParse(req.query);

  if (!result.success) {
    const message = result.error.issues.map(issue => issue.message).join(', ');
    return next(new AppError(message, 400));
  }

  req.validatedQuery = result.data;
  next();
};
