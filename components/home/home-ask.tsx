'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { QUERY_BASE_FEE } from '@/lib/constants';
import type { HomeMatches } from '@/lib/domain/home';
import { POST_MAX_ANSWERS, POST_QUESTION_MAX } from '@/lib/domain/post';
import { explorePath } from '@/lib/domain/explore';
import { openingAsk, preloadsAskBox } from '@/components/ask/compose-link';
import { HOME_DRAFT, keepAskDraft, readAskDraft, typedOnHome, type AskOwner } from '@/components/ask/drafts';
import { previewRequest, shouldLookUp } from '@/components/ask/flow';
import { composeHref, type AskVisibility } from '@/components/ask/rules';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { isEnterKey } from '@/lib/client/ime';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/** Typing has stopped for this long: look for Rees. Previews have their own limit, so searching always has room (lib/services/home.ts `allowPreview`). */
const FIND_DELAY_MS = 800;
/** One letter finds nothing useful. */
const FIND_MIN = 2;
const PLACEHOLDER_MS = 3_500;

type Found = { for: string } & ({ state: 'found'; matches: HomeMatches } | { state: 'paused' | 'limited' | 'failed' });

interface HomeAskProps {
  /** Real public questions that fit a chip. */
  samples: string[];
  /** The signed-in account, whose draft this box may show; null for a visitor. */
  owner: AskOwner;
  paused: boolean;
}

/**
 * 首页's box (v45). It only asks: while something is typed it previews the
 * Rees that can answer, and offers to ask in public or privately (the post
 * window, with the question already in it) or, to a visitor, to sign in.
 *
 * Enter and 发送 search: they open `/explore?q=…`, as v45 has it, an address
 * that can be shared and gone back to. That is the only way the text gets
 * into an address. The preview sends it in a body, and 公开问, 私下问 and
 * 登录后提问 keep it in this tab (`HOME_DRAFT`), so a question on its way to
 * being a private one never is. After signing in it is back in the box, not
 * sent.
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

function Box({ samples, owner, paused, params }: HomeAskProps & { params: string }) {
  const { t, locale } = useI18n();
  const h = t.home;
  const router = useNavigationRouter();
  const pathname = usePathname();
  const box = useRef<HTMLTextAreaElement>(null);
  const [question, setQuestion] = useState('');
  /* What the draft was saved as: editing a private one here keeps it private. */
  const saved = useRef<AskVisibility>('public');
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
    const draft = readAskDraft(HOME_DRAFT, owner);
    setQuestion(draft?.text ?? '');
    saved.current = draft?.visibility ?? 'public';
  }, [windowOpen, owner]);

  const write = (value: string) => {
    setQuestion(value);
    const draft = typedOnHome(saved.current, value);
    saved.current = draft.visibility;
    keepAskDraft(HOME_DRAFT, owner, draft);
  };

  /* What each text found, so going back to one does not ask again. */
  const [seen] = useState(() => new Map<string, Found>());
  useEffect(() => {
    const before = seen.get(text);
    if (before && found?.for !== text) return setFound(before);
    if (windowOpen || !shouldLookUp({ text, composing, min: FIND_MIN, done: (done) => found?.for === done })) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { url, init } = previewRequest(text);
        const response = await fetch(url, { ...init, signal: controller.signal });
        const reply = (await response.json()) as HomeMatches & { error?: string };
        if (controller.signal.aborted) return;
        const next: Found = response.ok ? { for: text, state: 'found', matches: reply } : { for: text, state: reply.error === 'preview_limited' ? 'paused' : response.status === 429 ? 'limited' : 'failed' };
        if (next.state === 'found') seen.set(text, next);
        setFound(next);
      } catch {
        if (!controller.signal.aborted) setFound({ for: text, state: 'failed' });
      }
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

  const search = explorePath({ q: text, category: null, sort: 'active' });
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (text) router.push(search);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    /* Shift+Enter is a new line. */
    if (!isEnterKey(event)) return;
    event.preventDefault();
    submit();
  };

  /* Fewer letters than a search needs, or an answer for other text: still finding, with the last matches left in place until there are new ones. */
  const finding = Array.from(text).length >= FIND_MIN && found?.for !== text;
  const matches = text && found?.state === 'found' ? found.matches : null;
  const status = !text ? h.idle : finding ? h.finding : found?.for !== text ? h.idle : found.state !== 'found' ? h[found.state] : found.matches.total > 0 ? fill(h.found, { n: n(found.matches.total) }) : h.none;
  const act = (visibility: AskVisibility, icon: 'globe' | 'lock') => (
    <Link
      href={composeHref(pathname, params, { compose: visibility })}
      scroll={false}
      className={`front-act${visibility === 'public' ? ' is-first' : ''}`}
      onClick={(event) => {
        saved.current = visibility;
        keepAskDraft(HOME_DRAFT, owner, { text: question, visibility });
        openingAsk(event);
      }}
      {...preloadsAskBox}
    >
      <b>
        <Icon name={icon} className="" />
        {h.acts[visibility][0]}
      </b>
      <small>{fill(h.acts[visibility][1]!, { max: POST_MAX_ANSWERS, fee: QUERY_BASE_FEE })}</small>
    </Link>
  );

  return (
    <>
      <form role="search" className="front-box" onSubmit={submit}>
        <div className="front-box-row">
          <Icon name="search" className="" />
          <textarea
            ref={box}
            id="front-question"
            rows={2}
            aria-label={h.label}
            placeholder={examples[placeholder % examples.length]}
            value={question}
            maxLength={POST_QUESTION_MAX + 50}
            enterKeyHint="search"
            autoComplete="off"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(event) => write(event.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
          />
        </div>
        <div className="front-box-bar">
          <span className={matches && !finding && matches.total > 0 ? 'front-found' : 'ui-small'} role="status">
            {finding ? <i className="ui-spinner" aria-hidden="true" /> : matches && matches.total > 0 && <Icon name="search" className="" />}
            {status}
          </span>
          <Button look="primary" type="submit" icon="send" disabled={!text}>
            {h.send}
          </Button>
        </div>

        {text && (
          <div className="front-drop">
            {matches && matches.total > 0 ? (
              <>
                <div className="front-drop-head">
                  <span className="ui-micro">{h.canAnswer}</span>
                  <Link href={explorePath({ q: found!.for, category: null, sort: 'active' })} prefetch={false} className="ui-link">
                    {fill(h.seeAll, { n: n(matches.total) })}
                    <Icon name="arrow" className="" />
                  </Link>
                </div>
                <ul className="front-matches" aria-busy={finding}>
                  {matches.items.map((ree) => (
                    <li key={ree.id}>
                      <Link href={`/r/${ree.slug}`} prefetch={false} className="front-match">
                        <ReeMarkAvatar ree={ree} />
                        <span>
                          <b title={ree.name}>{ree.name}</b>
                          <small>{fill(h.by, { name: ree.ownerName, n: n(ree.answers) })}</small>
                        </span>
                        {ree.mine ? (
                          <span className="ui-badge">{h.mine}</span>
                        ) : ree.official ? (
                          <span className="ui-badge is-ok">{h.official}</span>
                        ) : (
                          ree.positiveRate !== null && <span className="ui-badge">{fill(h.helpful, { n: ree.positiveRate })}</span>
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
                  <Link rel="nofollow" href="/login?returnTo=%2F" className="front-act is-first">
                    <b>
                      <Icon name="user" className="" />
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
              className="ui-chip"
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
          <Link href="/explore" className="ui-chip">
            {h.all}
            <Icon name="arrow" className="" />
          </Link>
        </div>
      )}
    </>
  );
}
