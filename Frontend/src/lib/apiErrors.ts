import { ApiClientError } from '../api/client';

interface FriendlyRule {
  match: string[];
  title: string;
  message: string;
  nextStep?: string;
}

const RULES: FriendlyRule[] = [
  {
    match: ['PERIOD_LOCKED'],
    title: 'Posting blocked by period lock',
    message: 'This document date falls on or before the company lock date, so it cannot be posted or modified.',
    nextStep: 'Ask an owner to move the lock date in Company Settings, or use a later document date.',
  },
  {
    match: ['RECEIPT_REQUIRED'],
    title: 'Receipt required',
    message: 'A receipt attachment is required before this document can be posted.',
    nextStep: 'Upload the receipt photo or PDF, then post again.',
  },
  {
    match: ['DUPLICATE_BILL'],
    title: 'Possible duplicate supplier bill',
    message: 'A bill with the same supplier and number already exists.',
    nextStep: 'Open the existing bill instead of creating a new one.',
  },
  {
    match: ['UNBALANCED'],
    title: 'Journal does not balance',
    message: 'Total debits and credits differ, so the document cannot be saved.',
    nextStep: 'Check line amounts and tax rates, then try again.',
  },
  {
    match: ['VALIDATION_ERROR'],
    title: 'Validation failed',
    message: 'Some fields need attention before saving.',
  },
  {
    match: ['CONFLICT'],
    title: 'Conflict',
    message: 'The record changed or cannot be deleted in its current state.',
    nextStep: 'Refresh and try again, or deactivate instead of deleting.',
  },
  {
    match: ['FORBIDDEN'],
    title: 'Permission denied',
    message: 'Your role does not allow this action.',
  },
  {
    match: ['NOT_FOUND'],
    title: 'Not found',
    message: 'The record does not exist or belongs to another company.',
  },
];

export interface FriendlyError {
  title: string;
  message: string;
  nextStep?: string;
  code: string;
  requestId: string | null;
  status: number;
  fieldErrors?: Record<string, string>;
}

/** Map an ApiClientError (or anything) to a user-friendly business-rule message. */
export function friendlyApiError(err: unknown): FriendlyError {
  if (err instanceof ApiClientError) {
    const code = err.payload.code;
    const rule = RULES.find((r) => r.match.includes(code));
    const details = err.payload.details as { fields?: Record<string, string> } | undefined;
    return {
      title: rule?.title ?? 'Request failed',
      message: rule?.message ?? err.payload.message,
      nextStep: rule?.nextStep,
      code,
      requestId: err.payload.requestId ?? null,
      status: err.status,
      fieldErrors: details?.fields,
    };
  }
  return {
    title: 'Unexpected error',
    message: err instanceof Error ? err.message : 'Something went wrong',
    code: 'UNKNOWN',
    requestId: null,
    status: 0,
  };
}
