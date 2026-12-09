/**
 * pino-pretty is a devDependency and is pruned from the production image. Use it only in
 * development and only when it is installed, so a wrong NODE_ENV can never crash the server.
 */
export function prettyTransport(
  nodeEnv: string,
  resolve: (id: string) => string = require.resolve,
): { target: string; options: Record<string, unknown> } | undefined {
  if (nodeEnv !== 'development') return undefined;
  try {
    resolve('pino-pretty');
  } catch {
    return undefined;
  }
  return { target: 'pino-pretty', options: { singleLine: true } };
}
