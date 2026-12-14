'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type { SqlOutcome } from '@/lib/services/admin-sql';
import { SQL_CONSOLE_LIMITS, type SqlMode } from '@/lib/domain/sql-console';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { Badge, Button, Field, fieldNote, Input, Note, Textarea } from '@/components/ui/kit/parts';
import { Segmented } from '@/components/ui/kit/choices';
import { Fine, PageHead, Panel } from '@/components/ui/kit/records';
import './cn-sql.css';

const SECONDS = SQL_CONSOLE_LIMITS.timeoutMs / 1000;
const LOCK_SECONDS = SQL_CONSOLE_LIMITS.lockTimeoutMs / 1000;
const MB = Math.round(SQL_CONSOLE_LIMITS.maxChars / 1_000_000);

/** `/admin/sql`: a statement, read-only or a write with a TOTP code, and what came back. */
export function SqlConsole() {
  const { t, locale } = useI18n();
  const m = t.sqlConsole;
  const n = (value: number) => formatNumber(value, locale);
  const [sql, setSql] = useState('');
  const [mode, setMode] = useState<SqlMode>('read');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<SqlOutcome | null>(null);

  const message = (data: { error?: string; retryAfter?: number }) => {
    const key = (data.error ?? 'failed') as keyof typeof m.errors;
    const text = m.errors[key] ?? m.errors.failed;
    if (key === 'too_long') return fill(text, { n: n(SQL_CONSOLE_LIMITS.maxSqlChars) });
    if (key === 'too_many_attempts') return fill(text, { minutes: n(Math.max(1, Math.ceil((data.retryAfter ?? 60) / 60))) });
    return text;
  };

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ outcome?: SqlOutcome; error?: string; retryAfter?: number }>('/api/admin/sql', {
        method: 'POST',
        json: { sql, mode, ...(mode === 'write' ? { code } : {}) },
      });
      if (result.ok && result.data.outcome) {
        setOutcome(result.data.outcome);
        if (mode === 'write') setCode('');
      } else {
        setError(result.status === 0 ? m.errors.network : message(result.data));
      }
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run();
  };
  const shortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void run();
    }
  };

  return (
    <>
      <PageHead title={m.title} lede={m.lede} />
      <form className="cn-sql" onSubmit={submit}>
        <Panel>
          <ul className="cn-sql-rules">
            <li>{fill(m.rules.one, { seconds: n(SECONDS), lock: n(LOCK_SECONDS) })}</li>
            <li>{fill(m.rules.rows, { rows: n(SQL_CONSOLE_LIMITS.maxRows), mb: n(MB) })}</li>
            <li>{m.rules.read}</li>
            <li>{m.rules.write}</li>
          </ul>
          <div className="cn-sql-mode">
            <span className="cn-sql-label" aria-hidden="true">
              {m.mode}
            </span>
            <Segmented
              label={m.mode}
              value={mode}
              onChange={setMode}
              disabled={busy}
              items={[
                { key: 'read', label: m.modes.read, icon: 'eye' },
                { key: 'write', label: m.modes.write, icon: 'pen' },
              ]}
            />
          </div>
          <Field id="sql-text" label={m.sql} hint={m.shortcut}>
            <Textarea
              id="sql-text"
              className="cn-sql-text"
              rows={8}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              maxLength={SQL_CONSOLE_LIMITS.maxSqlChars}
              placeholder={m.placeholder}
              aria-describedby={fieldNote('sql-text')}
              value={sql}
              onChange={(event) => setSql(event.target.value)}
              onKeyDown={shortcut}
            />
          </Field>
          {mode === 'write' && (
            <>
              <Note tone="warn" icon="alert">
                {m.writeWarning}
              </Note>
              <Field id="sql-code" label={m.code} hint={m.codeHint}>
                <Input
                  id="sql-code"
                  className="cn-sql-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  aria-describedby={fieldNote('sql-code')}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                />
              </Field>
            </>
          )}
          {error && (
            <Note tone="err" role="alert">
              {error}
            </Note>
          )}
          <div className="cn-sql-acts">
            <Button type="submit" look={mode === 'write' ? 'danger' : 'primary'} icon="play" busy={busy} disabled={busy || !sql.trim() || (mode === 'write' && code.length !== 6)}>
              {mode === 'write' ? m.runWrite : m.run}
            </Button>
          </div>
        </Panel>
      </form>
      {outcome && <SqlResult outcome={outcome} />}
    </>
  );
}

export function SqlResult({ outcome }: { outcome: SqlOutcome }) {
  const { t, locale } = useI18n();
  const m = t.sqlConsole;
  const n = (value: number) => formatNumber(value, locale);
  const duration = fill(m.duration, { ms: n(outcome.durationMs) });

  if (!outcome.ok) {
    const { error } = outcome;
    return (
      <Panel title={m.failed} small={duration}>
        <div className="cn-sql-error" role="alert">
          <p className="cn-sql-error-text">{error.timeout ? fill(m.timeout, { seconds: n(SECONDS), lock: n(LOCK_SECONDS) }) : error.message}</p>
          {error.timeout && <p className="cn-mono">{error.message}</p>}
          <Fine>
            {[error.code && fill(m.sqlstate, { code: error.code }), error.position !== null && fill(m.position, { n: n(error.position) })].filter(Boolean).join(' · ')}
          </Fine>
          {error.detail && (
            <p>
              <b>{m.detail}</b> {error.detail}
            </p>
          )}
          {error.hint && (
            <p>
              <b>{m.hint}</b> {error.hint}
            </p>
          )}
        </div>
      </Panel>
    );
  }

  const count = outcome.rowCount === null ? null : n(outcome.rowCount);
  const command = outcome.command ?? '—';
  const summary = outcome.columns.length ? fill(m.rows, { n: n(outcome.rows.length) }) : count === null ? fill(m.noCount, { command }) : fill(m.affected, { command, n: count });
  return (
    <Panel
      title={m.result}
      small={
        <span className="cn-sql-meta">
          <Badge tone={outcome.mode === 'write' ? 'warn' : 'mute'}>{outcome.mode === 'write' ? m.committed : m.rolledBack}</Badge>
          <span>{outcome.columns.length ? `${command} · ${summary}` : summary}</span>
          <span>{duration}</span>
        </span>
      }
    >
      {outcome.truncated && (
        <Note tone="warn">{outcome.truncated === 'rows' ? fill(m.truncatedRows, { n: n(outcome.rows.length) }) : fill(m.truncatedSize, { mb: n(MB), n: n(outcome.rows.length) })}</Note>
      )}
      {!outcome.columns.length ? (
        <Fine>{m.noColumns}</Fine>
      ) : (
        <div className="cn-sql-scroll">
          <table className="cn-sql-table">
            <thead>
              <tr>
                {outcome.columns.map((column, index) => (
                  <th key={index} scope="col">
                    <span>{column.name}</span>
                    <small>{column.type}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {outcome.rows.length ? (
                outcome.rows.map((row, index) => (
                  <tr key={index}>
                    {row.map((cell, column) => (
                      <td key={column}>{cell === null ? <span className="cn-sql-null">{m.nullValue}</span> : cell}</td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={outcome.columns.length} className="cn-sql-none">
                    {m.noRows}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
