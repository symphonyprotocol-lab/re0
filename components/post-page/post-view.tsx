'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { openingAsk, preloadsAskBox } from '@/components/ask/compose-link';
import { handOffAsk } from '@/components/ask/drafts';
import { composeHref } from '@/components/ask/rules';
import { AiGuide, AiRound, type AiGuideItem } from '@/components/content/ai-answer';
import { AnswerArticle, answerRee, WaitingAnswer, type AnswerActions } from '@/components/content/answer';
import { Action, actionClass, ConfirmAction } from '@/components/content/bits';
import { handoffParams } from '@/components/content/handoff-link';
import { PostImages } from '@/components/content/post-images';
import { PostList } from '@/components/content/post-list';
import { HashtagText, PostHelpful, PostMeta, PostSave, PostState, postLoginHref, QuoteCard, useCopyPostLink } from '@/components/content/post-parts';
import { SourcePanel } from '@/components/content/source-panel';
import { TopBar } from '@/components/content/top-bar';
import { FollowupBox, type FollowupBoxHandle } from '@/components/post-page/followup-box';
import { PaidRequests } from '@/components/post-page/paid-requests';
import { PublishDialog, RenameForm } from '@/components/post-page/private-tools';
import { ReePicker } from '@/components/post-page/ree-picker';
import { Round } from '@/components/post-page/round';
import { answersComing, answersShown, isLive, isMine, isSettled, listedRounds, POLL_MS, shownState, threadOf, unfoldFor, withAi, withRequests, withVote } from '@/components/post-page/rules';
import { Summary } from '@/components/post-page/summary';
import { useCalls } from '@/components/post-page/use-calls';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Menu } from '@/components/ui/kit/menu';
import { Badge, Button, buttonClass, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import type { CitationSnapshot } from '@/lib/domain/answer';
import { POST_TITLE_MAX, type FollowupView, type PaidRequestView, type PostAnswerView, type PostPage, type PostView as Post, type PrivateReeOption } from '@/lib/domain/post';
import './post-page.css';

type Reply = Record<string, unknown>;

/**
 * A post's page: the question, each Ree's answer with its sources, 圆桌总结,
 * then the follow-ups (追问) and the box to ask one. While anything is still
 * being written it asks for the post again.
 *
 * A private post, which only its author ever gets, has its own marks and
 * actions, and none of the public ones: no save, link, quote or report, and
 * no match scores, as its author chose the Rees.
 *
 * Another account looking at the page has to be given another `key`.
 */
export function PostView({ initial, quoting, viewerId, now }: {
  initial: Post;
  /** The posts that quote it, newest first. */
  quoting?: PostPage;
  viewerId: string | null;
  /** When the page was rendered, so the server and the browser say the same "3 小时前". */
  now: number;
}) {
  const { t, locale } = useI18n();
  const p = t.posts.page;
  const c = t.posts.card;
  const a = t.posts.ai;
  const f = t.posts.followups;
  const n = (value: number) => formatNumber(value, locale);
  const toast = useToast();
  const router = useRouter();
  const copyLink = useCopyPostLink(initial.id);
  const signedIn = viewerId !== null;
  const loginHref = postLoginHref(initial.id);

  /* ---- The post, as it changes ---- */

  const [post, setPost] = useState(initial);
  /* Counts the changes: what was asked for before one is older than it, and is dropped. So is an answer that comes after a later one's. */
  const changes = useRef(0);
  const asked = useRef(0);
  const taken = useRef(0);
  const change = useCallback((next: (current: Post) => Post) => {
    changes.current += 1;
    setPost(next);
  }, []);
  const refresh = useCallback(async () => {
    const at = changes.current;
    const turn = ++asked.current;
    try {
      const response = await fetch(`/api/posts/${initial.id}`, { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const next = (await response.json()) as Post;
      if (changes.current !== at || turn < taken.current) return;
      taken.current = turn;
      setPost(next);
    } catch {
      /* Offline: what is here stays, and it is asked for again. */
    }
  }, [initial.id]);

  useEffect(() => {
    if (isSettled(post, Date.now())) return;
    const timer = setInterval(() => {
      /* It may settle by itself: an AI answer is only waited for so long. */
      if (isSettled(post, Date.now())) clearInterval(timer);
      else void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [post, refresh]);

  /* The Rees beside the post and the balance are the server's. */
  const state = shownState(post);
  const seen = useRef(state);
  useEffect(() => {
    if (seen.current === state) return;
    seen.current = state;
    router.refresh();
  }, [state, router]);

  const { busy, run } = useCalls();
  /** One call to the server about `key`. `refused` has words for its error, or null for the usual ones. */
  function call(key: string, url: string, method: string, body: unknown, done: (reply: Reply) => void, refused?: (error: string) => string | null) {
    return run(key, async () => {
      try {
        const response = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        const reply = (await response.json().catch(() => ({}))) as Reply;
        if (response.ok) return done(reply);
        if (response.status === 402) return toast(fill(t.posts.composer.insufficient, { needed: n(Number(reply.needed) || 0), balance: n(Number(reply.balance) || 0) }));
        toast(refused?.(String(reply.error ?? '')) ?? t.common.errors.generic);
      } catch {
        toast(t.common.errors.generic);
      }
    });
  }

  /* ---- What it is ---- */

  const mine = isMine(post);
  const live = isLive(post);
  const isPrivate = post.visibility === 'private';
  const href = `/p/${post.id}`;
  const shown = answersShown(post.answers);
  const coming = answersComing(post.answers);
  const { rounds, aiRounds, numberOf } = threadOf(post);
  const askable = new Set(post.followupCandidates.map((entry) => entry.reeId));
  const ai = post.aiAnswer;

  /* ---- The thread, and the place an address points at ---- */

  const box = useRef<FollowupBoxHandle>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [threadOpen, setThreadOpen] = useState(false);
  const [aiRoundsOpen, setAiRoundsOpen] = useState(false);
  const [openRound, setOpenRound] = useState<string | null>(null);
  useEffect(() => {
    const unfold = () => {
      const where = unfoldFor(window.location.hash, initial);
      if (!where || !(where.thread || where.ai || where.round)) return;
      if (where.thread) setThreadOpen(true);
      if (where.ai) setAiRoundsOpen(true);
      if (where.round) setOpenRound(where.round);
      const id = window.location.hash.slice(1);
      requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' })));
    };
    unfold();
    window.addEventListener('hashchange', unfold);
    return () => window.removeEventListener('hashchange', unfold);
  }, [initial]);

  const hasBox = live && (shown.length > 0 || (isPrivate && post.answerState === 'done') || post.followupAiOnly);
  /* Nothing but the AI to ask: a public post's 继续问 AI, or a private thread no Ree is in. */
  const askAi = live && signedIn && (post.followupAiOnly || (mine && isPrivate && post.answerState === 'done' && post.followupCandidates.length === 0)) ? () => box.current?.focus() : undefined;

  /* ---- Answers ---- */

  const [source, setSource] = useState<{ citation: CitationSnapshot; answer: PostAnswerView } | null>(null);
  const onSource = (citation: CitationSnapshot, answer: PostAnswerView) => setSource({ citation, answer });

  const vote = (entry: PostAnswerView, as: 'helpful' | 'unhelpful') =>
    void call(entry.id, `/api/posts/answers/${entry.id}/${as}`, 'POST', { on: as === 'helpful' ? !entry.voted : !entry.unvoted }, (reply) => {
      change((current) =>
        withVote(current, entry.id, {
          helpful: Number(reply.helpful) || 0,
          voted: reply.voted === true,
          ...(as === 'unhelpful' ? { unhelpful: Number(reply.unhelpful) || 0, unvoted: reply.unvoted === true } : {}),
        }),
      );
      /* A first 有帮助 paid its starter task: the header shows it. */
      if (Number(reply.taskReward) > 0) router.refresh();
    });
  /* Without its source numbers, which mean nothing elsewhere. */
  const copyText = (entry: PostAnswerView) => void navigator.clipboard.writeText(entry.text.replace(/ ?\[\d{1,2}\]/g, '')).then(() => toast(p.answerCopied), () => toast(t.common.errors.generic));
  const quoteHref = (answerId?: string) => {
    const target = composeHref(href, '', { quote: post.id, ...(answerId ? { qa: answerId } : {}) });
    return signedIn ? target : `/login?returnTo=${encodeURIComponent(target)}`;
  };

  /** `open`: its round can be acted on. */
  const answer = (entry: PostAnswerView, open: boolean, first: boolean) => {
    const askMore = open && signedIn && live && askable.has(entry.reeId) && !post.followupBlocked ? () => box.current?.mention(entry.reeId) : undefined;
    const actions: AnswerActions = isPrivate
      ? { onHelpful: open ? () => vote(entry, 'helpful') : undefined, onUnhelpful: open ? () => vote(entry, 'unhelpful') : undefined, onCopyText: () => copyText(entry), onAskMore: askMore }
      : {
          onHelpful: open && signedIn ? () => vote(entry, 'helpful') : undefined,
          loginHref: open && !signedIn ? loginHref : undefined,
          onCopyLink: () => void copyLink(`a-${entry.id}`),
          onAskMore: askMore,
          /* Only someone else's post, and its first round. */
          quote: open && first && live && !mine ? { href: quoteHref(entry.id), nofollow: !signedIn, onFollow: signedIn ? openingAsk : undefined } : undefined,
          onReport: open ? () => void call(entry.id, `/api/posts/answers/${entry.id}/report`, 'POST', undefined, () => toast(p.reported)) : undefined,
        };
    return <AnswerArticle key={entry.id} answer={entry} isPrivate={isPrivate} busy={busy(entry.id)} actions={actions} onSource={onSource} />;
  };

  /* ---- Rees that wait for a price to be agreed to ---- */

  const [lacking, setLacking] = useState<string | null>(null);
  const agree = (entry: PaidRequestView, scope: string | null) =>
    void run(entry.id, async () => {
      const set = (next: Partial<PaidRequestView>) => change((current) => withRequests(current, scope, (entries) => entries.map((other) => (other.id === entry.id ? { ...other, ...next } : other))));
      try {
        const response = await fetch(`/api/posts/answers/${entry.id}/request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'agree', price: entry.price }) });
        const reply = (await response.json().catch(() => ({}))) as Reply;
        if (response.ok) {
          setLacking(null);
          set({ state: 'answering' });
        } else if (response.status === 402) {
          setLacking(entry.id);
          toast(fill(t.posts.composer.insufficient, { needed: n(Number(reply.needed) || 0), balance: n(Number(reply.balance) || 0) }));
        } else if (reply.error === 'price_changed') {
          /* Nothing was taken: it is agreed to again, or not. */
          const price = Number(reply.price) || entry.price;
          set({ price });
          toast(fill(p.paidChanged, { n: n(price) }));
        } else if (reply.error === 'already') {
          /* Agreed to in another tab. */
          await refresh();
        } else if (reply.error === 'unavailable' || response.status === 404) {
          toast(p.paidUnavailable);
          change((current) => withRequests(current, scope, (entries) => entries.filter((other) => other.id !== entry.id)));
        } else {
          toast(t.common.errors.generic);
        }
      } catch {
        toast(t.common.errors.generic);
      }
    });
  const decline = (entry: PaidRequestView, scope: string | null) =>
    void call(entry.id, `/api/posts/answers/${entry.id}/request`, 'POST', { action: 'decline' }, () => change((current) => withRequests(current, scope, (entries) => entries.filter((other) => other.id !== entry.id))));
  const requests = (entries: readonly PaidRequestView[], scope: string | null) => (
    <PaidRequests entries={entries} followup={scope !== null} lacking={lacking} busy={busy} onAgree={(entry) => agree(entry, scope)} onDecline={(entry) => decline(entry, scope)} />
  );

  /* ---- What its author can do ---- */

  const [renaming, setRenaming] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const update = (key: string, next: { pinned?: boolean; archived?: boolean; title?: string | null }, done?: () => void) =>
    void call(
      key,
      `/api/posts/${post.id}`,
      'PATCH',
      next,
      (reply) => {
        change((current) => ({ ...current, pinned: reply.pinned === true, archived: reply.archived === true, title: typeof reply.title === 'string' ? reply.title : null }));
        done?.();
      },
      (error) => (error === 'title_too_long' ? fill(p.renameTooLong, { n: POST_TITLE_MAX }) : null),
    );
  const closeRename = () => {
    setRenaming(false);
    more.current?.querySelector('button')?.focus();
  };
  const trash = (trashed: boolean) =>
    void call('trash', `/api/posts/${post.id}`, 'PATCH', { trashed }, () => {
      change((current) => ({ ...current, deleted: trashed }));
      toast(trashed ? t.postPage.trashed : t.postPage.restored);
    });
  /* 转为公开: another post, a copy of the question and the first round, under review. Once. */
  const publish = (anonymous: boolean) =>
    void call(
      'publish',
      `/api/posts/${post.id}/publish`,
      'POST',
      { anonymous },
      (reply) => {
        change((current) => ({ ...current, publishedCopyId: String(reply.id) }));
        setPublishing(false);
        toast(p.makePublicDone);
      },
      (error) => {
        if (error !== 'already') return null;
        setPublishing(false);
        void refresh();
        return p.madePublic;
      },
    );
  const summarize = () =>
    void call('summary', `/api/posts/${post.id}/summary`, 'POST', undefined, () => void refresh(), (error) => {
      if (error === 'already_summarized' || error === 'summary_running') void refresh();
      const words: Record<string, string> = {
        not_enough_answers: p.summaryNotEnough,
        already_summarized: p.summaryAlready,
        summary_running: p.summaryRunning,
        summary_rejected: p.summaryRejected,
        summary_failed: p.summaryFailed,
      };
      return words[error] ?? null;
    });

  /* ---- The ways from an AI answer to one with sources ---- */

  const [requesting, setRequesting] = useState(false);
  const requestRee = (option: PrivateReeOption) => {
    setRequesting(false);
    const words: Record<string, string> = a.requestErrors;
    void call(option.reeId, `/api/posts/${post.id}/ree-request`, 'POST', { reeId: option.reeId }, (reply) => {
      toast(fill(reply.state === 'awaiting' ? a.requestWaiting : a.requestSent, { name: option.reeName }));
      void refresh();
    }, (error) => words[error] ?? null);
  };
  /* A new public post with this question in it. Only from a public post: what is private stays in its thread. */
  const anew = (question: string): Pick<AiGuideItem, 'href' | 'onFollow'> => ({
    href: composeHref(href, '', handoffParams('public')),
    onFollow: (event: MouseEvent<HTMLElement>) => {
      handOffAsk(viewerId, { text: question, visibility: 'public' });
      openingAsk(event);
    },
  });
  const privateGuide: AiGuideItem[] = [
    { icon: 'plus', title: a.addRee, body: a.addReeBody, onClick: () => box.current?.addRee() },
    { icon: 'text', title: a.rephrase, body: a.rephrasePrivateBody, onClick: () => box.current?.focus() },
  ];
  const guide: AiGuideItem[] = isPrivate
    ? privateGuide
    : [
        { icon: 'text', title: t.postPage.rephrase, body: a.rephraseBody, ...anew([post.question, post.detail].filter(Boolean).join('\n')) },
        { icon: 'at', title: a.mention, body: a.mentionBody, onClick: () => setRequesting((current) => !current) },
        { icon: 'plus', title: a.create, body: a.createBody, href: '/rees/new' },
      ];
  const roundGuide = (round: FollowupView): AiGuideItem[] =>
    isPrivate
      ? privateGuide
      : [
          { icon: 'text', title: t.postPage.postAnew, body: a.postAnewBody, ...anew(round.question) },
          { icon: 'at', title: a.mention, body: a.mentionFollowupBody, href: '/rees' },
        ];

  const roundOf = (round: FollowupView) => (
    <Round
      /* Opened by its address after it was drawn, it starts again, unfolded. */
      key={`${round.id}:${openRound === round.id}`}
      round={round}
      number={numberOf.get(round.id)}
      postId={post.id}
      isPrivate={isPrivate}
      now={now}
      open={openRound === round.id}
      busy={busy(round.id)}
      guide={roundGuide(round)}
      onAskAi={askAi}
      onAi={(next) => change((current) => withAi(current, round.id, next))}
      onRefresh={() => void refresh()}
      onDelete={() =>
        void call(round.id, `/api/posts/followups/${round.id}`, 'DELETE', undefined, () => {
          change((current) => ({ ...current, followups: current.followups.filter((entry) => entry.id !== round.id) }));
          toast(f.deleted);
        })
      }
      onReport={() => void call(round.id, `/api/posts/followups/${round.id}/report`, 'POST', undefined, () => toast(f.reported))}
      answer={(entry, open) => answer(entry, open, false)}
    >
      {requests(round.paidRequests, round.id)}
    </Round>
  );

  const menuItem = (icon: IconName, label: string, onClick: () => void, key?: string) => (
    <button type="button" role="menuitem" className="ui-menu-item" disabled={key !== undefined && busy(key)} onClick={onClick}>
      <Icon name={icon} className="" />
      {label}
    </button>
  );
  const heading = isPrivate && post.title ? post.title : post.question;

  return (
    <>
      <TopBar anchor={title}>
        <div className="thinbar-id">
          <b>{heading}</b>
          <small>
            <Badge icon={isPrivate ? 'lock' : 'globe'}>{isPrivate ? p.privateBadge : t.posts.mine.public}</Badge>
          </small>
        </div>
        {hasBox &&
          !post.followupBlocked &&
          (signedIn ? (
            <Button look="primary" small icon="reply" onClick={() => box.current?.focus()}>
              {f.title}
            </Button>
          ) : (
            <Link rel="nofollow" href={loginHref} className={buttonClass('primary', { small: true })}>
              {t.posts.followupComposer.signIn}
            </Link>
          ))}
      </TopBar>

      {post.deleted && (
        <Note tone="warn" icon="trash">
          {p.trashedNote}{' '}
          <Button look="white" small busy={busy('trash')} onClick={() => trash(false)}>
            {p.restore}
          </Button>
        </Note>
      )}

      <header className="postpg-q">
        <PostMeta post={post} now={now} avatar={34} />
        {/* The page's h1: the question, or a private post's new title with the question after it. */}
        <h1 ref={title} className="postpg-title">
          {isPrivate && post.title ? post.title : <HashtagText text={post.question} channels={post.channels} />}
        </h1>
        {isPrivate && post.title && <p className="postpg-detail">{post.question}</p>}
        {post.detail && (
          <p className="postpg-detail">
            <HashtagText text={post.detail} channels={post.channels} />
          </p>
        )}
        <PostImages images={post.images} />
        {post.quote && <QuoteCard quote={post.quote} now={now} />}
        {renaming && live && (
          <RenameForm
            initial={post.title ?? post.question}
            busy={busy('rename')}
            onSave={(next) => update('rename', { title: next || null }, closeRename)}
            onClose={closeRename}
          />
        )}
        <div className="postpg-acts">
          {!isPrivate && <PostHelpful post={post} signedIn={signedIn} loginHref={loginHref} onChange={(next) => change((current) => ({ ...current, ...next }))} />}
          {shown.length > 0 ? (
            <a
              href="#answers"
              className={actionClass()}
              title={c.answers}
              aria-label={`${c.answers} ${n(post.answered)}`}
              onClick={(event) => {
                const target = document.getElementById('answers');
                if (!target || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                /* Not one more step to go back through. */
                event.preventDefault();
                target.scrollIntoView({ block: 'start' });
                window.history.replaceState(null, '', '#answers');
              }}
            >
              <Icon name="chat" className="" />
              {n(post.answered)}
            </a>
          ) : (
            <span className="pcard-number" title={c.answers}>
              <Icon name="chat" className="" />
              {n(post.answered)}
            </span>
          )}
          {!isPrivate && (
            <>
              <PostSave post={post} signedIn={signedIn} loginHref={loginHref} onChange={(saved) => change((current) => ({ ...current, saved }))} />
              <Action icon="link" title={c.share} label={c.share} onClick={() => void copyLink()} />
              {live && !mine && (
                <>
                  <Link
                    rel={signedIn ? undefined : 'nofollow'}
                    href={quoteHref()}
                    scroll={!signedIn}
                    className={actionClass()}
                    title={t.posts.quote.quotePostHint}
                    {...(signedIn ? { onClick: openingAsk, ...preloadsAskBox } : {})}
                  >
                    <Icon name="quote" className="" />
                    {t.posts.quote.quotePost}
                  </Link>
                  <ConfirmAction
                    icon="info"
                    label={p.reportPost}
                    confirmLabel={p.report}
                    question={p.reportPostConfirm}
                    disabled={busy('report-post')}
                    onConfirm={() => void call('report-post', `/api/posts/${post.id}/report`, 'POST', undefined, () => toast(p.reportedPost))}
                  />
                </>
              )}
            </>
          )}
          {post.publishedCopyId && (
            <Link href={`/p/${post.publishedCopyId}`} className={actionClass()}>
              <Icon name="globe" className="" />
              {p.madePublic}
            </Link>
          )}
          {mine && !post.deleted && (
            <div ref={more} className="postpg-more">
              <Menu
                label={t.postPage.more}
                triggerClassName={actionClass()}
                busy={busy('trash')}
                trigger={
                  <>
                    <Icon name="chevronDown" className="" />
                    {t.postPage.more}
                  </>
                }
              >
                {isPrivate && live && (
                  <>
                    {menuItem('pin', post.pinned ? p.unpin : p.pin, () => update('pin', { pinned: !post.pinned }), 'pin')}
                    {menuItem('archive', post.archived ? p.unarchive : p.archive, () => update('archive', { archived: !post.archived }), 'archive')}
                    {menuItem('text', p.rename, () => setRenaming(true), 'rename')}
                    {!post.publishedCopyId && menuItem('globe', p.makePublic, () => setPublishing(true), 'publish')}
                  </>
                )}
                {menuItem('trash', p.trash, () => trash(true))}
              </Menu>
            </div>
          )}
        </div>
        {isPrivate && post.archived && !post.deleted && <p className="ui-small">{p.archivedNote}</p>}
      </header>

      {ai && shown.length === 0 && (ai.state === 'answered' || ai.state === 'running') ? (
        /* No Ree answered: the AI did, and here are the ways to one that can. */
        <>
          <Note icon="clock">{isPrivate ? (post.candidates === 0 ? a.stateAiOnly : a.statePrivate) : mine ? a.state : a.stateOthers}</Note>
          <AiRound ai={ai} postId={post.id} onAskAi={askAi} onChange={(next) => change((current) => withAi(current, null, next))} onRefresh={() => void refresh()} />
          {mine && live && ai.state === 'answered' && (
            <AiGuide items={guide}>
              {requesting && <ReePicker title={a.requestTitle} exclude={[]} scope="post" onPick={requestRee} onClose={() => setRequesting(false)} />}
            </AiGuide>
          )}
        </>
      ) : (
        <>
          <PostState post={post} />
          {ai?.state === 'skipped_balance' && shown.length === 0 && (
            <AiRound ai={ai} postId={post.id} onChange={(next) => change((current) => withAi(current, null, next))} onRefresh={() => void refresh()} />
          )}
        </>
      )}

      {shown.length > 0 && (
        <div id="answers" className="postpg-head">
          <h2 className="ui-h2">{fill(p.answersHeading, { n: n(shown.length) })}</h2>
          <p className="ui-small">{isPrivate ? fill(p.chosenNote, { n: n(post.answers.length) }) : post.candidates > 0 && fill(p.matchedNote, { candidates: n(post.candidates) })}</p>
        </div>
      )}
      <Summary
        post={post}
        answers={shown.length}
        canWrite={mine && live && shown.length >= 2 && post.answerState === 'done'}
        busy={busy('summary')}
        onWrite={summarize}
        onSource={onSource}
      />
      {shown.map((entry) => answer(entry, live, true))}
      {coming.map((entry) => (
        <WaitingAnswer key={entry.id} ree={answerRee(entry)} />
      ))}

      {/* A Ree has answered since: the AI's are kept, folded, under them. */}
      {ai?.folded && shown.length > 0 && <AiRound ai={ai} postId={post.id} onChange={(next) => change((current) => withAi(current, null, next))} onRefresh={() => void refresh()} />}
      {aiRounds.length > 0 && (
        <>
          {/* One button, open or closed, so it keeps the focus. */}
          <button type="button" className="ans-fold" aria-expanded={aiRoundsOpen} onClick={() => setAiRoundsOpen(!aiRoundsOpen)}>
            <Icon name="chevronDown" className="" />
            {aiRoundsOpen ? a.aiRoundsFold : fill(a.aiRoundsFolded, { n: n(aiRounds.length) })}
          </button>
          {aiRoundsOpen && (
            <section className="postpg-thread" aria-label={a.aiRoundsTitle}>
              {aiRounds.map(roundOf)}
            </section>
          )}
        </>
      )}

      {!isPrivate && post.answerState === 'done' && post.skipped > 0 && post.answered > 0 && <p className="ui-small">{fill(p.skipped, { n: n(post.skipped) })}</p>}
      {mine && post.spent !== null && post.spent > 0 && <p className="ui-small">{fill(isPrivate ? p.privateSpent : p.spent, { n: n(post.spent) })}</p>}
      {mine && live && post.paidRequests.length > 0 && requests(post.paidRequests, null)}

      {(rounds.length > 0 || hasBox) && (
        <section className="postpg-thread" aria-label={f.title}>
          {numberOf.size > 0 && <h2 className="ui-h2">{fill(f.heading, { n: n(numberOf.size) })}</h2>}
          {listedRounds(rounds, threadOpen).map((entry) =>
            'fold' in entry ? (
              <button key="fold" type="button" className="ans-fold" onClick={() => setThreadOpen(true)}>
                <Icon name="chevronDown" className="" />
                {fill(f.more, { n: n(entry.fold) })}
              </button>
            ) : (
              roundOf(entry)
            ),
          )}
          {hasBox && (
            <FollowupBox
              ref={box}
              postId={post.id}
              isPrivate={isPrivate}
              aiOnly={post.followupAiOnly}
              candidates={post.followupCandidates}
              signedIn={signedIn}
              loginHref={loginHref}
              blocked={post.followupBlocked}
              onAsked={() => void refresh()}
            />
          )}
        </section>
      )}

      {quoting && quoting.items.length > 0 && (
        <section className="postpg-quotes" aria-labelledby="quoted-by">
          <h2 id="quoted-by" className="ui-h2">
            {fill(t.posts.quote.quotedBy, { n: n(post.quotes) })}
          </h2>
          <PostList tab="latest" quotes={post.id} initial={quoting} now={now} signedIn={signedIn} />
        </section>
      )}

      <PublishDialog open={publishing} busy={busy('publish')} onClose={() => setPublishing(false)} onPublish={publish} />
      <SourcePanel citation={source?.citation ?? null} ree={source ? answerRee(source.answer) : null} onClose={() => setSource(null)} />
    </>
  );
}
