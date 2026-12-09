import sharp from 'sharp';
import { ImageCache } from './image-cache';
import { normalizeImage, pickWidth } from './image-normalize';

describe('normalizeImage', () => {
  it('turns AVIF into WebP no wider than the requested size', async () => {
    const avif = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#00B7D5' } }).avif().toBuffer();
    const out = await normalizeImage(avif, 800);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('webp');
    expect([meta.width, meta.height]).toEqual([800, 600]);
  });

  it('keeps transparency and never enlarges small images', async () => {
    const png = await sharp({ create: { width: 120, height: 90, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const meta = await sharp(await normalizeImage(png, 400)).metadata();
    expect([meta.format, meta.width, meta.hasAlpha]).toEqual(['webp', 120, true]);
  });

  it('rejects bytes that are not an image', async () => {
    await expect(normalizeImage(Buffer.from('not an image'), 800)).rejects.toThrow();
  });
});

describe('pickWidth', () => {
  it('snaps to allowed widths and defaults to 800', () => {
    expect([pickWidth(undefined), pickWidth('abc'), pickWidth('150'), pickWidth('380'), pickWidth('5000')]).toEqual([800, 800, 160, 400, 800]);
  });
});

describe('ImageCache', () => {
  it('evicts the least recently used entries past its byte limit', () => {
    const c = new ImageCache(10);
    c.set('a', Buffer.alloc(4));
    c.set('b', Buffer.alloc(4));
    c.get('a');
    c.set('c', Buffer.alloc(4));
    expect([!!c.get('a'), !!c.get('b'), !!c.get('c'), c.size]).toEqual([true, false, true, 8]);
  });
});
