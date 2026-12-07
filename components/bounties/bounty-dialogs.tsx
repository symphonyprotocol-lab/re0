'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { BOUNTY_LIMITS } from '@/lib/domain/bounty';
import type { PublicBounty, SpendSource, ViewerRee, ViewerState } from '@/lib/services/bounties';
import { gapWords, textIn } from '@/components/bounties/words';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, Checkbox, Field, Note, ReeMarkAvatar, Textarea } from '@/components/ui/kit/parts';
import { ChoiceCards, SearchField } from '@/components/ui/kit/records';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate } from '@/i18n/format';
import type { Messages } from '@/i18n';
import { api } from '@/lib/client/upload';

type Words = Messages['bounties'];
type Locale = 'zh' | 'en';
const SPEND_ORDER: readonly SpendSource[] = ['plan', 'welcome', 'pack'];

/** 「先用赠送的（注册礼、兑换码）2,000，不够再用充值的 10,400」: what can pay, in the order it is spent (O6). */
export function spendOrderWords(balance: ViewerState['balance'], b: Words, locale: Locale): string {
  const sources = SPEND_ORDER.filter((source) => balance[source] > 0);
  if (sources.length === 0) return b.pay.none;
  const n = (source: SpendSource) => formatNumber(balance[source], locale);
  if (sources.length === 1) return fill(b.pay.only[sources[0]!], { n: n(sources[0]!) });
  return sources.map((source, index) => fill((index === 0 ? b.pay.first : b.pay.then)[source], { n: n(source) })).join(b.pay.joiner);
}

/** A Ree's line in the list: 「14 个来源 · 全部就绪 · 仅自己」. */
function reeMeta(ree: ViewerRee, b: Words): string {
  const m = b.enter.meta;
  const ready = ree.ready >= ree.sources && ree.sources > 0 ? m.allReady : fill(m.ready, { n: ree.ready });
  const seen = !ree.isPublic ? m.private : ree.isPublished ? m.published : m.unpublished;
  return [fill(m.sources, { n: ree.sources }), ready, seen].join(' · ');
}

/** Why a Ree may not enter, in the list (`.pk .why`). */
function whyNot(ree: ViewerRee, b: Words, locale: Locale): string {
  const why = b.enter.why;
  const bounty = ree.other ? textIn(ree.other, locale) : '';
  switch (ree.refusal) {
    case 'ree_in_other_bounty':
    case 'ree_has_won':
      return fill(why[ree.refusal], { bounty });
    case 'ree_not_ready':
    case 'ree_taken_down':
    case 'ree_entered_before':
      return why[ree.refusal];
    default:
      return why.other;
  }
}

/**
 * More of the viewer's Rees than the page carried: a search by name or
 * handle, and the next page. Only someone with more than one page of Rees
 * sees it (`viewer.reesMore`).
 */
