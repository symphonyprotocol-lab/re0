'use client';

import { useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { POST_QUESTION_MAX, REE_ASK_ANCHOR, type PrivateReeOption } from '@/lib/domain/post';
import { askDraftKey, keepAskDraft, readAskDraft, type AskDraft, type AskOwner } from '@/components/ask/drafts';
import type { AskVisibility } from '@/components/ask/rules';
import { PrivatePostForm, PublicPostForm } from '@/components/posts/composer';
import { VisitorAsk } from '@/components/posts/visitor-ask';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Icon } from '@/components/ui/icons';
import './posts.css';

/** A question picked elsewhere on the page (the share page's 可以这样问它) put into the box: `{ slug, text }`. */
const ASK_PREFILL_EVENT = 're0:ask-prefill';

/** Bring the box into view with its question in focus; with `text`, that question goes in first. */
export function focusAsk(slug: string, text?: string): void {
  if (text !== undefined) window.dispatchEvent(new CustomEvent(ASK_PREFILL_EVENT, { detail: { slug, text } }));
  requestAnimationFrame(() => {
    const box = document.getElementById(REE_ASK_ANCHOR);
    box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box?.querySelector('textarea')?.focus({ preventScroll: true });
  });
}

/**
 * 向 {name} 提问 (稿 2, sections 5 and 6): the box a share page and a Ree page
 * end with, this Ree already named, and who sees it -- 公开帖子 (a public
 * post naming the Ree, which answers first; others may join) or 私密提问 (a
 * private post asking this Ree at its shown price; more may be added). The
 * forms are the composer's own. A visitor sees the same box with
 * 登录后提问: what they wrote and chose waits in this tab's session storage
 * and is put back when they come back signed in. From a share page
 * (`share`), a published post is that page's conversion. On a share page
 * whose owner lets visitors ask (`visitorAsk`), a visitor asks right here
 * instead (visitor-ask.tsx), a public post by 访客 the owner pays for.
 */
export function ReeAsk(props: ReeAskProps) {
  /* Another account looking at the page gets a new box: nothing typed in this one is left on screen. */
  return <ReeAskBox key={props.owner ?? 'visitor'} {...props} />;
}

interface ReeAskProps {
  /** The account looking at the page, or null for a visitor: whose draft the box may show. */
  owner: AskOwner;
  ree: { id: string; slug: string; name: string };
  /** This Ree as the private form lists it, at the viewer's price. */
  option: PrivateReeOption;
  /** It answers public posts; when not, only 私密提问 is offered. */
  takesPosts: boolean;
  signedIn: boolean;
  loginHref: string;
  /** The share page's slug: report a published post as its conversion. */
  share?: string | null;
  /** The share page of a Ree whose owner lets signed-out visitors ask (lib/domain/visitor-ask.ts). */
  visitorAsk?: boolean;
}

