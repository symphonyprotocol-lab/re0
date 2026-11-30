/**
 * What an MCP call record (`mcp_call`) may hold: fixed words only. Nothing a
 * client sends is copied into one -- an unknown tool is `unknown`, and a
 * client's name is one of the known ones or `other`.
 */

/** `ask` is `ask_ree`; `unknown`, a tool that does not exist; `connection`, a refused key. */
export const MCP_CALL_EFFECTS = ['read', 'ask', 'write', 'unknown', 'connection'] as const;
export type McpCallEffect = (typeof MCP_CALL_EFFECTS)[number];

export const MCP_CALL_RESULTS = ['started', 'ok', 'failed', 'rate_limited'] as const;
export type McpCallResult = (typeof MCP_CALL_RESULTS)[number];

export const MCP_UNAUTHORIZED_REASONS = ['missing_key', 'unknown_key'] as const;
export type McpUnauthorizedReason = (typeof MCP_UNAUTHORIZED_REASONS)[number];

/** Why a key re0 knows was refused. */
export type McpKeyRefusal = 'key_revoked' | 'key_expired' | 'account_disabled';

export const UNKNOWN_TOOL = 'unknown';
export const CONNECTION = 'connection';

/** A `started` call older than this never ended: longer than the route may run (800 s). */
export const MCP_CALL_UNFINISHED_MS = 15 * 60_000;

/** The names clients are known to send, in lower case. A client can send any name, so this is a hint, never proof. */
const CLIENTS: Readonly<Record<string, string>> = {
  'claude-code': 'claude-code',
  'claude-ai': 'claude',
  'anthropic/claudeai': 'claude',
  claude: 'claude',
  cursor: 'cursor',
  'cursor-vscode': 'cursor',
  codex: 'codex',
  'codex-mcp-client': 'codex',
  'visual studio code': 'vscode',
  'visual-studio-code': 'vscode',
};

/** The client to record for the name a request gave: null without one, `other` for any name not listed. */
export function knownClient(name: unknown): string | null {
  if (typeof name !== 'string' || !name) return null;
  const key = name.trim().toLowerCase();
  return Object.hasOwn(CLIENTS, key) ? CLIENTS[key]! : 'other';
}
