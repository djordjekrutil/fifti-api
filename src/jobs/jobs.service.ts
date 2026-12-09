import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import type { PgBoss } from 'pg-boss';
import { AppConfig } from '../config/config.module';

export type JobHandler<T> = (data: T) => Promise<void>;

/**
 * Background jobs on pg-boss (Postgres-backed queue, no Redis).
 * Handlers register in onModuleInit; the queue starts after the app has bootstrapped.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(JobsService.name);
  private readonly handlers = new Map<string, JobHandler<unknown>>();
  private boss?: PgBoss;

  constructor(private readonly config: AppConfig) {}

  register<T>(queue: string, handler: JobHandler<T>): void {
    this.handlers.set(queue, handler as JobHandler<unknown>);
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get('JOBS_ENABLED')) {
      this.logger.warn('JOBS_ENABLED=false: background jobs are not processed.');
      return;
    }
    // pg-boss is ESM-only; this file compiles to CommonJS, so load it with a real dynamic import.
    const { PgBoss } = await import('pg-boss');
    const boss = new PgBoss({ connectionString: this.config.get('DATABASE_URL'), schema: 'pgboss' });
    boss.on('error', (err: Error) => this.logger.error(`pg-boss: ${err.message}`));
    await boss.start();
    for (const [queue, handler] of this.handlers) {
      await boss.createQueue(queue, { retryLimit: 1, retryDelay: 30, expireInSeconds: 15 * 60 });
      await boss.work<Record<string, unknown>>(queue, { batchSize: 1 }, async (jobs) => {
        for (const job of jobs) await handler(job.data);
      });
    }
    this.boss = boss;
    this.logger.log(`pg-boss started (${this.handlers.size} queue(s)).`);
  }

  async send(queue: string, data: object): Promise<void> {
    if (!this.boss) {
      // Jobs disabled (tests, one-off scripts): run inline in the background.
      const handler = this.handlers.get(queue);
      if (handler) void handler(data).catch((err: Error) => this.logger.error(err.message));
      return;
    }
    await this.boss.send(queue, data);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss?.stop({ graceful: true, timeout: 10_000 });
  }
}
