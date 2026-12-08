'use client';

import { useRef, useState, type FormEvent } from 'react';
import { AuthorAvatar } from '@/components/content/post-parts';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, buttonClass, Field, fieldNote, Note, StateCard, Textarea } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber, formatRelative, plural } from '@/i18n/format';
import { REE_COMMENT_MAX_LENGTH, REE_COMMENTS_ANCHOR, reeCommentContent, type ReeComment, type ReeCommentPage } from '@/lib/domain/ree-comment';
import './ree-page.css';

export type CommentIssue = 'loadError' | 'publishError' | 'invalid' | 'expired' | 'unavailable' | 'rateLimited' | 'removeError';

/** What a refused comment says. */
export function publishIssue(status: number): CommentIssue {
  return status === 401 ? 'expired' : status === 404 ? 'unavailable' : status === 422 ? 'invalid' : status === 429 ? 'rateLimited' : 'publishError';
}

/** What an unsent comment says before it goes (v48 cinvalid): nothing to send is the invalid note, the button stays pressable. */
export function draftIssue(draft: string): CommentIssue | null {
  return reeCommentContent(draft) ? null : 'invalid';
}

/** With a new comment on top, once: sending again after a lost answer gives the same one back. */
export function withComment(page: ReeCommentPage, comment: ReeComment): ReeCommentPage {
  return page.items.some((item) => item.id === comment.id) ? page : { ...page, items: [comment, ...page.items], total: page.total + 1 };
}

export function withoutComment(page: ReeCommentPage, id: string): ReeCommentPage {
  return page.items.some((item) => item.id === id) ? { ...page, items: page.items.filter((item) => item.id !== id), total: Math.max(0, page.total - 1) } : page;
}

