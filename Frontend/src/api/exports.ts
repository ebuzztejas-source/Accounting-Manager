import { apiRequest } from './client';
import { mockDelay, throwNotFound } from './mock/helpers';
import { mockDb } from './mock/store';
import type { ExportJob } from './types';

export async function listExports(companyId: string): Promise<ExportJob[]> {
  const res = await apiRequest<ExportJob[]>({
    method: 'GET',
    url: `/api/v1/exports?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.exports.filter((e) => e.companyId === companyId) };
    },
  });
  return res.data;
}

export async function createExportJob(
  companyId: string,
  title: string,
  format: 'xlsx' | 'pdf' | 'csv',
  reportType: string
): Promise<ExportJob> {
  const res = await apiRequest<ExportJob>({
    method: 'POST',
    url: '/api/v1/exports',
    body: { title, format, reportType },
    mockHandler: async () => {
      await mockDelay();
      const job: ExportJob = {
        id: `expj-${Date.now()}`,
        companyId,
        title,
        format,
        reportType,
        createdAt: new Date().toISOString(),
        createdBy: 'Current User',
        status: 'done',
        progress: 100,
        fileSize: '196 KB',
      };
      mockDb.exports.unshift(job);
      return { data: job };
    },
  });
  return res.data;
}

export async function retryExportJob(id: string): Promise<ExportJob> {
  const res = await apiRequest<ExportJob>({
    method: 'POST',
    url: `/api/v1/exports/${id}/retry`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const job = mockDb.exports.find((e) => e.id === id);
      if (!job) throwNotFound('ExportJob', id, requestId);
      job.status = 'done';
      job.progress = 100;
      job.fileSize = '318 KB';
      job.errorMessage = undefined;
      return { data: { ...job } };
    },
  });
  return res.data;
}
