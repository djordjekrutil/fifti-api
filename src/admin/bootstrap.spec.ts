import { bootstrapPlan } from './admin-auth.service';

describe('bootstrapPlan', () => {
  it('creates the first OWNER when there are no admins', () => {
    expect(bootstrapPlan({ adminCount: 0, emailExists: false, reset: false })).toBe('create');
    expect(bootstrapPlan({ adminCount: 0, emailExists: false, reset: true })).toBe('create');
  });

  it('ignores env once admins exist, so a changed password is not applied silently', () => {
    expect(bootstrapPlan({ adminCount: 1, emailExists: true, reset: false })).toBe('ignored');
    expect(bootstrapPlan({ adminCount: 1, emailExists: false, reset: false })).toBe('ignored');
  });

  it('resets the password only when asked and the email exists', () => {
    expect(bootstrapPlan({ adminCount: 2, emailExists: true, reset: true })).toBe('reset');
    expect(bootstrapPlan({ adminCount: 2, emailExists: false, reset: true })).toBe('reset_unknown_email');
  });
});
