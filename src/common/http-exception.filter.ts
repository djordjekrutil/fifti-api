import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';
import { ZodSerializationException, ZodValidationException } from 'nestjs-zod';
import { Prisma } from '../../generated/prisma/client';
import { AppError, ERROR_STATUS, ErrorCode } from './errors';

interface ErrorBody {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
}

/** Renders every error as `{ error: { code, message, details? } }` and never leaks internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toBody(exception);
    if (status >= 500 && !(exception instanceof AppError)) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    if (res.headersSent) return;
    res.status(status).json(body);
  }

  private toBody(exception: unknown): { status: number; body: ErrorBody } {
    const make = (code: ErrorCode, message: string, details?: Record<string, unknown>) => ({
      status: ERROR_STATUS[code],
      body: { error: { code, message, ...(details ? { details } : {}) } },
    });

    if (exception instanceof AppError) {
      return make(exception.code, exception.message, exception.details);
    }
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError() as { issues?: { path: PropertyKey[]; message: string; code: string }[] };
      const issues = (zodError.issues ?? []).map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.message,
        code: i.code,
      }));
      return make('VALIDATION_FAILED', 'Validation failed.', { issues });
    }
    if (exception instanceof ZodSerializationException) {
      this.logger.error(`Response did not match its schema: ${String(exception.getZodError())}`);
      return make('INTERNAL', 'Internal error.');
    }
    if (exception instanceof ThrottlerException) {
      return make('RATE_LIMITED', 'Too many requests.');
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2025') return make('NOT_FOUND', 'Resource not found.');
      if (exception.code === 'P2002') return make('CONFLICT', 'Conflicting change, try again.');
      return make('INTERNAL', 'Internal error.');
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const byStatus: Record<number, ErrorCode> = {
        400: 'VALIDATION_FAILED',
        401: 'UNAUTHENTICATED',
        403: 'FORBIDDEN',
        404: 'NOT_FOUND',
        409: 'CONFLICT',
        413: 'PAYLOAD_TOO_LARGE',
        429: 'RATE_LIMITED',
      };
      const code = byStatus[status];
      if (code) return make(code, status === 404 ? 'Route not found.' : exception.message);
      if (status < 500) return { status, body: { error: { code: 'VALIDATION_FAILED', message: exception.message } } };
    }
    return make('INTERNAL', 'Internal error.');
  }
}
