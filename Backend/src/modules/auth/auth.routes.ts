import express from 'express';
import rateLimit from 'express-rate-limit';
import { AppError } from '../../errors.js';
import { env } from '../../config/env.js';
import { authenticate } from './auth.middleware.js';
import {
  bootstrap,
  changePasswordController,
  loginController,
  logoutController,
  meController,
  refreshController,
} from './auth.controller.js';

export function createAuthRouter(): express.Router {
  const router = express.Router();
  const loginRateLimit = rateLimit({
    windowMs: 60_000,
    limit: env.loginRateLimitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(
        new AppError('RATE_LIMITED', 'Too many login attempts. Try again in one minute.', {
          layer: 'auth',
        }),
      );
    },
  });
  router.post('/auth/bootstrap', bootstrap);
  router.post('/auth/login', loginRateLimit, loginController);
  router.post('/auth/refresh', refreshController);
  router.post('/auth/logout', logoutController);
  router.get('/auth/me', authenticate, meController);
  router.post('/auth/change-password', authenticate, changePasswordController);
  return router;
}
