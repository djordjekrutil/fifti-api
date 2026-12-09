import type { OpenAPIObject } from '@nestjs/swagger';

/**
 * nestjs-zod names response schemas "X_Output". Our response schemas have no transforms, so
 * the input and output forms are the same: rename "X_Output" to "X" (merging when identical)
 * so generated clients get clean type names.
 */
export function simplifyOutputSchemaNames(doc: OpenAPIObject): OpenAPIObject {
  const schemas = (doc.components?.schemas ?? {}) as Record<string, unknown>;
  const renames = new Map<string, string>();
  for (const name of Object.keys(schemas)) {
    if (name.endsWith('_Output')) renames.set(name, name.slice(0, -'_Output'.length));
  }
  const rewrite = (json: string) =>
    json.replace(/#\/components\/schemas\/([A-Za-z0-9_]+)_Output"/g, (m, base: string) =>
      renames.has(`${base}_Output`) ? `#/components/schemas/${base}"` : m,
    );

  const next: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(schemas)) {
    const target = renames.get(name) ?? name;
    const body = JSON.parse(rewrite(JSON.stringify(schema))) as unknown;
    if (target in next && comparable(next[target]) !== comparable(body)) {
      // Input and output forms differ: keep the output one under its own name.
      next[name] = body;
      renames.delete(name);
      continue;
    }
    // On a match keep the output form (it carries additionalProperties: false).
    if (!(target in next) || name.endsWith('_Output')) next[target] = body;
  }
  // Array responses (`type: [XDto]`) reference "XDto_Output"; point them at the named schema.
  const fixDangling = (json: string) =>
    json.replace(/#\/components\/schemas\/([A-Za-z0-9]+)Dto_Output"/g, (m, base: string) =>
      base in next ? `#/components/schemas/${base}"` : m,
    );
  const out = JSON.parse(fixDangling(rewrite(JSON.stringify({ ...doc, components: { ...doc.components, schemas: {} } })))) as OpenAPIObject;
  out.components = { ...out.components, schemas: next as never };
  return out;
}

const comparable = (schema: unknown) =>
  JSON.stringify(schema, (k, v: unknown) => (k === 'additionalProperties' ? undefined : v));
