import multer from 'multer';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors.js';

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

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

export function singleFile(field = 'file'): RequestHandler {
  const upload = memoryUpload.single(field);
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
