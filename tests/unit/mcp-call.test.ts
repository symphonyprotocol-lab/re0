/** What an MCP call record and an error's log line may say: fixed words and codes, nothing of the input. */
import { describe, expect, it } from 'vitest';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { knownClient } from '@/lib/domain/mcp-call';
import { errorSummary } from '@/lib/infra/error-summary';

const SECRET = 're0_sk_' + 'a'.repeat(64);

describe('knownClient', () => {
  it('names the known clients, says other for any other name and null for none', () => {
    expect(knownClient('claude-code')).toBe('claude-code');
    expect(knownClient(' Codex-MCP-Client ')).toBe('codex');
    for (const name of [SECRET, 'constructor', '__proto__', 'Someone’s own client']) expect(knownClient(name)).toBe('other');
    for (const name of [undefined, null, '', 7, {}]) expect(knownClient(name)).toBeNull();
  });
});

describe('errorSummary', () => {
  it('keeps the types, codes and status of an error and its causes, never a message, value or detail', () => {
    const cause = Object.assign(new Error(`invalid input "${SECRET}"`), { name: 'DatabaseError', code: '22P02', detail: `Key (digest)=(${SECRET})` });
    const line = errorSummary(new DrizzleQueryError('insert into t values ($1)', [SECRET], cause));
    expect(line).toMatch(/^type=\w+ cause=DatabaseError code=22P02 ref=[0-9a-f-]{36}$/);
    const api = Object.assign(new Error(SECRET), { name: 'AI_APICallError', statusCode: 429, responseBody: SECRET });
    expect(errorSummary(Object.assign(new Error(SECRET), { name: 'AI_RetryError', lastError: api }), 'r1')).toBe('type=AI_RetryError cause=AI_APICallError status=429 ref=r1');
  });

  it('drops a name or code that is not one, and survives anything thrown', () => {
    expect(errorSummary(Object.assign(new Error('x'), { name: `bad ${SECRET}`, code: SECRET }), 'r')).toBe('type=Error ref=r');
    expect(errorSummary(Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'r')).toBe('type=Error code=ECONNRESET ref=r');
    for (const thrown of [SECRET, null, undefined, { message: SECRET }]) expect(errorSummary(thrown, 'r')).toBe('type=unknown ref=r');
    const loop = new Error(SECRET);
    loop.cause = loop;
    expect(errorSummary(loop, 'r')).toBe('type=Error ref=r');
  });
});
