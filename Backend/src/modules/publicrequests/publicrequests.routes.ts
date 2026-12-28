import express from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import { userRateLimit } from '../auth/auth.middleware.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  getRequestContext,
  submitPublicRequirement,
} from './publicrequests.service.js';

// Public endpoints: no auth, token in the query string identifies the company.
// Generous but bounded — a pinned link should see light traffic.
const limiter = userRateLimit(30);

function token(req: express.Request): string {
  const value = req.query.t;
  return typeof value === 'string' ? value.trim() : '';
}

function metadata(req: express.Request): RequestMetadata {
  return {
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function requestBody(req: express.Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

export function createPublicRequestsRouter(): express.Router {
  const router = express.Router();

  router.get(
    '/public/request-context',
    limiter,
    asyncHandler(async (req, res) => {
      const context = await getRequestContext(token(req));
      res.json({ data: context, meta: {} });
    }),
  );

  router.post(
    '/public/cash-requirements',
    limiter,
    asyncHandler(async (req, res) => {
      const body = requestBody(req);
      const requirement = await submitPublicRequirement(
        token(req),
        {
          amount: body.amount,
          purpose: body.purpose,
          requesterName: body.requesterName,
          projectId: body.projectId,
          siteId: body.siteId,
        },
        metadata(req),
      );
      res.status(201).json({ data: requirement, meta: {} });
    }),
  );

  return router;
}
