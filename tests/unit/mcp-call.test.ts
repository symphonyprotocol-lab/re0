/** What an MCP call record and an error's log line may say: fixed words and codes, nothing of the input. */
import { describe, expect, it } from 'vitest';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { knownClient, type McpKeyRefusal } from '@/lib/domain/mcp-call';
import { errorSummary } from '@/lib/infra/error-summary';
import type { McpErrorCode } from '@/lib/services/mcp';
import { messages } from '@/i18n';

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
    expect(errorSummary(Object.assign(new Error(SECRET), { name: 'ProcessingFailure', httpStatus: 503, code: 'fetch_failed' }), 'r2')).toBe('type=ProcessingFailure status=503 ref=r2');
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

/** Every code a record can hold: what tools throw, the refused keys' reasons, and the two the route sets itself. The type makes it whole: a code added to any of them and missing here fails the type check. */
const RECORDED: Record<McpErrorCode | McpKeyRefusal | 'invalid_arguments' | 'unknown_tool', true> = {
  rate_limited: true, not_found: true, invalid_question: true, invalid_conversation: true, max_cost_exceeded: true, insufficient_credits: true, answer_failed: true,
  write_not_allowed: true, invalid_input: true, limit_reached: true, price_changed: true, conflict: true, record_unavailable: true, bounty_keep_public: true,
  signed_out: true, banned: true, staff: true, closed: true, already_entered: true, not_owner: true, ree_gone: true, ree_taken_down: true, ree_not_ready: true,
  ree_in_other_bounty: true, ree_has_won: true, ree_entered_before: true, paused: true, ended: true, not_entered: true, busy: true, no_runs: true, cooldown: true,
  no_slot: true, fee_changed: true, terms_required: true, internal_error: true, key_revoked: true, key_expired: true, account_disabled: true,
  invalid_arguments: true, unknown_tool: true,
};

describe('the call list’s words for error codes', () => {
  it('has a label for every code a record can hold, in both languages, and one for any other', () => {
    for (const locale of ['zh', 'en'] as const) {
      const labels = messages(locale).apiKeys.calls.errors as Record<string, string>;
      for (const code of Object.keys(RECORDED)) expect(labels[code], `${locale} ${code}`).toMatch(/\S/);
      expect(labels.other).toMatch(/\S/);
    }
  });
});
