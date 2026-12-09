import sharp from 'sharp';

/** Widths the app may ask for with ?w=. Anything else snaps to the nearest one. */
export const IMAGE_WIDTHS = [160, 400, 800] as const;
export const DEFAULT_IMAGE_WIDTH = 800;

export function pickWidth(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_IMAGE_WIDTH;
  return IMAGE_WIDTHS.reduce((best, w) => (Math.abs(w - n) < Math.abs(best - n) ? w : best), DEFAULT_IMAGE_WIDTH);
}

/**
 * Every image the app gets is WebP, at most `width` px on its longer side, with EXIF rotation
 * applied. Sources may be AVIF, HEIC, PNG…; Flutter on Android/iOS cannot decode AVIF.
 */
export async function normalizeImage(input: Buffer, width: number): Promise<Buffer> {
  return sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}
