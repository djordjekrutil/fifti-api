import { prettyTransport } from './pretty-transport';

describe('prettyTransport', () => {
  const missing = () => {
    throw new Error("Cannot find module 'pino-pretty'");
  };

  it('uses pino-pretty in development when it is installed', () => {
    expect(prettyTransport('development', () => '/x/pino-pretty')?.target).toBe('pino-pretty');
  });

  it('falls back to JSON logs in development when pino-pretty is not installed', () => {
    expect(prettyTransport('development', missing)).toBeUndefined();
  });

  it('never uses pino-pretty in production or test', () => {
    expect(prettyTransport('production', () => '/x/pino-pretty')).toBeUndefined();
    expect(prettyTransport('test', () => '/x/pino-pretty')).toBeUndefined();
  });
});