function useReePages(slug: string, first: ViewerRee[], firstMore: boolean) {
  const [query, setQuery] = useState('');
  const [list, setList] = useState(first);
  const [more, setMore] = useState(firstMore);
  const [loading, setLoading] = useState(false);
  const asked = useRef(0);
  const load = async (q: string, offset: number) => {
    const ask = ++asked.current;
    setLoading(true);
    const answer = await api<{ rees?: ViewerRee[]; more?: boolean }>(`/api/bounties/${encodeURIComponent(slug)}/rees?${new URLSearchParams({ q, offset: String(offset) })}`);
    if (ask !== asked.current) return;
    setLoading(false);
    if (!answer.ok || !answer.data.rees) return;
    const rees = answer.data.rees;
    setList((current) => (offset ? [...current, ...rees.filter((one) => !current.some((had) => had.id === one.id))] : rees));
    setMore(Boolean(answer.data.more));
  };
  useEffect(() => {
    if (!firstMore) return;
    const q = query.trim();
    if (!q) {
      asked.current += 1;
      setList(first);
      setMore(firstMore);
      setLoading(false);
      return;
    }
    const timer = setTimeout(() => void load(q, 0), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searches again only when the query changes
  }, [query]);
  return { searchable: firstMore, query, setQuery, list, more, loading, loadMore: () => void load(query.trim(), list.length) };
}

/**
 * 参加框 (v47 `enter`, `enter-none`): pick one of your Rees -- those that
 * may not enter are greyed with the reason -- see what a run costs and where
 * it is paid from, and say you understand. With none that may enter, the
 * two ways to build one. The page carries the first `REE_PAGE` Rees, those
 * that may enter first; past that, a search and 「显示更多」.
 */
export function EnterDialog({ open, onClose, item, viewer }: { open: boolean; onClose: () => void; item: PublicBounty; viewer: ViewerState }) {
  const { t, locale } = useI18n();
  const b = t.bounties;
  const e = b.enter;
  const router = useRouter();
  const pages = useReePages(item.slug, viewer.rees, viewer.reesMore);
  const eligible = viewer.rees.filter((ree) => ree.refusal === null);
  const [picked, setPicked] = useState(eligible[0]?.id ?? '');
  const seen = useRef(new Map<string, ViewerRee>());
  for (const one of pages.list) seen.current.set(one.id, one);
  const shown = [...pages.list.filter((one) => one.refusal === null), ...pages.list.filter((one) => one.refusal !== null)];
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const none = eligible.length === 0;
  const ree = seen.current.get(picked) ?? null;
  const submit = async () => {
    if (!ree || !ack) return;
    setBusy(true);
    setError(null);
    const answer = await api<{ entryId?: string; error?: string }>(`/api/bounties/${encodeURIComponent(item.slug)}/entries`, { method: 'POST', json: { reeId: ree.id, acceptTerms: ack } });
    setBusy(false);
    if (answer.ok) {
      onClose();
      router.refresh();
      return;
    }
    setError(answer.data.error ?? 'failed');
  };
  const build = (
    <>
      <Link href="/rees/new" className="bt-opt">
        <b>
          <Icon name="plus" className="" />
          {e.build}
        </b>
        <span>{e.buildBody}</span>
      </Link>
      <Link href="/settings?tab=api" className="bt-opt">
        <b>
          <Icon name="term" className="" />
          {e.mcp}
        </b>
        <span>{e.mcpBody}</span>
      </Link>
    </>
  );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon="trophy"
      small={none}
      title={fill(e.title, { title: textIn(item.title, locale) })}
      subtitle={e.sub}
      footer={
        <>
          <Button look="white" onClick={onClose}>
            {e.cancel}
          </Button>
          {!none && (
            <Button look="primary" icon="trophy" busy={busy} disabled={!ree || ree.refusal !== null || !ack} onClick={submit}>
              {e.submit}
            </Button>
          )}
        </>
      }
    >
      {none ? (
        <div className="bt-dlg">
          <Note tone="info" icon="book">
            {e.none}
          </Note>
          <div className="bt-opts">{build}</div>
        </div>
      ) : (
        <div className="bt-dlg">
          {pages.searchable && <SearchField className="bt-ree-search" placeholder={e.search} value={pages.query} onChange={(event) => pages.setQuery(event.target.value)} />}
          {pages.searchable && pages.query.trim() && !pages.loading && shown.length === 0 && <p className="bt-fine">{e.noMatch}</p>}
          <ChoiceCards
            name="bounty-ree"
            column
            label={e.pick}
            value={picked}
            onChange={setPicked}
            items={shown.map((one) => ({
              value: one.id,
              lead: <ReeMarkAvatar ree={one} size={34} />,
              label: one.name,
              note: reeMeta(one, b),
              disabled: one.refusal !== null,
              why: one.refusal ? (
                <>
                  <Icon name="ban" className="" />
                  {whyNot(one, b, locale)}
                </>
              ) : undefined,
            }))}
          />
          {pages.more && (
            <Button look="white" small busy={pages.loading} onClick={pages.loadMore}>
              {e.more}
            </Button>
          )}
          {ree && !(ree.isPublic && ree.isPublished) && (
            <Note tone="warn" icon="globe">
              {fill(e.privateNote, { days: item.keepPublicDays })}
            </Note>
          )}
          <p className="bt-tip">
            <Icon name="plus" className="" />
            {e.notBuilt}
            <Link href="/rees/new" className="bt-textlink">
              {e.build}
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/settings?tab=api" className="bt-textlink">
              {e.mcp}
            </Link>
          </p>
          <dl className="bt-kv">
            <dt>{e.snapshot}</dt>
            <dd>{e.snapshotValue}</dd>
            <dt>{e.perRun}</dt>
            <dd>{fill(e.perRunValue, { fee: formatNumber(item.runFeeCredits, locale) })}</dd>
            <dt>{e.runs}</dt>
            <dd>{fill(e.runsValue, { n: item.maxRunsPerUser, gap: gapWords(item.runCooldownMinutes, b) })}</dd>
            <dt>{e.paidFrom}</dt>
            <dd>{spendOrderWords(viewer.balance, b, locale)}</dd>
          </dl>
          <Checkbox checked={ack} onChange={(event) => setAck(event.target.checked)}>
            {e.ack}
          </Checkbox>
          {error && (
            <Note tone="err" role="alert">
              {b.errors[error as keyof Words['errors']] ?? b.errors.failed}
            </Note>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** What an appeal is about: one failed run, or the entry's rejection; and until when it may be made. */
export type AppealTarget = { runId: string; until: string } | { entryId: string; until: string };

/**
 * 申诉框 (v47 `appeal`): why, up to 1,000 characters. It calls phase 5's
 * `POST /api/bounties/appeals`; its refusals are said in words.
 */
export function AppealDialog({ target, onClose, now }: { target: AppealTarget | null; onClose: () => void; now: number }) {
  const { t, locale } = useI18n();
  const a = t.bounties.appeal;
  const router = useRouter();
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooLong = note.length > BOUNTY_LIMITS.appealChars;
  const close = () => {
    setError(null);
    onClose();
  };
  const submit = async () => {
    if (!target) return;
    const text = note.trim();
    if (!text || tooLong) {
      setError('invalid_note');
      return;
    }
    setBusy(true);
    setError(null);
    const { until: _until, ...about } = target;
    const answer = await api<{ error?: string }>('/api/bounties/appeals', { method: 'POST', json: { ...about, note: text } });
    setBusy(false);
    if (answer.ok) {
      setNote('');
      onClose();
      router.refresh();
      return;
    }
    setError(answer.data.error ?? 'failed');
  };
  const known = error && error in a.errors ? (error as keyof typeof a.errors) : error ? 'failed' : null;
  return (
    <Dialog
      open={target !== null}
      onClose={close}
      icon="msg"
      small
      title={target && 'runId' in target ? a.runTitle : a.title}
      subtitle={target ? fill(a.sub, { date: formatShortDate(target.until, now, locale) }) : undefined}
      footer={
        <>
          <Button look="white" onClick={close}>
            {a.cancel}
          </Button>
          <Button look="primary" icon="send" busy={busy} onClick={submit}>
            {a.submit}
          </Button>
        </>
      }
    >
      <div className="bt-dlg">
        <Field id={id} label={a.why} note={a.limit} error={known ? a.errors[known] : undefined}>
          <Textarea id={id} name="appeal" rows={5} value={note} maxLength={BOUNTY_LIMITS.appealChars} onChange={(event) => setNote(event.target.value)} aria-invalid={known === 'invalid_note' || undefined} />
        </Field>
        <p className="bt-fine">{a.fine}</p>
      </div>
    </Dialog>
  );
}
