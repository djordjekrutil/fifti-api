/**
 * Writes openapi.json (used by the CMS to generate its typed client) without a database.
 * Run: pnpm openapi
 */
import 'reflect-metadata';
import './openapi-env';
import { NestFactory } from '@nestjs/core';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from '../src/app.module';
import { buildOpenApi, configureApp } from '../src/setup';

async function main() {
  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app);
  const doc = buildOpenApi(app);
  const out = join(__dirname, '..', 'openapi.json');
  writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  await app.close();
  console.log(`Wrote ${out} (${Object.keys(doc.paths).length} paths)`);
}

void main();
