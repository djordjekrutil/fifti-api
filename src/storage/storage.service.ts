import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../common/errors';
import { AppConfig } from '../config/config.module';

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
};
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const PRESIGN_SECONDS = 600;

/** S3-compatible object storage (MinIO locally, R2/S3/Railway buckets in production). Optional. */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private client?: S3Client;

  constructor(private readonly config: AppConfig) {}

  get enabled(): boolean {
    return this.config.storageEnabled;
  }

  private s3(): S3Client {
    if (!this.enabled) throw new AppError('STORAGE_NOT_CONFIGURED', 'File storage is not configured.');
    this.client ??= new S3Client({
      region: this.config.get('S3_REGION'),
      endpoint: this.config.get('S3_ENDPOINT'),
      forcePathStyle: this.config.get('S3_FORCE_PATH_STYLE'),
      credentials: {
        accessKeyId: this.config.get('S3_ACCESS_KEY_ID')!,
        secretAccessKey: this.config.get('S3_SECRET_ACCESS_KEY')!,
      },
    });
    return this.client;
  }

  private newKey(contentType: string): string {
    const d = new Date();
    const month = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    return `uploads/${month}/${randomUUID()}.${EXT[contentType] ?? 'bin'}`;
  }

  /**
   * Public bucket (S3_PUBLIC_URL set): direct link. Private bucket (Railway buckets are private):
   * a stable link to this API, which redirects to a short-lived presigned URL.
   */
  publicUrl(key: string): string {
    const direct = this.config.get('S3_PUBLIC_URL');
    if (direct) return `${direct.replace(/\/$/, '')}/${key}`;
    const railway = this.config.get('RAILWAY_PUBLIC_DOMAIN');
    const api = this.config.get('API_PUBLIC_URL') ?? (railway ? `https://${railway}` : `http://localhost:${this.config.get('PORT')}`);
    return `${api.replace(/\/$/, '')}/v1/files/${key}`;
  }

  /** Presigned GET for a stored object (used by the /v1/files redirect). */
  async presignDownload(key: string): Promise<string> {
    if (!/^uploads\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z]{3,4}$/.test(key)) throw new AppError('NOT_FOUND', 'File not found.');
    return getSignedUrl(this.s3(), new GetObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: key }), {
      expiresIn: 3600,
    });
  }

  async presignUpload(contentType: string) {
    const key = this.newKey(contentType);
    const uploadUrl = await getSignedUrl(
      this.s3(),
      new PutObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: key, ContentType: contentType }),
      { expiresIn: PRESIGN_SECONDS },
    );
    return { uploadUrl, publicUrl: this.publicUrl(key), expiresIn: PRESIGN_SECONDS };
  }

  /** Copies a remote image into our bucket. Returns null (and logs) when it cannot. */
  async copyRemoteImage(url: string): Promise<string | null> {
    if (!this.enabled || !isPublicHttpUrl(url)) return null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
      if (!res.ok || !EXT[type]) return null;
      if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null;
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length === 0 || body.length > MAX_IMAGE_BYTES) return null;
      const key = this.newKey(type);
      await this.s3().send(
        new PutObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: key, ContentType: type, Body: body }),
      );
      return this.publicUrl(key);
    } catch (err) {
      this.logger.warn(`Could not copy image ${url}: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Loads an image for the app: from our bucket when the link is one of ours, otherwise from the
   * public web (SSRF-guarded on every redirect hop). Returns null when it is missing or not an image.
   */
  async loadImage(source: string): Promise<{ contentType: string; body: Buffer } | null> {
    const key = ownKey(source);
    if (key) {
      if (!this.enabled) return null;
      try {
        const obj = await this.s3().send(new GetObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: key }));
        const type = (obj.ContentType ?? '').split(';')[0].trim();
        const body = obj.Body ? Buffer.from(await obj.Body.transformToByteArray()) : null;
        return body && EXT[type] ? { contentType: type, body } : null;
      } catch (err) {
        this.logger.warn(`Could not read ${key}: ${(err as Error).message}`);
        return null;
      }
    }
    return this.fetchRemoteImage(source);
  }

  private async fetchRemoteImage(url: string): Promise<{ contentType: string; body: Buffer } | null> {
    let current = url;
    try {
      for (let hop = 0; hop < 4; hop++) {
        if (!isPublicHttpUrl(current)) return null;
        const res = await fetch(current, {
          signal: AbortSignal.timeout(15_000),
          redirect: 'manual',
          headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
        });
        if (res.status >= 300 && res.status < 400) {
          const next = res.headers.get('location');
          if (!next) return null;
          current = new URL(next, current).toString();
          continue;
        }
        const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
        if (!res.ok || !EXT[type]) return null;
        if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null;
        const body = Buffer.from(await res.arrayBuffer());
        return body.length > 0 && body.length <= MAX_IMAGE_BYTES ? { contentType: type, body } : null;
      }
      return null;
    } catch (err) {
      this.logger.warn(`Could not load image ${url}: ${(err as Error).message}`);
      return null;
    }
  }

  /** Used by the health check when storage is configured. */
  async ping(): Promise<void> {
    await this.s3()
      .send(new GetObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: '__healthcheck__' }))
      .catch((err: { name?: string }) => {
        if (err.name !== 'NoSuchKey') throw err;
      });
  }
}

const OWN_KEY = /\/v1\/files\/(uploads\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z]{3,4})(?:\?.*)?$/;

/** Bucket key when the link points at this API's /v1/files route, else null. */
export function ownKey(source: string): string | null {
  return OWN_KEY.exec(source)?.[1] ?? null;
}

/** Only plain public http(s) URLs; never internal hosts (the URLs come from web research). */
export function isPublicHttpUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  if (u.username || u.password || (u.port && !['80', '443'].includes(u.port))) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return false;
  if (!host.includes('.') || host.includes(':')) return false; // single-label names and IPv6 literals
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) {
      return false;
    }
  }
  return true;
}
