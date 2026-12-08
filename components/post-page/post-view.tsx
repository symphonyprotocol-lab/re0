'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { openingAsk, preloadsAskBox } from '@/components/ask/compose-link';
import { handOffAsk } from '@/components/ask/drafts';
import { composeHref } from '@/components/ask/rules';
import { AiGuide, AiRound, type AiGuideItem } from '@/components/content/ai-answer';
import { ThreadHeading } from '@/components/content/thread-card';
import { AnswerArticle, answerRee, useReeNote, WaitingAnswer, type AnswerActions } from '@/components/content/answer';
import { Action, actionClass } from '@/components/content/bits';
import { handoffParams } from '@/components/content/handoff-link';
import { PostImages } from '@/components/content/post-images';
import { authorName, HashtagText, PostMeta, PostSave, PostState, postLoginHref, QuoteStrip, useCopyPostLink, Visibility } from '@/components/content/post-parts';
import { SourcePanel } from '@/components/content/source-panel';
import { TopBar } from '@/components/content/top-bar';
import { FollowupBox, type FollowupBoxHandle } from '@/components/post-page/followup-box';
import { PaidRequests } from '@/components/post-page/paid-requests';
import { PublishDialog, RenameForm, ReportDialog } from '@/components/post-page/private-tools';
import { ReePicker } from '@/components/post-page/ree-picker';
import { Round } from '@/components/post-page/round';
import { answersComing, answersShown, isLive, isMine, isSettled, listedRounds, longThread, POLL_MS, shownState, threadOf, unfoldFor, withAi, withRequests, withVote } from '@/components/post-page/rules';
import { SuggestedRees, useSuggestedRees } from '@/components/post-page/suggested-rees';
import { Summary } from '@/components/post-page/summary';
import { useCalls } from '@/components/post-page/use-calls';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Menu } from '@/components/ui/kit/menu';
import { Button, buttonClass, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative, plural } from '@/i18n/format';
import { QUERY_BASE_FEE } from '@/lib/constants';
import type { CitationSnapshot } from '@/lib/domain/answer';
import { POST_TITLE_MAX, type FollowupView, type PaidRequestView, type PostAnswerView, type PostPage, type PostView as Post, type PrivateReeOption, type SuggestedRee } from '@/lib/domain/post';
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
  const w = t.postPage;
  const reeNote = useReeNote();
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
  const long = longThread(rounds);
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
  const answer = (entry: PostAnswerView, open: boolean, tags: { mentioned: boolean; added: boolean } = { mentioned: false, added: false }) => {
    const askMore = open && signedIn && live && askable.has(entry.reeId) && !post.followupBlocked ? () => box.current?.mention(entry.reeId) : undefined;
    const actions: AnswerActions = isPrivate
      ? { onHelpful: open ? () => vote(entry, 'helpful') : undefined, onUnhelpful: open ? () => vote(entry, 'unhelpful') : undefined, onCopy: () => copyText(entry), onAskMore: askMore }
      : {
          onHelpful: open && signedIn ? () => vote(entry, 'helpful') : undefined,
          /* As on a private post: whoever may mark it 有帮助 (mock-up v47 #qa-follow, #qa-mine). */
          onUnhelpful: open && signedIn ? () => vote(entry, 'unhelpful') : undefined,
          loginHref: open && !signedIn ? loginHref : undefined,
          onCopy: () => copyText(entry),
          /* Any round of a post others can see (mock-up v47: only a private post has no 引用). */
          quote: open && live ? { href: quoteHref(entry.id), nofollow: !signedIn, onFollow: signedIn ? openingAsk : undefined } : undefined,
          onAskMore: askMore,
          /* Not on one's own post. */
          onReport: open && !mine ? () => void call(entry.id, `/api/posts/answers/${entry.id}/report`, 'POST', undefined, () => toast(p.reported)) : undefined,
        };
    return <AnswerArticle key={entry.id} answer={entry} mentioned={tags.mentioned} added={tags.added} busy={busy(entry.id)} actions={actions} onSource={onSource} />;
  };

  /* ---- Rees that wait for a price to be agreed to ---- */

  const [lacking, setLacking] = useState<string | null>(null);
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set());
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
          setChanged((current) => new Set([...current, entry.id]));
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
    <PaidRequests entries={entries} lacking={lacking} changed={changed} busy={busy} onAgree={(entry) => agree(entry, scope)} onDecline={(entry) => decline(entry, scope)} />
  );

  /* ---- What its author can do ---- */

  const [renaming, setRenaming] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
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
      toast(trashed ? w.trashed : w.restored);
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
      },
      (error) => {
        if (error !== 'already') return null;
        setPublishing(false);
        void refresh();
        return p.madePublic;
      },
    );
  const reportPost = () =>
    void call('report-post', `/api/posts/${post.id}/report`, 'POST', undefined, () => {
      setReporting(false);
      toast(p.reportedPost);
    });
  const summarize = () =>
    void call(
      'summary',
      `/api/posts/${post.id}/summary`,
      'POST',
      undefined,
      () => {
        setSummaryError(null);
        void refresh();
      },
      (error) => {
        if (error === 'already_summarized' || error === 'summary_running') void refresh();
        /* Nothing was taken: said where it is tried again. */
        if (error === 'summary_failed' || error === 'summary_rejected') {
          setSummaryError(error === 'summary_failed' ? p.summaryFailed : p.summaryRejected);
          return '';
        }
        const words: Record<string, string> = { not_enough_answers: p.summaryNotEnough, already_summarized: p.summaryAlready, summary_running: p.summaryRunning };
        return words[error] ?? null;
      },
    );

  /* ---- The ways from an AI answer to one with sources ---- */

  const [requesting, setRequesting] = useState(false);
  /* The author's own public post no Ree answered, the AI's answer under it: the Rees that may know (v48 `.qa-guide`). */
  const suggesting = mine && live && !isPrivate && shown.length === 0 && ai?.state === 'answered';
  const suggested = useSuggestedRees(post.id, suggesting);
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
  /* "这些 Ree 可能知道": asked through "请 Ree 回答" like a Ree from the picker, at its price; one asked leaves the list. */
  const askSuggested = (ree: SuggestedRee, asked: () => void) => {
    const words: Record<string, string> = a.requestErrors;
    void call(ree.reeId, `/api/posts/${post.id}/ree-request`, 'POST', { reeId: ree.reeId }, (reply) => {
      asked();
      toast(fill(reply.state === 'awaiting' ? a.requestWaiting : a.requestSent, { name: ree.reeName }));
      void refresh();
    }, (error) => {
      if (error === 'already') asked();
      return words[error] ?? null;
    });
  };
  const question = [post.question, post.detail].filter(Boolean).join('\n');
  /* Back to the box under it; where there is none, a new public post with the question in it. */
  const rephrase: AiGuideItem = { icon: 'pen', title: w.rephrase, body: w.rephraseBody, ...(hasBox && signedIn ? { onClick: () => box.current?.focus() } : anew(question)) };
  const privateLead: AiGuideItem[] = [
    { icon: 'plus', title: a.addRee, body: a.addReeBody, onClick: () => box.current?.addRee() },
    { icon: 'globe', title: a.postAnew, body: a.postAnewBody, ...anew(question) },
  ];
  /*
   * v48: 换个说法再问 and 自己建一个讲这个的 Ree under the suggested Rees. Where
   * the search suggests none (or cannot run), "@ 一个 Ree" stays, so a Ree
   * can still be picked by name.
   */
  const noSuggestions = suggested.entry.state === 'failed' || (suggested.entry.state === 'ready' && suggested.entry.rees.length === 0);
  const guide: AiGuideItem[] = isPrivate
    ? [rephrase]
    : [
        rephrase,
        { icon: 'plus', title: w.build, body: w.buildBody, href: '/rees/new' },
        ...(noSuggestions ? [{ icon: 'at', title: a.mention, body: a.mentionBody, onClick: () => setRequesting((current) => !current) } satisfies AiGuideItem] : []),
      ];
  const roundGuide = (round: FollowupView): AiGuideItem[] =>
    isPrivate
      ? [...privateLead.slice(0, 1), rephrase]
      : [
          { icon: 'globe', title: w.postAnew, body: a.postAnewBody, ...anew(round.question) },
          { icon: 'at', title: a.mention, body: a.mentionFollowupBody, href: '/rees' },
        ];

  const firstRees = new Set(post.answers.map((entry) => entry.reeId));
  const roundOf = (round: FollowupView) => (
    <Round
      /* Opened by its address after it was drawn, it starts again, unfolded. */
      key={`${round.id}:${openRound === round.id}`}
      round={round}
      brief={long}
      number={numberOf.get(round.id)}
      postId={post.id}
      isPrivate={isPrivate}
      first={firstRees}
      signedIn={signedIn}
      open={openRound === round.id}
      busy={busy(round.id)}
      guide={roundGuide(round)}
      onAi={(next) => change((current) => withAi(current, round.id, next))}
      onRefresh={() => void refresh()}
      onDelete={() =>
        void call(round.id, `/api/posts/followups/${round.id}`, 'DELETE', undefined, () => {
          change((current) => ({ ...current, followups: current.followups.filter((entry) => entry.id !== round.id) }));
          toast(f.deleted);
        })
      }
      onReport={() => void call(round.id, `/api/posts/followups/${round.id}/report`, 'POST', undefined, () => toast(f.reported))}
      answer={(entry, open, tags) => answer(entry, open && live, tags)}
    >
      {requests(round.paidRequests, round.id)}
    </Round>
  );

  const menuItem = (label: string, onClick: () => void, key?: string, danger = false) => (
    <button type="button" role="menuitem" className={`ui-menu-item${danger ? ' is-danger' : ''}`} disabled={key !== undefined && busy(key)} onClick={onClick}>
      {label}
    </button>
  );
  const heading = isPrivate && post.title ? post.title : post.question;
  /* Shown to everyone it may be shown to: not under review, refused, taken down or in the trash. */
  const visible = live && !post.deleted;
  const generating = post.status === 'published' && post.answerState !== 'done';
  const aiShown = Boolean(ai && shown.length === 0 && (ai.state === 'answered' || ai.state === 'running'));
  /* A private post no Ree was chosen for: only the AI answers it. */
  const aiOnlyPrivate = isPrivate && post.candidates === 0 && post.answers.length === 0;
  /* The Rees its author chose, with those added in its follow-ups. */
  const chosen = new Set([...post.answers, ...post.followups.flatMap((round) => round.answers)].map((entry) => entry.reeId)).size;
  const banner = (tone: 'info' | 'err' | 'warn' | 'ok', icon: IconName, words: ReactNode, action?: ReactNode, role?: 'status') => (
    <div className="postpg-ban">
      <Note tone={tone} icon={icon} role={role}>
        {words}
        {action}
      </Note>
    </div>
  );

  return (
    <>
      <TopBar anchor={title}>
        <div className="thinbar-id">
          <b>{heading}</b>
          <small>
            <Visibility isPrivate={isPrivate} />
            <span className="postpg-bar-cost">{mine ? fill(w.spent, { n: n(post.spent ?? 0) }) : fill(w.followPrice, { n: n(QUERY_BASE_FEE) })}</span>
          </small>
        </div>
        {hasBox &&
          !post.followupBlocked &&
          !generating &&
          (signedIn ? (
            <Button look="primary" small icon="chat" onClick={() => box.current?.focus()}>
              {w.jump}
            </Button>
          ) : (
            <Link rel="nofollow" href={loginHref} className={buttonClass('primary', { small: true })}>
              <Icon name="door" className="" />
              {w.visitorGo}
            </Link>
          ))}
      </TopBar>

      {post.deleted && banner('warn', 'trash', p.trashedNote, <Button look="secondary" small icon="undo" busy={busy('trash')} onClick={() => trash(false)}>{p.restore}</Button>)}
      {!post.deleted && post.status === 'pending' && banner('info', 'shield', c.pending)}
      {!post.deleted && post.status === 'rejected' && banner('err', 'close', c.rejected)}
      {!post.deleted && post.status === 'hidden' && (post.hiddenBy === 'reports' ? banner('warn', 'alert', c.hiddenReports) : banner('err', 'eyeOff', c.hiddenAdmin))}
      {visible && isPrivate && post.pinned && banner('info', 'check', t.posts.mine.pinned)}
      {visible && isPrivate && post.archived && banner('info', 'check', p.archivedNote)}
      {visible &&
        post.publishedCopyId &&
        banner(
          'ok',
          'check',
          p.makePublicDone,
          <Link href={`/p/${post.publishedCopyId}`} className={buttonClass('secondary', { small: true })}>
            {p.madePublic}
            <Icon name="arrow" className="" />
          </Link>,
        )}

      <header className="postpg-q">
        <PostMeta post={post} now={now} page />
        {isPrivate && post.title && <span className="postpg-ttl">{post.title}</span>}
        {/* The page's h1: the question. A private post's new title is above it. */}
        <h1 ref={title} className="postpg-title">
          <HashtagText text={post.question} channels={post.channels} />
        </h1>
        {post.detail && (
          <p className="postpg-detail">
            <HashtagText text={post.detail} channels={post.channels} />
          </p>
        )}
        <PostImages images={post.images} />
        {post.quote && <QuoteStrip quote={post.quote} />}
        <div className="postpg-acts">
          {!isPrivate && visible && (
            <>
              <PostSave post={post} signedIn={signedIn} loginHref={loginHref} withLabel onChange={(saved) => change((current) => ({ ...current, saved }))} />
              <Action icon="share" onClick={() => void copyLink()}>
                {w.share}
              </Action>
              <Link
                rel={signedIn ? undefined : 'nofollow'}
                href={quoteHref()}
                scroll={!signedIn}
                className={actionClass()}
                title={t.posts.quote.quotePostHint}
                {...(signedIn ? { onClick: openingAsk, ...preloadsAskBox } : {})}
              >
                {w.quotePost}
              </Link>
              {signedIn && !mine && (
                <Action disabled={busy('report-post')} onClick={() => setReporting(true)}>
                  {p.reportPost}
                </Action>
              )}
            </>
          )}
          {mine && !post.deleted && (
            <div ref={more} className="postpg-more">
              <Menu
                label={w.more}
                triggerClassName={actionClass()}
                busy={busy('trash')}
                trigger={
                  <>
                    <Icon name="dots" className="" />
                    {w.more}
                  </>
                }
              >
                {isPrivate && live && (
                  <>
                    {menuItem(post.pinned ? p.unpin : p.pin, () => update('pin', { pinned: !post.pinned }), 'pin')}
                    {menuItem(post.archived ? p.unarchive : p.archive, () => update('archive', { archived: !post.archived }), 'archive')}
                    {menuItem(p.rename, () => setRenaming(true), 'rename')}
                    {!post.publishedCopyId && menuItem(p.makePublic, () => setPublishing(true), 'publish')}
                  </>
                )}
                {menuItem(p.trash, () => trash(true), undefined, true)}
              </Menu>
            </div>
          )}
        </div>
      </header>
      {renaming && live && (
        <RenameForm
          initial={post.title ?? post.question}
          busy={busy('rename')}
          onSave={(next) => update('rename', { title: next || null }, closeRename)}
          onClose={closeRename}
        />
      )}

      {/* How its Rees were found: its author reads it on a post taken down or in the trash too. */}
      {(visible || (mine && shown.length > 0)) &&
        !aiShown &&
        !(isPrivate && aiOnlyPrivate) &&
        (isPrivate ? (
          <p className="postpg-meta">
            <Icon name="users" className="" />
            {fill(plural(chosen, w.chosen), { n: n(chosen) })}
          </p>
        ) : generating ? (
          <p className="postpg-meta">
            <Icon name="loader" className="" />
            {fill(plural(post.answers.length, w.asking), { n: n(post.answers.length) })}
          </p>
        ) : (
          post.candidates > 0 &&
          shown.length > 0 && (
            <p className="postpg-meta">
              <Icon name="search" className="" />
              {fill(w.matched, { c: n(post.candidates), n: n(shown.length) })}
            </p>
          )
        ))}

      {(shown.length > 0 || coming.length > 0) && (
        <div id="answers" className="postpg-answers">
          {shown.map((entry) => answer(entry, live))}
          {coming.map((entry) => (
            <WaitingAnswer key={entry.id} ree={answerRee(entry)} note={reeNote(entry.ownerName, entry.price)} text={entry.state === 'answering' ? entry.text : undefined} />
          ))}
        </div>
      )}
      {visible && !generating && !aiShown && shown.length === 0 && <PostState post={post} />}

      {/* A Ree has answered since: the AI's are kept, folded, under them. */}
      {ai?.folded && shown.length > 0 && <AiRound ai={ai} postId={post.id} onChange={(next) => change((current) => withAi(current, null, next))} onRefresh={() => void refresh()} />}
      {aiRounds.length > 0 && (
        <>
          {/* One button, open or closed, so it keeps the focus. */}
          <button type="button" className="ans-fold" aria-expanded={aiRoundsOpen} onClick={() => setAiRoundsOpen(!aiRoundsOpen)}>
            <Icon name="chevronDown" className="" />
            {aiRoundsOpen ? a.aiRoundsFold : fill(plural(aiRounds.length, a.aiRoundsFolded), { n: n(aiRounds.length) })}
          </button>
          {aiRoundsOpen && aiRounds.map(roundOf)}
        </>
      )}

      {/* A long thread is counted, and anyone else's rounds in it are cards (v47 folds). */}
      {long && <ThreadHeading>{fill(f.heading, { n: n(rounds.length) })}</ThreadHeading>}
      {listedRounds(rounds, threadOpen).map((entry) =>
        'fold' in entry ? (
          <button key="fold" type="button" className="ans-fold" aria-expanded="false" onClick={() => setThreadOpen(true)}>
            <Icon name="chevronDown" className="" />
            {fill(plural(entry.fold, f.more), { n: n(entry.fold) })}
          </button>
        ) : (
          roundOf(entry)
        ),
      )}

      {mine && live && requests(post.paidRequests, null)}

      {quoting && quoting.items.length > 0 && (
        <section className="postpg-sec" aria-labelledby="quoted-by">
          <h2 id="quoted-by">{fill(plural(post.quotes, t.posts.quote.quotedBy), { n: n(post.quotes) })}</h2>
          {quoting.items.map((entry) => (
            <Link key={entry.id} href={`/p/${entry.id}`} className="postpg-quoted">
              <span>{entry.question}</span>
              <small>
                {[authorName(t, entry.author), formatRelative(entry.createdAt, now, locale, t.discover.public.qa.justNow), entry.answered > 0 ? fill(c.answered, { n: n(entry.answered) }) : null].filter(Boolean).join(' · ')}
              </small>
            </Link>
          ))}
        </section>
      )}

      {aiShown && ai ? (
        /* No Ree answered: the AI did, and here are the ways to one that can. */
        <>
          <div className="postpg-state">
            <Icon name="clock" className="" />
            <span>{isPrivate ? (aiOnlyPrivate ? a.stateAiOnly : a.statePrivate) : mine ? w.aiState : a.stateOthers}</span>
          </div>
          <AiRound ai={ai} postId={post.id} onChange={(next) => change((current) => withAi(current, null, next))} onRefresh={() => void refresh()} />
          {mine && live && ai.state === 'answered' && (
            <AiGuide lead={isPrivate ? privateLead : []} items={guide}>
              {suggesting && <SuggestedRees postId={post.id} busy={busy} onAsk={askSuggested} />}
              {requesting && <ReePicker title={a.requestTitle} exclude={[]} scope="post" onPick={requestRee} onClose={() => setRequesting(false)} />}
            </AiGuide>
          )}
        </>
      ) : (
        ai?.state === 'skipped_balance' && shown.length === 0 && <AiRound ai={ai} postId={post.id} onChange={(next) => change((current) => withAi(current, null, next))} onRefresh={() => void refresh()} />
      )}

      {mine && post.paidRequests.length === 0 && (
        <Summary
          post={post}
          answers={shown.length}
          canWrite={live && shown.length >= 2 && post.answerState === 'done'}
          busy={busy('summary')}
          error={summaryError}
          onWrite={summarize}
          onSource={onSource}
        />
      )}
      {!mine && post.summary?.state === 'done' && <Summary post={post} answers={shown.length} canWrite={false} busy={false} error={null} onWrite={summarize} onSource={onSource} />}

      {hasBox && !generating && (
        <div className={signedIn ? 'postpg-compose' : undefined}>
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
        </div>
      )}

      <PublishDialog open={publishing} busy={busy('publish')} onClose={() => setPublishing(false)} onPublish={publish} />
      <ReportDialog open={reporting} busy={busy('report-post')} onClose={() => setReporting(false)} onReport={reportPost} />
      <SourcePanel citation={source?.citation ?? null} ree={source ? answerRee(source.answer) : null} onClose={() => setSource(null)} />
    </>
  );
}
