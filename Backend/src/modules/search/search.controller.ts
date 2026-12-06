import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { globalSearch, parseSearchQuery } from './search.service.js';

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const globalSearchController = asyncHandler(async (req, res) => {
  const filters = parseSearchQuery(req.query as Record<string, unknown>, req.auth?.role);
  const result = await globalSearch(companyId(req), filters);
  res.json({ data: result });
});
