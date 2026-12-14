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
/** `maxChars` as the copy says it: 万 in Chinese, millions in English. */
const charsIn = (locale: string) => (locale === 'zh' ? SQL_CONSOLE_LIMITS.maxChars / 10_000 : SQL_CONSOLE_LIMITS.maxChars / 1_000_000);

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
  /* Announced by the live region below, which is always there so screen readers notice it change. */
  const [announce, setAnnounce] = useState('');

  const message = (data: { error?: string; retryAfter?: number }) => {
    const key = (data.error ?? 'failed') as keyof typeof m.errors;
    const text = m.errors[key] ?? m.errors.failed;
    if (key === 'too_long') return fill(text, { n: n(SQL_CONSOLE_LIMITS.maxSqlChars) });
    if (key === 'too_many_attempts') return fill(text, { minutes: n(Math.max(1, Math.ceil((data.retryAfter ?? 60) / 60))) });
    return text;
  };

  const ready = !!sql.trim() && (mode === 'read' || /^\d{6}$/.test(code));
  const run = async () => {
    /* The shortcut skips the button's checks, so they are made here too: an empty or partial code never reaches the server. */
    if (busy || !ready) return;
    const ran = mode;
    setBusy(true);
    setError('');
    setOutcome(null);
    setAnnounce('');
    try {
      const result = await api<{ outcome?: SqlOutcome; error?: string; retryAfter?: number }>('/api/admin/sql', {
        method: 'POST',
        json: { sql, mode, ...(mode === 'write' ? { code } : {}) },
      });
      if (result.ok && result.data.outcome) {
        setOutcome(result.data.outcome);
        setAnnounce(result.data.outcome.ok ? `${summaryOf(result.data.outcome, m, n)} · ${fill(m.duration, { ms: n(result.data.outcome.durationMs) })}` : m.failed);
        if (ran === 'write') {
          setCode('');
          /* Back to read-only after each write, so the next run does not write by habit. */
          if (result.data.outcome.ok) setMode('read');
        }
      } else {
        /* A code the server checked is gone either way; one refused before that (busy, network) still works. */
        if (ran === 'write' && (result.data.error === 'totp' || result.data.error === 'too_many_attempts')) setCode('');
        setError(result.status === 0 ? (ran === 'write' ? m.errors.network : m.errors.networkRead) : message(result.data));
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
            <li>{fill(m.rules.rows, { rows: n(SQL_CONSOLE_LIMITS.maxRows), chars: n(charsIn(locale)), cell: n(SQL_CONSOLE_LIMITS.maxCellChars) })}</li>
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
                  maxLength={12}
                  required
                  aria-describedby={fieldNote('sql-code')}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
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
            <Button type="submit" look={mode === 'write' ? 'danger' : 'primary'} icon="play" busy={busy} disabled={busy || !ready}>
              {mode === 'write' ? m.runWrite : m.run}
            </Button>
          </div>
        </Panel>
      </form>
      <p className="ui-sr" role="status" aria-live="polite">
        {announce}
      </p>
      {outcome && <SqlResult outcome={outcome} />}
    </>
  );
}

type Copy = ReturnType<typeof useI18n>['t']['sqlConsole'];

/** One line for what a run did: the command and its rows. */
function summaryOf(outcome: Extract<SqlOutcome, { ok: true }>, m: Copy, n: (value: number) => string): string {
  const command = outcome.command ?? '—';
  if (outcome.columns.length) return `${command} · ${fill(outcome.rows.length === 1 ? m.row : m.rows, { n: n(outcome.rows.length) })}`;
  if (outcome.rowCount === null) return fill(m.noCount, { command });
  return fill(outcome.rowCount === 1 ? m.affectedOne : m.affected, { command, n: n(outcome.rowCount) });
}

export function SqlResult({ outcome }: { outcome: SqlOutcome }) {
  const { t, locale } = useI18n();
  const m = t.sqlConsole;
  const n = (value: number) => formatNumber(value, locale);
  const duration = fill(m.duration, { ms: n(outcome.durationMs) });

  if (!outcome.ok) {
    const { error } = outcome;
    const headline = error.refused === 'transaction_control' ? m.transactionControl : error.timeout ? fill(m.timeout, { seconds: n(SECONDS), lock: n(LOCK_SECONDS) }) : error.message;
    const facts = [error.code && fill(m.sqlstate, { code: error.code }), error.position !== null && fill(m.position, { n: n(error.position) })].filter(Boolean).join(' · ');
    return (
      <Panel title={m.failed} small={duration}>
        <div className="cn-sql-error" role="alert">
          <p className="cn-sql-error-text">{headline}</p>
          {error.timeout && <p className="cn-mono">{error.message}</p>}
          {facts && <Fine>{facts}</Fine>}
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

  const command = outcome.command ?? '—';
  const shown = outcome.rows.length;
  const summary = summaryOf(outcome, m, n);
  const notes = [
    outcome.truncated === 'rows' && fill(m.truncatedRows, { n: n(shown) }),
    outcome.truncated === 'size' && fill(m.truncatedSize, { chars: n(charsIn(locale)), n: n(shown) }),
    outcome.cellsCut && fill(m.cellsCut, { n: n(SQL_CONSOLE_LIMITS.maxCellChars) }),
    outcome.mode === 'write' && outcome.columns.length > 0 && outcome.rowCount !== null && outcome.rowCount > shown && fill(m.totalRows, { n: n(outcome.rowCount) }),
  ].filter((note): note is string => !!note);
  return (
    <Panel
      title={m.result}
      small={
        <span className="cn-sql-meta">
          <Badge tone={outcome.mode === 'write' ? 'warn' : 'mute'}>{outcome.mode === 'write' ? m.committed : m.rolledBack}</Badge>
          <span>{summary}</span>
          <span>{duration}</span>
        </span>
      }
    >
      {notes.map((note) => (
        <Note key={note} tone="warn">
          {note}
        </Note>
      ))}
      {!outcome.columns.length ? (
        <Fine>{command === 'SELECT' ? fill(m.noColumnsRows, { n: n(outcome.rowCount ?? 0) }) : m.noColumns}</Fine>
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
              {shown ? (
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
