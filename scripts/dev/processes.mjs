/*
 * Starting and stopping the programs these commands run. Each gets a process
 * group of its own: Ctrl+C in the terminal reaches only the command, which
 * then stops every process of each group in order.
 */
import { spawn } from 'node:child_process';

export const STOP_MS = 5_000;
/** How a command ends on each signal. Ctrl+C is the normal way to stop `npm run dev`. */
export const SIGNALS = Object.freeze({ SIGINT: 130, SIGQUIT: 131, SIGTERM: 143, SIGHUP: 129 });

const pause = (ms) => new Promise((next) => setTimeout(next, ms));

/** Signals a child's whole process group. False when nothing of it is left. */
export function signalGroup(child, signal) {
  if (!child.pid) return false;
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch (error) {
    /* EPERM on macOS: only processes that have ended are left. */
    if (error.code === 'ESRCH' || error.code === 'EPERM') return false;
    throw error;
  }
}

/** Stops every process of these groups: asks first, then does not. */
export async function stopGroups(children) {
  for (const child of children) signalGroup(child, 'SIGTERM');
  const end = Date.now() + STOP_MS;
  while (Date.now() < end && children.some((child) => signalGroup(child, 0))) await pause(50);
  for (const child of children) signalGroup(child, 'SIGKILL');
}

/** Calls `handler(exit code)` on each of those signals, until the returned function is called. */
export function onSignals(handler) {
  const handlers = Object.entries(SIGNALS).map(([signal, code]) => [signal, () => handler(code)]);
  for (const [signal, listener] of handlers) process.on(signal, listener);
  return () => {
    for (const [signal, listener] of handlers) process.off(signal, listener);
  };
}

/** Runs one program to its end, or until `abort` fires and its whole group has been stopped. */
export function runChild(file, args, { env, cwd, stdio, abort }) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, stdio, detached: true });
    let stopping = null;
    const stop = () => {
      stopping ??= stopGroups([child]);
    };
    const finish = async (code) => {
      abort?.removeEventListener('abort', stop);
      await stopping;
      resolve(code);
    };
    child.on('error', () => void finish(null));
    child.on('close', (code) => void finish(code));
    if (abort?.aborted) stop();
    else abort?.addEventListener('abort', stop);
  });
}

/**
 * Runs all of these Node programs until one ends or a signal arrives, then
 * stops every process of each.
 */
export function runTogether(commands) {
  return new Promise((resolve) => {
    const children = [];
    let stopping = false;
    const stop = async (code) => {
      /* npm may send a signal the terminal sent already. */
      if (stopping) return;
      stopping = true;
      await stopGroups(children);
      off();
      for (const child of children) if (child.connected) child.disconnect();
      resolve(code);
    };
    const off = onSignals((code) => void stop(code === SIGNALS.SIGINT ? 0 : code));
    for (const { name, args, env, cwd, ipc } of commands) {
      const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ['ignore', 'inherit', 'inherit', ...(ipc ? ['ipc'] : [])] });
      children.push(child);
      child.on('error', (error) => {
        if (!stopping) console.error(`\n${name} could not start (${error.code}).`);
        void stop(1);
      });
      child.on('exit', (code, signal) => {
        /* Next also exits with 0 when its server fails, so ending by itself is always a failure. */
        if (!stopping) console.error(`\n${name} stopped by itself (${signal ?? `exit code ${code}`}). Stopping everything.`);
        void stop(code || 1);
      });
    }
  });
}