/** A Ree's public comments. Whoever wrote one, or owns the Ree, may delete it. */
export function ReeComments({ reeId, initial, signedIn, loginHref, now: renderedAt }: { reeId: string; initial: ReeCommentPage; signedIn: boolean; loginHref: string; now: number }) {
  const { t, locale } = useI18n();
  const c = t.discover.public.comments;
  const [page, setPage] = useState(initial);
  const [now, setNow] = useState(renderedAt);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<'post' | 'load' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [issue, setIssue] = useState<CommentIssue | null>(null);
  const [posted, setPosted] = useState(false);
  /* The same words keep their id, so a comment whose answer was lost is not posted twice. */
  const attempt = useRef<{ id: string; content: string } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const content = reeCommentContent(draft);
  const endpoint = `/api/rees/${reeId}/comments`;

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    /* v48 cinvalid: 发表评论 stays pressable, and an empty comment says what is wanted. */
    if (!content) {
      setIssue(draftIssue(draft));
      return input.current?.focus({ preventScroll: true });
    }
    setPending('post');
    setPosted(false);
    setIssue(null);
    try {
      attempt.current = attempt.current?.content === content ? attempt.current : { id: crypto.randomUUID(), content };
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(attempt.current) });
      if (!response.ok) {
        if (response.status === 409) attempt.current = null;
        return setIssue(publishIssue(response.status));
      }
      const { comment } = (await response.json()) as { comment: ReeComment };
      setPage((current) => withComment(current, comment));
      attempt.current = null;
      setNow(Date.now());
      setDraft('');
      setPosted(true);
      input.current?.focus({ preventScroll: true });
    } catch {
      setIssue('publishError');
    } finally {
      setPending(null);
    }
  }

  async function remove(id: string) {
    if (removing) return;
    setRemoving(id);
    setIssue(null);
    try {
      const response = await fetch(`${endpoint}/${id}`, { method: 'DELETE' });
      /* Already gone is done. */
      if (!response.ok && response.status !== 404) return setIssue(response.status === 401 ? 'expired' : 'removeError');
      setPage((current) => withoutComment(current, id));
      /* The button that had the focus is gone with its comment. */
      list.current?.focus({ preventScroll: true });
    } catch {
      setIssue('removeError');
    } finally {
      setRemoving(null);
    }
  }

  async function more() {
    if (!page.next || pending) return;
    setPending('load');
    setIssue(null);
    try {
      const response = await fetch(`${endpoint}?before=${encodeURIComponent(page.next)}`);
      if (!response.ok) return setIssue(response.status === 404 ? 'unavailable' : 'loadError');
      const older = (await response.json()) as ReeCommentPage;
      setPage((current) => ({ ...older, items: [...current.items, ...older.items] }));
      setNow(Date.now());
    } catch {
      setIssue('loadError');
    } finally {
      setPending(null);
    }
  }

  return (
    <section id={REE_COMMENTS_ANCHOR} className="reepg-comments" aria-labelledby="reepg-comments">
      <header>
        <div className="reepg-comments-h">
          <h2 id="reepg-comments" aria-live="polite">
            {fill(plural(page.total, c.count), { n: formatNumber(page.total, locale) })}
          </h2>
          <span className="reepg-fine">{c.newestFirst}</span>
        </div>
        <p className="reepg-fine">{c.description}</p>
      </header>
      {signedIn ? (
        <form className="ui-card reepg-write" onSubmit={publish}>
          <Field id="reepg-comment" label={c.label} note={`${draft.length} / ${REE_COMMENT_MAX_LENGTH}`}>
            <Textarea
              id="reepg-comment"
              ref={input}
              rows={3}
              maxLength={REE_COMMENT_MAX_LENGTH}
              placeholder={c.placeholder}
              aria-describedby={fieldNote('reepg-comment')}
              aria-invalid={issue === 'invalid' ? true : undefined}
              readOnly={pending === 'post'}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setPosted(false);
                /* Typing answers the invalid note. */
                if (issue === 'invalid') setIssue(null);
              }}
            />
          </Field>
          {issue && issue !== 'removeError' && issue !== 'loadError' && (
            <Note tone="err" role="alert">
              {fill(c[issue], { max: REE_COMMENT_MAX_LENGTH })}{' '}
              {issue === 'expired' && (
                <Link rel="nofollow" href={loginHref}>
                  {c.signIn}
                </Link>
              )}
            </Note>
          )}
          <p role="status" className="reepg-posted">{posted && c.published}</p>
          <div className="reepg-write-foot">
            <span className="reepg-fine">{c.visibility}</span>
            <Button type="submit" look="primary" small icon="send" busy={pending === 'post'} disabled={Boolean(pending)}>
              {pending === 'post' ? c.publishing : c.publish}
            </Button>
          </div>
        </form>
      ) : (
        <div className="ui-note is-info reepg-signin">
          <Icon name="door" className="" />
          <span>
            <b>{c.signInHeading}</b>
            <br />
            {c.signInHint}
          </span>
          <Link rel="nofollow" href={loginHref} className={buttonClass('primary', { small: true })}>
            {c.signIn}
          </Link>
        </div>
      )}
      {issue === 'removeError' && (
        <Note tone="err" role="alert">
          {c.removeError}
        </Note>
      )}
      <div ref={list} tabIndex={-1} className="reepg-comment-list">
        {page.items.length === 0 ? (
          <StateCard icon="chat" title={c.emptyTitle} body={c.emptyBody} />
        ) : (
          <>
            <ul aria-label={c.list}>
              {page.items.map((comment) => (
                <li key={comment.id}>
                  <AuthorAvatar author={{ kind: 'user', name: comment.authorName, avatar: comment.authorAvatar, mine: false }} size={30} />
                  <div>
                    <div className="reepg-comment-by">
                      <b>{comment.authorName}</b>
                      <time dateTime={comment.createdAt} title={formatDateTime(comment.createdAt, locale)}>
                        {formatRelative(comment.createdAt, now, locale, c.justNow)}
                      </time>
                      {comment.canDelete && (
                        <button
                          type="button"
                          className="content-act"
                          aria-label={removing === comment.id ? c.removing : c.removeLabel}
                          title={c.removeLabel}
                          aria-busy={removing === comment.id}
                          disabled={removing !== null}
                          onClick={() => void remove(comment.id)}
                        >
                          <Icon name="trash" className="" />
                        </button>
                      )}
                    </div>
                    <p>{comment.content}</p>
                  </div>
                </li>
              ))}
            </ul>
            {issue === 'loadError' ? (
              <div className="reepg-lend">
                <p role="alert">{c.loadError}</p>
                <Button small disabled={Boolean(pending)} onClick={() => void more()}>
                  {t.common.actions.retry}
                </Button>
              </div>
            ) : page.next && (
              <div className="reepg-lend">
              <Button small busy={pending === 'load'} disabled={Boolean(pending)} onClick={() => void more()}>
                {pending === 'load' ? c.loading : c.more}
              </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
