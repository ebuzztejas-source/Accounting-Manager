import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { env } from '../src/config/env.js';
import { query, closePool } from '../src/db.js';
import { getStorage } from '../src/lib/storage.js';

// 1. Collect file keys still referenced by backup_runs.
const runs = await query<{ fileKey: string | null }>(
  `SELECT file_key AS "fileKey" FROM backup_runs WHERE file_key IS NOT NULL`,
);
const keys = new Set(runs.rows.map((r) => r.fileKey!).filter(Boolean));
console.log(`backup_runs rows reference ${keys.size} stored files`);

// 2. Also sweep the whole backups/ prefix for orphans (purged companies etc.).
if (env.storageDriver === 's3' && env.storageBucket) {
  const client = new S3Client({
    endpoint: env.storageEndpoint,
    region: env.storageRegion,
    credentials: {
      accessKeyId: env.storageAccessKey!,
      secretAccessKey: env.storageSecretKey!,
    },
    forcePathStyle: env.storageForcePathStyle,
  });
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: env.storageBucket,
        Prefix: 'backups/',
        ContinuationToken: token,
      }),
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key) keys.add(obj.Key);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}
console.log(`total objects under backups/: ${keys.size}`);

// 3. Delete storage objects (S3 delete is idempotent for missing keys).
const storage = getStorage();
let deleted = 0;
let failed = 0;
for (const key of keys) {
  try {
    await storage.delete(key);
    deleted += 1;
  } catch (err) {
    failed += 1;
    console.warn('delete failed', key, err instanceof Error ? err.message : err);
  }
}
console.log(`storage: ${deleted} deleted, ${failed} failed`);

// 4. Delete all backup run records.
const del = await query(`DELETE FROM backup_runs`);
console.log(`backup_runs rows deleted: ${del.rowCount ?? 'unknown'}`);

await closePool();
process.exit(0);
