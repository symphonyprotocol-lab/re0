'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, useTransition, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { POST_MAX_ANSWERS, POST_QUESTION_MAX, PRIVATE_POST_SUGGESTIONS, type PrivateReeOption } from '@/lib/domain/post';
import { openingAsk, openingAskFrom, preloadsAskBox } from '@/components/ask/compose-link';
import { HOME_DRAFT, keepAskDraft, readAskDraft, typedOnHome, type AskDraft, type AskOwner } from '@/components/ask/drafts';
import { afterRefusal, HOME_LOGIN, homeSearchHref, homeSend, lookUpMatches, matchedFrom, privateReesRequest, quickAsker, shouldLookUp, type Preview } from '@/components/ask/flow';
import { composeHref, privateMaxCost, publishedPostHref, type AskVisibility } from '@/components/ask/rules';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Tag } from '@/components/ui/kit/showcase';
import { Button, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { isEnterKey } from '@/lib/client/ime';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';

/** Typing has stopped for this long: look for Rees. Previews have their own limit, so searching always has room (lib/services/home.ts `allowPreview`). */
const FIND_DELAY_MS = 800;
/** One letter finds nothing useful. */
const FIND_MIN = 2;
const PLACEHOLDER_MS = 3_500;
const NO_DRAFT: AskDraft = { text: '', visibility: 'public' };

type Found = { for: string } & Preview;

interface HomeAskProps {
  /** Real public questions that fit a chip. */
  samples: string[];
  /** The signed-in account, whose draft this box may show; null for a visitor. */
  owner: AskOwner;
  paused: boolean;
  /** Shown under the examples, and like them only while nothing is typed: the earning row. */
  idle?: ReactNode;
}

/**
 * 首页's box (v45). It only asks: while something is typed it previews the
 * Rees that can answer, and offers to ask in public or privately (the post
 * window, with the question already in it) or, to a visitor, to sign in.
 *
 * Enter and 发送 ask at once, signed in (`homeSend`): in public by default,
 * the post opening as soon as it is made; with a private draft, the Rees
 * shown at the prices shown, or the private window while they are not. No
 * Ree for the text: the search's empty state, `/explore?q=…`, and nothing
 * is charged. A visitor's 发送 searches, or signs in first for a private
 * draft. One press sends once (`quickAsker`), and nothing about it is in an
 * address. A search is the only way the text gets into one, and only a
 * public draft has one (`homeSearchHref`). The preview sends it in a body,
 * and 公开问, 私下问 and 登录后提问 keep it in this tab (`HOME_DRAFT`).
 * After signing in it is back in the box, not sent.
 */
export function HomeAsk(props: HomeAskProps) {
  /* Reading the address's parameters suspends where it is not known yet. */
  return (
    <Suspense fallback={<Box key={props.owner ?? 'visitor'} {...props} params="" />}>
      <WithParams {...props} />
    </Suspense>
  );
}

function WithParams(props: HomeAskProps) {
  /* Another account looking at the page gets a new box: nothing typed in this one is left on screen. */
  return <Box key={props.owner ?? 'visitor'} {...props} params={useSearchParams().toString()} />;
}

function Box({ samples, owner, paused, idle, params }: HomeAskProps & { params: string }) {
  const { t, locale } = useI18n();
  const h = t.home;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const box = useRef<HTMLTextAreaElement>(null);
  /* What was typed and what it was saved as, together: what a press does and what the box says it does both come from here. Editing a private draft keeps it private. */
  const [draft, setDraft] = useState<AskDraft>(NO_DRAFT);
  const { text: question, visibility } = draft;
  /* The private window is on its way: another press does not open it again. */
  const [opening, startOpening] = useTransition();
  /* 发送 is asking, or looking for the Rees first: the box waits, and another press does nothing. The ref knows at once, before a render. */
  const [asking, setAsking] = useState(false);
  const pressed = useRef(false);
  const [ask] = useState(() => quickAsker({ fetch: (url, init) => fetch(url, init), mint: () => crypto.randomUUID() }));
  const [problem, setProblem] = useState<{ text: string; tone: 'err' | 'warn'; topUp: boolean } | null>(null);
  /* An input method is still composing a word. */
  const [composing, setComposing] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [focused, setFocused] = useState(false);
  const [placeholder, setPlaceholder] = useState(0);
  const examples = Object.values(h.placeholders) as string[];
  const text = question.trim();
  const n = (value: number) => formatNumber(value, locale);

  /* The same question as the post window's: put back on arriving, and as the window closes. */
  const windowOpen = new URLSearchParams(params).has('compose');
  useEffect(() => {
    if (windowOpen) return;
    setDraft(readAskDraft(HOME_DRAFT, owner) ?? NO_DRAFT);
  }, [windowOpen, owner]);

  const save = (next: AskDraft) => {
    setDraft(next);
    keepAskDraft(HOME_DRAFT, owner, next);
  };
  const write = (value: string) => {
    setProblem(null);
    save(typedOnHome(visibility, value));
  };

  /* What each text found, so going back to one does not ask again. */
  const [seen] = useState(() => new Map<string, Found>());
  useEffect(() => {
    const before = seen.get(text);
    if (before && found?.for !== text) return setFound(before);
    if (windowOpen || !shouldLookUp({ text, composing, min: FIND_MIN, done: (done) => found?.for === done })) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const next = await lookUpMatches(text, { fetch, signal: controller.signal }).catch(() => null);
      if (!next || controller.signal.aborted) return;
      if (next.state === 'found') seen.set(text, { for: text, ...next });
      setFound({ for: text, ...next });
    }, FIND_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, windowOpen, composing, found?.for, seen]);

  /* The examples take turns while the box is empty and nobody is in it. */
  const still = Boolean(question) || focused || paused;
  useEffect(() => {
    if (still || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setPlaceholder((value) => value + 1), PLACEHOLDER_MS);
    return () => clearInterval(timer);
  }, [still]);

  /* A private draft's Rees: the first matches, at what each answer costs this account, for the text they were found for. 发送 asks them at these prices, once they are on screen. */
  const matchesNow = found?.for === text && found.state === 'found' ? found.matches : null;
  const privateIds = visibility === 'private' && owner !== null && matchesNow ? matchesNow.items.slice(0, PRIVATE_POST_SUGGESTIONS).map((ree) => ree.id) : [];
  const [priced, setPriced] = useState<{ for: string; rees: PrivateReeOption[] } | null>(null);
  /* Looked up again for other text, even when the same Rees were found for it. */
  const privateKey = privateIds.length > 0 ? JSON.stringify([text, privateIds]) : '';
  useEffect(() => {
    if (!privateKey) return;
    const [forText, ids] = JSON.parse(privateKey) as [string, string[]];
    let live = true;
    fetch(privateReesRequest(ids), { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? (response.json() as Promise<{ items: PrivateReeOption[] }>) : null))
      .then((body) => live && body && setPriced({ for: forText, rees: body.items }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [privateKey]);
  const rees = privateKey && priced?.for === text ? priced.rees : null;

  const matched = matchedFrom(found?.for === text ? found : null);
  const send = homeSend({ draft, owner, pathname, params, matched, rees });
  /* What the box says about a private draft, and 发送's name then; null for a public one. */
  const priv = !send || visibility !== 'private' ? null : send.to === 'ask' ? h.private.ask.map((line) => fill(line, { credits: n(privateMaxCost(send.form.rees)) })) : send.to === 'login' || send.to === 'window' ? h.private[send.to] : null;
  const sendLabel = owner !== null && visibility === 'public' && text ? fill(h.sendPublic, { max: POST_MAX_ANSWERS, fee: QUERY_BASE_FEE }) : priv?.[1];

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!send || opening || pressed.current) return;
    pressed.current = true;
    setProblem(null);
    let plan = send;
    if (plan.to === 'look') {
      /* Pressed before the preview had looked: look now, then ask or search. The box waits, so the text is the one looked up. */
      setAsking(true);
      const looked = await lookUpMatches(text, { fetch });
      const next: Found = { for: text, ...looked };
      if (looked.state === 'found') seen.set(text, next);
      setFound(next);
      plan = homeSend({ draft, owner, pathname, params, matched: matchedFrom(looked), rees }) ?? plan;
    }
    if (plan.to === 'ask') {
      setAsking(true);
      const reply = await ask(plan.form);
      if (reply.ok) {
        /* Asked: the box stays busy until the post's page opens, and the draft is gone, so coming back shows an empty box. */
        keepAskDraft(HOME_DRAFT, owner, null);
        router.push(publishedPostHref(locale, reply.id));
        return;
      }
      const after = afterRefusal(t, locale, plan.form.rees, reply.refusal ?? {});
      /* A price went up: the new one is shown, and the next 发送 agrees to it. */
      if (visibility === 'private' && reply.refusal?.error === 'price_changed') setPriced({ for: text, rees: after.rees });
      setProblem(after.problem);
      setAsking(false);
      pressed.current = false;
      return;
    }
    setAsking(false);
    pressed.current = false;
    if (plan.to === 'look') return;
    if (plan.to === 'search') return router.push(plan.href);
    save(draft);
    if (plan.to === 'login') return router.push(plan.href);
    /* Whatever was pressed, closing the window goes back to the box. */
    if (box.current) {
      box.current.focus({ preventScroll: true });
      openingAskFrom(box.current);
    }
    const href = plan.href;
    startOpening(() => router.push(href, { scroll: false }));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    /* Shift+Enter is a new line. */
    if (!isEnterKey(event)) return;
    event.preventDefault();
    void submit();
  };

  /* Fewer letters than a search needs, or an answer for other text: still finding, with the last matches left in place until there are new ones. */
  const finding = Array.from(text).length >= FIND_MIN && found?.for !== text;
  const matches = text && found?.state === 'found' ? found.matches : null;
  const seeAll = matches && homeSearchHref({ text: found!.for, visibility });
  const status = !text ? h.idle : finding ? h.finding : found?.for !== text ? h.idle : found.state === 'paused' && priv ? h.pausedPrivate : found.state !== 'found' ? h[found.state] : found.matches.total > 0 ? fill(plural(found.matches.total, h.found), { n: n(found.matches.total) }) : h.none;
  const act = (as: AskVisibility, icon: 'globe' | 'lock') => (
    <Link
      href={composeHref(pathname, params, { compose: as })}
      scroll={false}
      className={`front-act${as === 'public' ? ' is-first' : ''}`}
      onClick={(event) => {
        save({ text: question, visibility: as });
        openingAsk(event);
      }}
      {...preloadsAskBox}
    >
      <b>
        <Icon name={icon} className="" />
        {h.acts[as][0]}
      </b>
      <small>{fill(h.acts[as][1]!, { max: POST_MAX_ANSWERS, fee: QUERY_BASE_FEE })}</small>
    </Link>
  );

  return (
    <>
      <form role="search" className="front-box" aria-busy={asking || undefined} onSubmit={(event) => void submit(event)}>
        <div className="front-box-row">
          <Icon name="search" className="" />
          <textarea
            ref={box}
            id="front-question"
            rows={2}
            aria-label={h.label}
            aria-describedby={priv ? 'front-private' : undefined}
            placeholder={examples[placeholder % examples.length]}
            value={question}
            maxLength={POST_QUESTION_MAX + 50}
            enterKeyHint={priv ? 'go' : owner !== null ? 'send' : 'search'}
            readOnly={asking}
            autoComplete="off"
            onFocus={() => {
              setFocused(true);
              if (send?.to === 'window') preloadsAskBox.onFocus();
            }}
            onBlur={() => setFocused(false)}
            onChange={(event) => write(event.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
          />
        </div>
        {priv && (
          <p id="front-private" className="front-private ui-small">
            <Icon name="lock" className="" />
            {priv[0]}
          </p>
        )}
        <div className="front-box-bar">
          <span className={matches && !finding && matches.total > 0 ? 'front-found' : 'ui-small'} role="status">
            {finding ? <i className="ui-spinner" aria-hidden="true" /> : matches && matches.total > 0 && <Icon name="search" className="" />}
            {status}
          </span>
          <Button look="primary" type="submit" icon="send" disabled={!text} busy={opening || asking} aria-label={sendLabel} title={sendLabel} {...(send?.to === 'window' ? preloadsAskBox : {})}>
            {h.send}
          </Button>
        </div>
        {problem && (
          <Note tone={problem.tone} role="alert">
            {problem.text} {problem.topUp && <Link href="/settings?tab=balance">{t.posts.composer.topUpGo}</Link>}
          </Note>
        )}

        {text && (
          <div className="front-drop">
            {matches && matches.total > 0 ? (
              <>
                <div className="front-drop-head">
                  <span className="ui-micro">{h.canAnswer}</span>
                  {seeAll && (
                    <Link href={seeAll} prefetch={false} className="ui-link">
                      {fill(h.seeAll, { n: n(matches.total) })}
                      <Icon name="arrow" className="" />
                    </Link>
                  )}
                </div>
                <ul className="front-matches" aria-busy={finding}>
                  {matches.items.map((ree) => (
                    <li key={ree.id}>
                      <Link href={`/r/${ree.slug}`} prefetch={false} className="front-match">
                        <ReeMarkAvatar ree={ree} />
                        <span>
                          <b title={ree.name}>{ree.name}</b>
                          <small>{fill(ree.mine ? h.byMine : ree.official ? h.by : h.byShared, { name: ree.ownerName, n: n(ree.answers) })}</small>
                        </span>
                        {ree.mine ? (
                          <Tag>{h.mine}</Tag>
                        ) : ree.official ? (
                          <Tag tone="ok">{h.official}</Tag>
                        ) : (
                          ree.positiveRate !== null && <Tag>{fill(h.helpful, { n: ree.positiveRate })}</Tag>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              /* Room for what is about to be found, so the buttons under it stay where they are. */
              finding && <div className="front-matches-wait" aria-hidden="true" />
            )}
            <div className="front-acts">
              {owner !== null ? (
                <>
                  {act('public', 'globe')}
                  {act('private', 'lock')}
                </>
              ) : (
                <>
                  <Link rel="nofollow" href={HOME_LOGIN} className="front-act is-first">
                    <b>
                      <Icon name="door" className="" />
                      {h.acts.login[0]}
                    </b>
                    <small>{h.acts.login[1]}</small>
                  </Link>
                  <Link href="/explore" className="front-act">
                    <b>
                      <Icon name="compass" className="" />
                      {h.acts.browse[0]}
                    </b>
                    <small>{h.acts.browse[1]}</small>
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </form>

      {!text && (
        <div className="front-chips" role="group" aria-label={h.chips}>
          {samples.map((sample) => (
            <button
              key={sample}
              type="button"
              className="ui-chip is-float"
              title={sample}
              onClick={() => {
                write(sample);
                box.current?.focus();
              }}
            >
              <Icon name="chat" className="" />
              <span>{sample}</span>
            </button>
          ))}
          <Link href="/explore" className="ui-chip is-float">
            {h.all}
            <Icon name="arrow" className="" />
          </Link>
        </div>
      )}
      {!text && idle}
    </>
  );
}
