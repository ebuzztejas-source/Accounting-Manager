import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import { query } from '../../db.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createCompany,
  getCompany,
  getCompanyImage,
  getSettings,
  listMyCompanies,
  patchCompany,
  patchSettings,
  setLockDate,
  uploadCompanyLetterhead,
  uploadCompanyLogo,
  type UploadedFile,
} from './companies.service.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function metadata(req: Request, actorUserId: string): RequestMetadata & { actorUserId: string } {
  return {
    actorUserId,
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function requireUserId(req: Request): string {
  const userId = req.auth?.userId;
  if (!userId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return userId;
}

function requireCompanyId(req: Request): string {
  const companyId = req.auth?.companyId;
  if (!companyId) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return companyId;
}

function uploadedFile(req: Request): UploadedFile | undefined {
  const file = (req as Request & { file?: { buffer: Buffer; mimetype: string; size: number } })
    .file;
  if (!file) return undefined;
  return { buffer: file.buffer, mimetype: file.mimetype, size: file.size };
}

export const listCompaniesController = asyncHandler(async (req, res) => {
  const companies = await listMyCompanies(requireUserId(req));
  res.json({ data: companies, meta: {} });
});

export const createCompanyController = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const body = requestBody(req);
  const user = await query<{ isSuperAdmin: boolean }>(
    'SELECT is_super_admin AS "isSuperAdmin" FROM users WHERE id = $1',
    [userId],
  );
  const isSuperAdmin = user.rows[0]?.isSuperAdmin === true;
  if (!isSuperAdmin) {
    const memberships = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM company_users
        WHERE user_id = $1 AND is_active = TRUE`,
      [userId],
    );
    const ownerShip = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM company_users
        WHERE user_id = $1 AND role = 'owner' AND is_active = TRUE`,
      [userId],
    );
    const memberCount = memberships.rows[0]?.count ?? 0;
    const ownerCount = ownerShip.rows[0]?.count ?? 0;
    // First-run bootstrap: a user with no company at all may create the first
    // one (they become its owner). Afterwards only owners/super-admins can.
    if (memberCount > 0 && ownerCount === 0) {
      throw new AppError('FORBIDDEN', 'Only an owner or super admin can create a company.', {
        layer: 'auth',
      });
    }
  }
  const company = await createCompany(userId, body, metadata(req, userId));
  res.status(201).json({ data: company, meta: {} });
});

export const getCompanyController = asyncHandler(async (req, res) => {
  const company = await getCompany(req.params.id ?? '');
  res.json({ data: company, meta: {} });
});

export const patchCompanyController = asyncHandler(async (req, res) => {
  const company = await patchCompany(
    req.params.id ?? '',
    requestBody(req),
    metadata(req, requireUserId(req)),
  );
  res.json({ data: company, meta: {} });
});

export const lockDateController = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const company = await setLockDate(
    req.params.id ?? '',
    typeof body.lockDate === 'string' ? body.lockDate : '',
    typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null,
    metadata(req, requireUserId(req)),
  );
  res.json({ data: company, meta: {} });
});

export const uploadLogoController = asyncHandler(async (req, res) => {
  const company = await uploadCompanyLogo(req.params.id ?? '', uploadedFile(req));
  res.json({ data: company, meta: {} });
});

export const uploadLetterheadController = asyncHandler(async (req, res) => {
  const company = await uploadCompanyLetterhead(req.params.id ?? '', uploadedFile(req));
  res.json({ data: company, meta: {} });
});

export const getCompanyImageController = asyncHandler(async (req, res) => {
  const kind = req.params.kind === 'letterhead' ? 'letterhead' : 'logo';
  const image = await getCompanyImage(req.params.id ?? '', kind);
  if (!image) {
    throw new AppError('NOT_FOUND', 'The company image was not found.', { layer: 'repository/SQL' });
  }
  res.type(image.mime).send(image.body);
});

export const getSettingsController = asyncHandler(async (req, res) => {
  const settings = await getSettings(requireCompanyId(req));
  res.json({ data: settings, meta: {} });
});

export const patchSettingsController = asyncHandler(async (req, res) => {
  const settings = await patchSettings(
    requireCompanyId(req),
    requestBody(req),
    metadata(req, requireUserId(req)),
  );
  res.json({ data: settings, meta: {} });
});
