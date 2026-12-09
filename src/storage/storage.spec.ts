import { isPublicHttpUrl } from './storage.service';

describe('isPublicHttpUrl', () => {
  it.each([
    ['https://wolt.com/img/cezar.jpg', true],
    ['http://example.rs/a.png', true],
    ['ftp://example.com/a.png', false],
    ['http://localhost/a.png', false],
    ['http://127.0.0.1/a.png', false],
    ['http://169.254.169.254/latest/meta-data', false],
    ['http://10.0.0.5/a.png', false],
    ['http://192.168.1.1/a.png', false],
    ['http://postgres.railway.internal/a', false],
    ['http://[::1]/a', false],
    ['http://intranet/a', false],
    ['https://user:pw@example.com/a', false],
    ['https://example.com:8080/a', false],
    ['not a url', false],
  ])('%s → %s', (url, ok) => expect(isPublicHttpUrl(url)).toBe(ok));
});
