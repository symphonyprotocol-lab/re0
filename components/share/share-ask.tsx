'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { AskBox, PREFILL_EVENT, prefillAsk, type AskRee } from '@/components/ask/ask-box';
import { askDraftKey, keepPublicAskDraft, readPublicAskDraft } from '@/components/ask/drafts';
import { useVisitorAsk, VisitorAsked, VisitorAskForm } from '@/components/posts/visitor-ask';
import { REE_ASK_ANCHOR, POST_QUESTION_MAX } from '@/lib/domain/post';
import { Icon } from '@/components/ui/icons';

/** Bring the box into view with its question in focus. */
function focusBox() {
  const box = document.getElementById(REE_ASK_ANCHOR);
  box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  box?.querySelector('textarea')?.focus({ preventScroll: true });
}

/** A question picked elsewhere on the page goes into the box, which takes focus. */
function fillBox(slug: string, question: string) {
  prefillAsk(askDraftKey(slug), question);
  requestAnimationFrame(focusBox);
}

/** 向它提问 and 向 {name} 提问: to the box, its question in focus. Without script, a link to `#ask`. */
export function AskJump({ className, children }: { className: string; children: ReactNode }) {
  return (
    <a
      href={`#${REE_ASK_ANCHOR}`}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        focusBox();
      }}
    >
      {children}
    </a>
  );
}

/** 问问这个 under a product feature: its question put into the box. */
export function AskAbout({ slug, question, children }: { slug: string; question: string; children: ReactNode }) {
  return (
    <a
      href={`#${REE_ASK_ANCHOR}`}
      className="ui-link"
      onClick={(event) => {
        event.preventDefault();
        fillBox(slug, question);
      }}
    >
      {children}
      <Icon name="arrow" className="" />
    </a>
  );
}

/**
 * 向 {name} 提问 (the mock-up's `#shAsk`): the heading, what asking costs,
 * the box, then 可以这样问它, whose questions go into it. Signed in, or a
 * visitor where the owner does not pay, the box is the site's own ask box
 * with this Ree named (a visitor's has 登录后提问 and keeps the draft). On a
 * Ree whose owner lets visitors ask, a visitor asks right here instead, and
 * this browser's questions follow in a card of their own.
 *
 * A post published from here is the share page's conversion (`conversion`).
 */
export function ShareAsk({ slug, ree, owner, heading, lede, topicsLabel, topics, ready, visitorAsk, loginHref, conversion }: {
  slug: string;
  ree: AskRee;
  owner: string | null;
  heading: string;
  lede: string;
  topicsLabel: string;
  topics: string[];
  ready: boolean;
  /** A visitor on a Ree whose owner lets visitors ask. */
  visitorAsk: boolean;
  /** Where a visitor signs in, coming back to the box. */
  loginHref: string;
  conversion: boolean;
}) {
  const published = (id: string) => {
    if (!conversion) return;
    void fetch(`/api/share/${encodeURIComponent(slug)}/conversion`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ postId: id }), keepalive: true }).catch(() => undefined);
  };
  return visitorAsk && ready ? (
    <VisitorShareAsk slug={slug} name={ree.name} heading={heading} lede={lede} topicsLabel={topicsLabel} topics={topics} loginHref={loginHref} />
  ) : (
    <section id={REE_ASK_ANCHOR} className="shp-card" aria-labelledby="shp-ask">
      <h2 id="shp-ask">{heading}</h2>
      <p className="pub-fine">{lede}</p>
      {ready && <AskBox owner={owner} ree={ree} draftKey={askDraftKey(slug)} loginHref={owner ? null : loginHref} onPublished={published} shareLabels />}
      <Topics slug={slug} label={topicsLabel} topics={topics} live={ready} />
    </section>
  );
}

function VisitorShareAsk({ slug, name, heading, lede, topicsLabel, topics, loginHref }: { slug: string; name: string; heading: string; lede: string; topicsLabel: string; topics: string[]; loginHref: string }) {
  const ask = useVisitorAsk(slug);
  const id = useId();
  const key = askDraftKey(slug);
  const [text, setText] = useState('');
  const write = (value: string) => {
    setText(value);
    keepPublicAskDraft(key, null, value);
  };

  /* What was typed before comes back (a public draft only: the Ree page's box keeps a private one under the same key); a question picked on the page goes in. */
  useEffect(() => {
    const kept = readPublicAskDraft(key, null);
    if (kept) setText(kept.text);
    const prefill = (event: Event) => {
      const detail = (event as CustomEvent<{ draftKey?: string; text?: string }>).detail;
      if (detail?.draftKey !== key || typeof detail.text !== 'string') return;
      const value = detail.text.slice(0, POST_QUESTION_MAX);
      setText(value);
      keepPublicAskDraft(key, null, value);
    };
    window.addEventListener(PREFILL_EVENT, prefill);
    return () => window.removeEventListener(PREFILL_EVENT, prefill);
  }, [key]);

  const stopped = Boolean(ask.status?.blocked) || ask.sending;
  return (
    <>
      <section id={REE_ASK_ANCHOR} className="shp-card" aria-labelledby="shp-ask">
        <h2 id="shp-ask">{heading}</h2>
        <p className="pub-fine">{lede}</p>
        <VisitorAskForm ask={ask} id={id} name={name} text={text} onTextChange={write} loginHref={loginHref} onSignIn={() => keepPublicAskDraft(key, null, text)} />
        <Topics slug={slug} label={topicsLabel} topics={topics} live={!stopped} />
      </section>
      <VisitorAsked ask={ask} name={name} />
    </>
  );
}

/** 可以这样问它: each question goes into the box; when the box cannot take one, they are only shown. */
function Topics({ slug, label, topics, live }: { slug: string; label: string; topics: string[]; live: boolean }) {
  if (!topics.length) return null;
  return (
    <div className="shp-topics">
      <b>{label}</b>
      <ul>
        {topics.map((question) => (
          <li key={question}>
            {live ? (
              <button type="button" className="ui-chip" onClick={() => fillBox(slug, question)}>
                {question}
              </button>
            ) : (
              <span className="ui-chip">{question}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
