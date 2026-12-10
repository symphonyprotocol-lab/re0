import { randomUUID } from 'node:crypto';

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;
/** A SQLSTATE (`23505`) or a system error's code (`ECONNRESET`). */
const CODE = /^(?:[0-9A-Z]{5}|E[A-Z]{2,20})$/;

/**
 * An error as a log line may show it: the type, SQLSTATE or system code and
 * HTTP status of it and its causes, and a random reference. Never its
 * message or the database's detail.
 */
export function errorSummary(error: unknown, ref: string = randomUUID()): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  for (let at = error; at instanceof Error && !seen.has(at) && seen.size < 5; ) {
    seen.add(at);
    const { name, code, cause, lastError } = at as Error & { code?: unknown; lastError?: unknown };
    /* `statusCode` from the AI SDK, `httpStatus` from a connector's ProcessingFailure. */
    const { statusCode, httpStatus } = at as { statusCode?: unknown; httpStatus?: unknown };
    const status = typeof statusCode === 'number' ? statusCode : httpStatus;
    parts.push(`${parts.length ? 'cause' : 'type'}=${NAME.test(name) ? name : 'Error'}`);
    if (typeof code === 'string' && CODE.test(code)) parts.push(`code=${code}`);
    if (typeof status === 'number' && Number.isInteger(status)) parts.push(`status=${status}`);
    at = cause ?? lastError;
  }
  return `${parts.join(' ') || 'type=unknown'} ref=${ref}`;
}
