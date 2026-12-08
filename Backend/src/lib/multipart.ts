import multer from 'multer';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors.js';

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const uploads = new Map<number, multer.Multer>();

function uploaderFor(maxBytes: number): multer.Multer {
  const cached = uploads.get(maxBytes);
  if (cached) return cached;
  const instance = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1 },
  });
  uploads.set(maxBytes, instance);
  return instance;
}

function mapMulterError(error: unknown): AppError {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return new AppError('VALIDATION_ERROR', 'The file exceeds the maximum size.', {
        layer: 'route/validation',
      });
    }
    return new AppError('VALIDATION_ERROR', 'The upload request is invalid.', {
      layer: 'route/validation',
    });
  }
  return new AppError('VALIDATION_ERROR', 'The upload request is invalid.', {
    layer: 'route/validation',
  });
}

export function singleFile(field = 'file', maxBytes = DEFAULT_MAX_BYTES): RequestHandler {
  const upload = uploaderFor(maxBytes).single(field);
  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (error: unknown) => {
      if (error) {
        next(mapMulterError(error));
        return;
      }
      next();
    });
  };
}