function ReeAskBox({ owner, ree, option, takesPosts, signedIn, loginHref, share = null, visitorAsk = false }: ReeAskProps) {
  const { t } = useI18n();
  const a = t.posts.ask;
  const [visibility, setVisibility] = useState<AskVisibility>(takesPosts ? 'public' : 'private');
  const [text, setText] = useState('');
  /* Bumped when a kept draft comes back, so the form starts again with it. */
  const [generation, setGeneration] = useState(0);
  const draft = useRef<AskDraft>({ text: '', visibility });

  useEffect(() => {
    const kept = readAskDraft(askDraftKey(ree.slug), owner);
    if (!kept) return;
    const shown = { text: kept.text, visibility: takesPosts ? kept.visibility : 'private' } as AskDraft;
    draft.current = shown;
    setText(shown.text);
    setVisibility(shown.visibility);
    setGeneration((value) => value + 1);
    if (window.location.hash === `#${REE_ASK_ANCHOR}`) document.getElementById(REE_ASK_ANCHOR)?.scrollIntoView({ block: 'center' });
  }, [ree.slug, takesPosts, owner]);

  useEffect(() => {
    const prefill = (event: Event) => {
      const detail = (event as CustomEvent<{ slug?: string; text?: string }>).detail;
      if (detail?.slug !== ree.slug || typeof detail.text !== 'string') return;
      const next = { ...draft.current, text: detail.text.slice(0, POST_QUESTION_MAX) };
      draft.current = next;
      setText(next.text);
      setGeneration((value) => value + 1);
      keepAskDraft(askDraftKey(ree.slug), owner, next);
    };
    window.addEventListener(ASK_PREFILL_EVENT, prefill);
    return () => window.removeEventListener(ASK_PREFILL_EVENT, prefill);
  }, [ree.slug, owner]);

  const remember = (change: Partial<AskDraft>) => {
    draft.current = { ...draft.current, ...change };
    if (change.text !== undefined) setText(change.text);
    if (change.visibility) setVisibility(change.visibility);
    /* Signed in, a draft only matters until it is sent; a visitor's must outlive the sign-in. */
    keepAskDraft(askDraftKey(ree.slug), owner, draft.current);
  };

  const published = (id: string) => {
    keepAskDraft(askDraftKey(ree.slug), owner, null);
    if (share) {
      void fetch(`/api/share/${encodeURIComponent(share)}/conversion`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ postId: id }), keepalive: true }).catch(() => undefined);
    }
  };

  const head = (
    <div className="ask-vis" role="radiogroup" aria-label={a.visibility}>
      {(['public', 'private'] as const).map((key) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={visibility === key}
          disabled={key === 'public' && !takesPosts}
          title={key === 'public' && !takesPosts ? fill(a.noPosts, { name: ree.name }) : undefined}
          onClick={() => remember({ visibility: key })}
        >
          <Icon name={key === 'public' ? 'globe' : 'lock'} className="" />
          {key === 'public' ? a.public : a.private}
        </button>
      ))}
    </div>
  );
  const placeholder = fill(a.placeholder, { name: ree.name });

  return (
    <section id={REE_ASK_ANCHOR} className="post-ask scroll-mt-24" aria-label={fill(a.heading, { name: ree.name })}>
      <div className="post-composer">
        <span className="grid size-10 place-items-center rounded-full bg-soft text-blue">
          <Icon name="chat" className="size-4" />
        </span>
        {!signedIn && visitorAsk ? (
          <VisitorAsk
            slug={ree.slug}
            name={ree.name}
            text={text}
            onTextChange={(value) => remember({ text: value, visibility: 'public' })}
            loginHref={loginHref}
            onSignIn={() => keepAskDraft(askDraftKey(ree.slug), owner, draft.current)}
            head={
              <div className="ree-pick">
                <span className="fu-chip ask-chip">
                  <Icon name="at" className="size-3.5" />
                  {ree.name}
                </span>
                <span className="visitor-ask-badge">
                  <Icon name="globe" className="size-3" />
                  {t.posts.visitorAsk.badge}
                </span>
              </div>
            }
          />
        ) : !signedIn ? (
          <div className="post-form">
            {head}
            <div className="ree-pick">
              <span className="fu-chip ask-chip">
                <Icon name="at" className="size-3.5" />
                {ree.name}
              </span>
            </div>
            <textarea aria-label={fill(a.heading, { name: ree.name })} placeholder={placeholder} value={text} maxLength={POST_QUESTION_MAX + 50} onChange={(event) => remember({ text: event.target.value })} />
            <p className="post-hint">{a.visitorHint}</p>
            <div className="post-composer-foot">
              <small className="post-cost">{fill(a.visitorCost, { fee: QUERY_BASE_FEE })}</small>
              <Link rel="nofollow" href={loginHref} className="btn btn-sm ml-auto" onClick={() => keepAskDraft(askDraftKey(ree.slug), owner, draft.current)}>
                {a.signIn}
              </Link>
            </div>
          </div>
        ) : visibility === 'public' ? (
          <PublicPostForm key={`public:${generation}`} mention={{ id: ree.id, name: ree.name }} head={head} placeholder={placeholder} question={text} onQuestionChange={(value) => remember({ text: value })} onPublished={published} />
        ) : (
          <PrivatePostForm key={`private:${generation}`} rees={[option]} head={head} placeholder={placeholder} question={text} onQuestionChange={(value) => remember({ text: value })} onPublished={published} />
        )}
      </div>
    </section>
  );
}

