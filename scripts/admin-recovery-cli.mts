/**
 * `npm run admin:recovery -- <command>`: the terminal and the connection for
 * scripts/admin-recovery.ts (docs/admin-recovery.md).
 *
 * It reads no env files: the connection string comes only from the hidden
 * prompt, and goes neither into the environment nor the shell's history. It
 * needs a real terminal at both ends, so a link is not piped into a file.
 * DATABASE_WS_PROXY, for a local database only, is passed in the environment,
 * and so is DB_DRIVER (lib/infra/db-driver.ts); with `pg` the proxy is not used.
 */
import { createInterface } from 'node:readline/promises';
import { Client, neonConfig } from '@neondatabase/serverless';
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/neon-serverless';
import pg from 'pg';
import * as schema from '../db/schema.js';
import { databaseDriver, directPgConnection, PG_CONNECT_TIMEOUT_MS } from '../lib/infra/db-driver.js';
import { RecoveryRefused, runRecoveryCommand, type Connection, type RecoveryDatabase, type Target, type Terminal } from './admin-recovery.js';

const { stdin, stdout } = process;

if (!stdin.isTTY || !stdout.isTTY) {
  console.error('refused: run this in a terminal, without redirecting its input or output');
  process.exit(1);
}

let driver: ReturnType<typeof databaseDriver>;
try {
  driver = databaseDriver();
} catch (error) {
  console.error(`refused: ${(error as Error).message}`);
  process.exit(1);
}

const terminal: Terminal = {
  print: (line) => console.log(line),
  async ask(question) {
    const prompt = createInterface({ input: stdin, output: stdout, historySize: 0 });
    try {
      prompt.once('SIGINT', () => {
        stdout.write('\n');
        process.exit(130);
      });
      return await prompt.question(question);
    } finally {
      prompt.close();
    }
  },
  askHidden(question) {
    return new Promise((resolve) => {
      let typed = '';
      stdin.setEncoding('utf8');
      const finish = () => {
        stdin.off('data', onData);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
      };
      const onData = (chunk: string) => {
        for (const key of chunk) {
          if (key === '\r' || key === '\n') {
            finish();
            return resolve(typed);
          }
          if (key === '\u0003' || key === '\u0004') {
            finish();
            process.exit(130);
          }
          typed = key === '\u007f' || key === '\b' ? typed.slice(0, -1) : typed + key;
        }
      };
      /* Echo is off and the input is being read before the question appears, so even a fast paste is not shown. */
      stdin.setRawMode(true);
      stdin.on('data', onData);
      stdin.resume();
      stdout.write(question);
    });
  },
};

async function connect(target: Target): Promise<Connection> {
  const proxy = process.env.DATABASE_WS_PROXY;
  /* The local proxy is never used for a remote database. */
  if (proxy && !target.local) throw new RecoveryRefused('unset DATABASE_WS_PROXY; it is only for a local database');
  if (driver === 'pg') return connectWithPg(target);
  if (proxy) {
    neonConfig.wsProxy = () => proxy;
    neonConfig.useSecureWebSocket = false;
    neonConfig.pipelineTLS = false;
    neonConfig.pipelineConnect = false;
  }
  /* One client, so a transaction stays on one connection. */
  const client = new Client({ connectionString: target.url });
  /* A dropped connection fails the query that was using it; its text is not printed. */
  client.on('error', () => undefined);
  await client.connect();
  return { database: drizzle(client, { schema }) as unknown as RecoveryDatabase, close: () => client.end() };
}

async function connectWithPg(target: Target): Promise<Connection> {
  let connection;
  try {
    connection = directPgConnection(target.url, 'the connection string');
  } catch (error) {
    /* Its message is fixed text and never holds the string. */
    throw new RecoveryRefused((error as Error).message);
  }
  const client = new pg.Client({ ...connection, connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS, keepAlive: true });
  client.on('error', () => undefined);
  await client.connect();
  return { database: pgDrizzle(client, { schema }) as unknown as RecoveryDatabase, close: () => client.end() };
}

process.exitCode = await runRecoveryCommand(process.argv.slice(2), terminal, connect);
