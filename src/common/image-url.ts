import { createHash } from 'node:crypto';

/** Bump when /v1/images changes what it serves (format, size), so cached copies are refreshed. */
const IMAGE_FORMAT_VERSION = 'webp-800-1';

/** Public base URL of this API (same rule as storage links). */
export function apiBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.API_PUBLIC_URL?.trim();
  const railway = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  const base = explicit || (railway ? `https://${railway}` : `http://localhost:${env.PORT ?? 3000}`);
  return base.replace(/\/$/, '');
}

/**
 * Image link for the app. Images always go through this API (`/v1/images/...`), so the app gets
 * https, CORS headers for Flutter web, and one host, whatever the source (bucket or another site).
 * Always WebP, at most 800 px; add `&w=160` or `&w=400` for thumbnails.
 * `v` changes when the source or the served format changes, so caches refresh.
 */
export function appImageUrl(kind: 'items' | 'shares', id: string, source: string | null): string | null {
  if (!source) return null;
  const v = createHash('sha256').update(`${IMAGE_FORMAT_VERSION}|${source}`).digest('hex').slice(0, 10);
  return `${apiBaseUrl()}/v1/images/${kind}/${id}?v=${v}`;
}
