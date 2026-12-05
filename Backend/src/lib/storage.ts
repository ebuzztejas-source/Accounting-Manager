import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { AppError } from '../errors.js';

export interface StorageDriver {
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  presignPut(key: string, mime: string, maxBytes: number, ttlSeconds: number): Promise<string>;
  presignGet(key: string, ttlSeconds: number): Promise<string>;
  head(key: string): Promise<{ size: number; mime: string | null }>;
  delete(key: string): Promise<void>;
}

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

export function storageKeyFor(
  companyId: string,
  mime: string,
  now = new Date(),
): { key: string; ext: string } {
  const ext = EXTENSIONS[mime];
  if (!ext) {
    throw new AppError('VALIDATION_ERROR', 'The file type is not supported.', {
      layer: 'route/validation',
    });
  }
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return { key: `${companyId}/${yyyy}/${mm}/${randomUUID()}.${ext}`, ext };
}

class S3Storage implements StorageDriver {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor() {
    if (
      !env.storageEndpoint ||
      !env.storageRegion ||
      !env.storageBucket ||
      !env.storageAccessKey ||
      !env.storageSecretKey
    ) {
      throw new AppError('INTERNAL', 'Object storage is not configured.', {
        layer: 'infrastructure',
      });
    }
    this.bucket = env.storageBucket;
    this.client = new S3Client({
      endpoint: env.storageEndpoint,
      region: env.storageRegion,
      credentials: {
        accessKeyId: env.storageAccessKey,
        secretAccessKey: env.storageSecretKey,
      },
      forcePathStyle: env.storageForcePathStyle,
    });
  }

  async put(key: string, body: Buffer, mime: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: mime }),
    );
  }

  async get(key: string): Promise<Buffer> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!result.Body) {
      throw new AppError('NOT_FOUND', 'The stored object was not found.', {
        layer: 'repository/SQL',
      });
    }
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async presignPut(
    key: string,
    mime: string,
    _maxBytes: number,
    ttlSeconds: number,
  ): Promise<string> {
    void _maxBytes;
    return getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: mime }),
      { expiresIn: ttlSeconds },
    );
  }

  async presignGet(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: ttlSeconds },
    );
  }

  async head(key: string): Promise<{ size: number; mime: string | null }> {
    const result = await this.client.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    return { size: result.ContentLength ?? 0, mime: result.ContentType ?? null };
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export class MemoryStorage implements StorageDriver {
  readonly objects = new Map<string, { body: Buffer; mime: string }>();

  async put(key: string, body: Buffer, mime: string): Promise<void> {
    this.objects.set(key, { body: Buffer.from(body), mime });
  }

  async get(key: string): Promise<Buffer> {
    const object = this.objects.get(key);
    if (!object) {
      throw new AppError('NOT_FOUND', 'The stored object was not found.', {
        layer: 'repository/SQL',
      });
    }
    return Buffer.from(object.body);
  }

  async presignPut(key: string, mime: string, _maxBytes: number, ttlSeconds: number) {
    return `memory://put/${key}?mime=${encodeURIComponent(mime)}&ttl=${ttlSeconds}`;
  }

  async presignGet(key: string, ttlSeconds: number) {
    return `memory://get/${key}?ttl=${ttlSeconds}`;
  }

  async head(key: string) {
    const object = this.objects.get(key);
    if (!object) {
      throw new AppError('NOT_FOUND', 'The stored object was not found.', {
        layer: 'repository/SQL',
      });
    }
    return { size: object.body.length, mime: object.mime };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

let memoryInstance: MemoryStorage | undefined;
let s3Instance: S3Storage | undefined;

export function getStorage(): StorageDriver {
  if (env.storageDriver === 'memory') {
    memoryInstance ??= new MemoryStorage();
    return memoryInstance;
  }
  s3Instance ??= new S3Storage();
  return s3Instance;
}

export function resetStorageForTests(): void {
  memoryInstance = undefined;
  s3Instance = undefined;
}
