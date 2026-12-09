import { AppError } from '../common/errors';
import { assertCapacity, assertShareWritable, LockedShare } from './capacity';

const share = (over: Partial<LockedShare> = {}): LockedShare => ({
  id: 's',
  capacity: 90,
  status: 'active',
  expiresAt: null,
  startsAt: new Date('2026-01-01T00:00:00Z'),
  version: 1,
  ...over,
});

const codeOf = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return (e as AppError).code;
  }
  return null;
};

describe('capacity rules', () => {
  it('allows using exactly what remains', () => expect(codeOf(() => assertCapacity(90, 89, 1))).toBeNull());
  it('rejects going below zero', () => expect(codeOf(() => assertCapacity(90, 89, 2))).toBe('INSUFFICIENT_CAPACITY'));
  it('reports what remains', () => {
    try {
      assertCapacity(90, 88, 5);
    } catch (e) {
      expect((e as AppError).details).toEqual({ remaining: 2 });
    }
  });

  it('rejects draft and archived shares', () => {
    expect(codeOf(() => assertShareWritable(share({ status: 'draft' })))).toBe('SHARE_NOT_ACTIVE');
    expect(codeOf(() => assertShareWritable(share({ status: 'archived' })))).toBe('SHARE_NOT_ACTIVE');
  });

  it('rejects expired shares', () => {
    const now = new Date('2026-12-09T00:00:00Z');
    expect(codeOf(() => assertShareWritable(share({ expiresAt: new Date('2026-12-08T00:00:00Z') }), now))).toBe('SHARE_EXPIRED');
    expect(codeOf(() => assertShareWritable(share({ expiresAt: new Date('2026-12-10T00:00:00Z') }), now))).toBeNull();
  });

  it('lets completed shares through (capacity decides)', () => {
    expect(codeOf(() => assertShareWritable(share({ status: 'completed' })))).toBeNull();
  });
});
