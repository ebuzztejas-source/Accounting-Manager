import { query, type Queryable } from '../db.js';

export type StorageProbe = () => Promise<void>;

export async function checkReadiness(
  executor: Queryable,
  storageProbe: StorageProbe,
): Promise<void> {
  await query('SELECT 1 AS ready', undefined, executor);
  await storageProbe();
}
