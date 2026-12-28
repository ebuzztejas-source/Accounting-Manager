import { AppError } from '../../errors.js';
import { query, withTx } from '../../db.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  money,
  nextDocNumber,
  optionalText,
  optionalUuid,
  round2,
} from '../sales/common.js';
import {
  getRequirement,
  type CashRequirementView,
} from '../cashrequirements/cashrequirements.service.js';
import { memberIdsByRole, notifyUsers } from '../notifications/notifications.service.js';
import { logger } from '../../logger.js';

interface CompanyRef {
  id: string;
  name: string;
}

const tokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveCompany(token: string): Promise<CompanyRef> {
  if (!tokenPattern.test(token)) {
    throw new AppError('NOT_FOUND', 'This request link is not valid.', {
      layer: 'route/validation',
    });
  }
  const result = await query<CompanyRef>(
    `SELECT id, name FROM companies WHERE request_token = $1 AND is_active`,
    [token],
  );
  const company = result.rows[0];
  if (!company) {
    throw new AppError('NOT_FOUND', 'This request link is not valid.', {
      layer: 'repository/SQL',
    });
  }
  return company;
}

export interface RequestContext {
  companyName: string;
  projects: { id: string; name: string }[];
  sites: { id: string; name: string; projectId: string }[];
}

export async function getRequestContext(token: string): Promise<RequestContext> {
  const company = await resolveCompany(token);
  const [projects, sites] = await Promise.all([
    query<{ id: string; name: string }>(
      `SELECT id, name FROM projects
        WHERE company_id = $1 AND status = 'active' ORDER BY name`,
      [company.id],
    ),
    query<{ id: string; name: string; projectId: string }>(
      `SELECT id, name, project_id AS "projectId" FROM sites
        WHERE company_id = $1 AND is_active ORDER BY name`,
      [company.id],
    ),
  ]);
  return {
    companyName: company.name,
    projects: projects.rows,
    sites: sites.rows,
  };
}

export interface SubmitRequirementInput {
  amount: unknown;
  purpose: unknown;
  requesterName?: unknown;
  projectId?: unknown;
  siteId?: unknown;
}

async function assertBelongsToCompany(
  table: 'projects' | 'sites',
  companyId: string,
  id: string,
): Promise<void> {
  const result = await query<{ id: string }>(
    `SELECT id FROM ${table} WHERE id = $1 AND company_id = $2`,
    [id, companyId],
  );
  if (!result.rows[0]) {
    throw new AppError('VALIDATION_ERROR', `The selected ${table.slice(0, -1)} is not valid.`, {
      layer: 'service',
    });
  }
}

export async function submitPublicRequirement(
  token: string,
  input: SubmitRequirementInput,
  metadata: RequestMetadata,
): Promise<CashRequirementView> {
  const company = await resolveCompany(token);

  const amount = round2(money(input.amount, 'amount'));
  const purpose = optionalText(input.purpose, 'purpose', 500);
  if (!purpose) {
    throw new AppError('VALIDATION_ERROR', 'purpose is required.', {
      layer: 'route/validation',
    });
  }
  const requesterName = optionalText(input.requesterName, 'requesterName', 120);
  const projectId = optionalUuid(input.projectId, 'projectId');
  const siteId = optionalUuid(input.siteId, 'siteId');

  if (projectId) await assertBelongsToCompany('projects', company.id, projectId);
  if (siteId) {
    await assertBelongsToCompany('sites', company.id, siteId);
    if (projectId) {
      const site = await query<{ project_id: string }>(
        'SELECT project_id FROM sites WHERE id = $1',
        [siteId],
      );
      if (site.rows[0] && site.rows[0].project_id !== projectId) {
        throw new AppError('VALIDATION_ERROR', 'The selected site does not belong to that project.', {
          layer: 'service',
        });
      }
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const created = await withTx({ requestId: metadata.requestId }, async (client) => {
    const no = await nextDocNumber(client, company.id, 'cash_requirement', 'CR', today);
    const inserted = await query<{ id: string }>(
      `INSERT INTO cash_requirements
         (company_id, requirement_no, amount, purpose, project_id, site_id,
          requester_name, status, source, raw_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', 'link', $8)
       RETURNING id`,
      [
        company.id,
        no,
        amount,
        purpose,
        projectId,
        siteId,
        requesterName,
        `Public request link — ${requesterName ?? 'anonymous'}`,
      ],
      client,
    );
    return { no, id: inserted.rows[0]!.id };
  });

  void notifyApprovers(company.id, created.id, created.no, amount, purpose, requesterName).catch(
    (error) => logger.warn({ err: error }, 'cash requirement notification failed'),
  );

  return getRequirement(company.id, created.id);
}

async function notifyApprovers(
  companyId: string,
  requirementId: string,
  requirementNo: string,
  amount: string,
  purpose: string,
  requesterName: string | null,
): Promise<void> {
  const approvers = await memberIdsByRole(companyId, ['owner', 'accountant']);
  if (approvers.length === 0) return;
  await notifyUsers({
    companyId,
    userIds: approvers,
    type: 'cash_requirement_submitted',
    title: `Cash request ${requirementNo} needs approval`,
    body:
      `TZS ${amount} — ${purpose}` +
      (requesterName ? ` — requested by ${requesterName}` : ''),
    link: '/cash-requirements',
    entityType: 'cash_requirement',
    entityId: requirementId,
  });
}
