import { createHash } from 'node:crypto';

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
 * `v` changes when the source changes, so caches refresh.
 */
export function appImageUrl(kind: 'items' | 'shares', id: string, source: string | null): string | null {
  if (!source) return null;
  const v = createHash('sha256').update(source).digest('hex').slice(0, 10);
  return `${apiBaseUrl()}/v1/images/${kind}/${id}?v=${v}`;
}
