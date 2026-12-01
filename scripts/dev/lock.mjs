/* The lock that keeps a second `npm run db:migrate` out (lock.mts holds it). */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { databaseEnv, ROOT, SCRIPTS } from './environment.mjs';

/**
 * Null when another process holds it. Otherwise `check()` asks whether it is
 * still held, `onLost` is called once if it is lost, and `release()` ends the
 * connection that holds it.
 */
export function takeLock(target, env, onLost) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', path.join(SCRIPTS, 'lock.mts')], {
      cwd: ROOT,
      env: { ...env, ...databaseEnv(target) },
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let held = false;
    let ended = false;
    let releasing = false;
    const waiting = new Set();
    const gone = new Promise((done) => {
      const end = () => {
        done();
        if (ended) return;
        ended = true;
        for (const answer of waiting) answer(false);
        waiting.clear();
        if (!held) reject(new Error('the lock could not be taken'));
        else if (!releasing) onLost();
      };
      child.on('exit', end);
      child.on('error', end);
      child.on('message', (message) => {
        if (message === 'taken') {
          ended = true;
          resolve(null);
        } else if (message === 'lost') {
          end();
        } else if (message === 'held') {
          if (held) {
            for (const answer of waiting) answer(true);
            waiting.clear();
            return;
          }
          held = true;
          resolve({
            check: () =>
              new Promise((answer) => {
                if (ended || !child.connected) return answer(false);
                waiting.add(answer);
                child.send('check', (error) => {
                  if (error && waiting.delete(answer)) answer(false);
                });
              }),
            release: async () => {
              releasing = true;
              if (child.connected) child.disconnect();
              await gone;
            },
          });
        }
      });
    });
  });
}
