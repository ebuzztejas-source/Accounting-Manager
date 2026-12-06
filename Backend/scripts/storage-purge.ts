/**
 * storage-purge.ts — delete ALL objects in the configured S3/R2 bucket.
 *
 * E2E runs and manual testing upload attachments (receipts, PDFs) and backup
 * snapshots to object storage. Truncating the DB does NOT remove those files —
 * this script does.
 *
 * Usage:  npx tsx scripts/storage-purge.ts --confirm-purge
 * Env:    STORAGE_* from .env (same as the app).
 */
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { env } from '../src/config/env.js';

if (!process.argv.includes('--confirm-purge')) {
  console.error(
    'Refusing to run: this deletes EVERY object in the bucket.\n' +
      'To proceed: npx tsx scripts/storage-purge.ts --confirm-purge',
  );
  process.exit(1);
}

if (
  !env.storageEndpoint ||
  !env.storageRegion ||
  !env.storageBucket ||
  !env.storageAccessKey ||
  !env.storageSecretKey
) {
  console.error('STORAGE_* env vars are not fully configured.');
  process.exit(1);
}

const client = new S3Client({
  region: env.storageRegion,
  endpoint: env.storageEndpoint,
  forcePathStyle: env.storageForcePathStyle,
  credentials: {
    accessKeyId: env.storageAccessKey,
    secretAccessKey: env.storageSecretKey,
  },
});

const bucket = env.storageBucket;

async function main(): Promise<void> {
  let deleted = 0;
  let token: string | undefined;

  for (;;) {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    const objects = (page.Contents ?? [])
      .map((o) => o.Key)
      .filter((k): k is string => Boolean(k));
    if (objects.length === 0) break;
    // DeleteObjects accepts max 1000 keys per call.
    for (let i = 0; i < objects.length; i += 1000) {
      const chunk = objects.slice(i, i + 1000);
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      deleted += chunk.length;
    }
    console.log(`deleted ${deleted} objects so far…`);
    token = page.NextContinuationToken;
    if (!token) break;
  }

  console.log(`Done. ${deleted} objects deleted from bucket "${bucket}".`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
