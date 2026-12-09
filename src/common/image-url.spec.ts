import { ownKey } from '../storage/storage.service';
import { apiBaseUrl, appImageUrl } from './image-url';

describe('image links for the app', () => {
  it('builds the API base from API_PUBLIC_URL, then the Railway domain', () => {
    expect(apiBaseUrl({ API_PUBLIC_URL: 'https://api.fifti.app/' })).toBe('https://api.fifti.app');
    expect(apiBaseUrl({ RAILWAY_PUBLIC_DOMAIN: 'fifti-api.up.railway.app' })).toBe('https://fifti-api.up.railway.app');
    expect(apiBaseUrl({ PORT: '4000' })).toBe('http://localhost:4000');
  });

  it('points at /v1/images with a version that follows the source', () => {
    const id = '0b5c5f2e-1a4c-4d8e-9d55-6a1c2b3d4e5f';
    const a = appImageUrl('items', id, 'https://cdn.example.com/a.jpg')!;
    expect(a).toMatch(new RegExp(`/v1/images/items/${id}\\?v=[0-9a-f]{10}$`));
    expect(appImageUrl('items', id, 'https://cdn.example.com/b.jpg')).not.toBe(a);
    expect(appImageUrl('items', id, null)).toBeNull();
  });

  it('recognises our own bucket links', () => {
    expect(ownKey('https://api.x/v1/files/uploads/2026/12/0b5c5f2e-1a4c-4d8e-9d55-6a1c2b3d4e5f.jpg')).toBe(
      'uploads/2026/12/0b5c5f2e-1a4c-4d8e-9d55-6a1c2b3d4e5f.jpg',
    );
    expect(ownKey('https://cdn.example.com/uploads/2026/12/x.jpg')).toBeNull();
  });
});
