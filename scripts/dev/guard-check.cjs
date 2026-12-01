/*
 * Run by checkGuard() (environment.mjs) with the environment Next will get:
 * `guard-check.cjs <folder with sample .env files> <word>`. It prints
 * `guarded <word>` only if the guard is loaded here and in a child started
 * with NODE_OPTIONS as Next rewrites it, refuses an outside connection, and
 * hides the sample files from the installed @next/env, also on a reload.
 */
'use strict';
const net = require('node:net');
const { spawn } = require('node:child_process');

const [dir, word] = process.argv.slice(2);
const fail = (what) => {
  console.error(`guard check: ${what}`);
  process.exit(1);
};
setTimeout(() => fail('no answer'), 20_000).unref();

const guarded = () => net.Socket.prototype[Symbol.for('re0.dev-guard')] === true;

if (dir === 'child') {
  process.exit(guarded() ? 0 : 1);
}

(async () => {
  if (!guarded()) fail('not loaded');

  /* 192.0.2.1 is reserved for documentation: never a real host. */
  const code = await new Promise((resolve) => {
    const socket = net.connect({ host: '192.0.2.1', port: 443 });
    socket.on('connect', () => resolve('connected'));
    socket.on('error', (error) => resolve(error.code));
  });
  if (code !== 'ENOOUTBOUND') fail('an outside connection was not refused');

  const nextEnv = require('@next/env');
  for (const reload of [false, true]) {
    const { loadedEnvFiles } = nextEnv.loadEnvConfig(dir, true, { info() {}, error() {} }, reload);
    if (loadedEnvFiles.length > 0 || process.env.RE0_GUARD_CHECK !== undefined) fail('a sample .env file was read');
  }

  const { getFormattedNodeOptionsWithoutInspect } = require('next/dist/server/lib/utils');
  const child = spawn(process.execPath, [__filename, 'child'], { env: { NODE_OPTIONS: getFormattedNodeOptionsWithoutInspect() }, stdio: 'ignore' });
  const exit = await new Promise((resolve) => {
    child.on('error', () => resolve(1));
    child.on('exit', resolve);
  });
  if (exit !== 0) fail('not loaded in a child process');

  console.log(`guarded ${word}`);
  process.exit(0);
})().catch(() => fail('failed'));
