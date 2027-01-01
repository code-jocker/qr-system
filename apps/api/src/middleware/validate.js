import { AppError } from '../utils/errors.js';

export function validateBody(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) return next(result.error);
    req.body = result.data;
    return next();
  };
}

export function validateQuery(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query ?? {});
    if (!result.success) return next(result.error);
    Object.defineProperty(req, 'validatedQuery', { value: result.data, configurable: true });
    return next();
  };
}

export function validateParams(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.params ?? {});
    if (!result.success) return next(result.error);
    Object.defineProperty(req, 'validatedParams', { value: result.data, configurable: true });
    return next();
  };
}

export function requireObjectIdParam(name = 'id') {
  return (req, _res, next) => {
    const value = req.params[name];
    if (!/^[a-f\d]{24}$/i.test(String(value || ''))) {
      return next(new AppError(400, 'BAD_ID', 'Malformed identifier'));
    }
    return next();
  };
}
