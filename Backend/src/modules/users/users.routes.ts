import express from 'express';
import { requireCompany, requirePermission } from '../../auth.js';
import {
  createUserController,
  getUsersController,
  patchUserController,
} from './users.controller.js';
import { authenticate } from '../auth/auth.middleware.js';
import type { Queryable } from '../../db.js';

export function createUsersRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/users',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_users'),
    getUsersController,
  );
  router.post(
    '/users',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_users'),
    createUserController,
  );
  router.patch(
    '/users/:userId',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_users'),
    patchUserController,
  );
  return router;
}
