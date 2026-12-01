'use client';

import { useState, type ReactNode } from 'react';
import { FOLLOWUP_ROUND_ANSWERS, type AiAnswerView, type FollowupView, type PostAnswerView } from '@/lib/domain/post';
import { AiGuide, AiRound, type AiGuideItem } from '@/components/content/ai-answer';
import { answerRee, WaitingAnswer } from '@/components/content/answer';
import { ConfirmAction, Pending } from '@/components/content/bits';
import { AuthorAvatar } from '@/components/content/post-parts';
import { answersComing, answersShown } from '@/components/post-page/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative } from '@/i18n/format';

/**
 * One follow-up (追问): who asked and when, the question, how its Rees were
 * chosen, then their answers, or where it stands. Only its asker reads one
 * under review, refused or taken down, and what it cost; only they delete
 * it, and anyone else reports it.
 */
export function Round({ round, number, postId, isPrivate, now, open: unfolded = false, busy, guide, onAskAi, onAi, onRefresh, onDelete, onReport, answer, children }: {
  round: FollowupView;
  number?: number;
  postId: string;
  isPrivate: boolean;
  now: number;
  /** Starts with all of its answers shown: an address points at one. */
  open?: boolean;
  busy: boolean;
  guide: AiGuideItem[];
  onAskAi?: () => void;
  onAi: (next: AiAnswerView) => void;
  onRefresh: () => void;
  onDelete: () => void;
  onReport: () => void;
  answer: (entry: PostAnswerView, open: boolean) => ReactNode;
  /** The Rees waiting for its asker to agree. */
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const f = t.posts.followups;
  const a = t.posts.ai;
  const [pressed, setPressed] = useState(false);
  const mine = round.author.mine;

  if (round.status === 'hidden' && !mine) {
    return (
      <article id={`f-${round.id}`} className="postpg-round">
        <Note>{f.hidden}</Note>
      </article>
    );
  }

  const live = round.status === 'published';
  const shown = answersShown(round.answers);
  const coming = answersComing(round.answers);
  const folded = shown.length > FOLLOWUP_ROUND_ANSWERS && !unfolded && !pressed;
  const nothing = live && round.answerState === 'done' && shown.length === 0 && coming.length === 0;
  const { aiAnswer: ai } = round;
  const who = mine ? f.you : (round.author.name ?? (round.author.poster ? f.poster : f.someone));
  const author = round.author.name ? ({ kind: 'user', name: round.author.name, avatar: round.author.avatar, mine } as const) : ({ kind: 'hidden', mine } as const);
  const aiRound = (note?: ReactNode, view = ai!) => <AiRound ai={view} postId={postId} followupId={round.id} note={note} onAskAi={onAskAi} onChange={onAi} onRefresh={onRefresh} />;

  return (
    <article id={`f-${round.id}`} className="postpg-round">
      <header className="postpg-round-head">
        <AuthorAvatar author={author} size={30} />
        <b>{who}</b>
        {/* An anonymous author's follow-ups never say whose they are, except to them. */}
        {round.author.poster && !isPrivate && (mine || round.author.name) && <Badge>{f.poster}</Badge>}
        <span>
          {number !== undefined && `${fill(f.round, { n: number })} · `}
          {formatRelative(round.createdAt, now, locale, t.discover.public.qa.justNow)}
        </span>
        {mine ? (
          <ConfirmAction icon="trash" label={f.delete} question={f.deleteConfirm} disabled={busy} onConfirm={onDelete} />
        ) : (
          live && <ConfirmAction icon="info" label={f.report} question={f.reportConfirm} disabled={busy} onConfirm={onReport} />
        )}
      </header>
      <p className="postpg-round-q">
        {round.mentions.map((entry) => (
          <span key={entry.reeId}>@{entry.reeName} </span>
        ))}
        {round.question}
      </p>
      {live && round.answerState === 'done' && (round.mentions.length > 0 || round.candidates > round.skipped) && (
        <p className="ui-small">
          {round.mentions.length > 0
            ? f.byMention
            : round.skipped > 0
              ? fill(f.byRelevanceSkipped, { n: round.candidates - round.skipped, skipped: round.skipped })
              : fill(f.byRelevance, { n: round.candidates })}
        </p>
      )}

      {round.status === 'pending' && <Pending>{round.aiOnly ? f.pendingAi : f.pending}</Pending>}
      {round.status === 'rejected' && <Note tone="err">{ai?.state === 'answered' ? f.rejectedAi : f.rejected}</Note>}
      {round.status === 'hidden' && <Note tone="err">{round.hiddenBy === 'admin' ? f.hiddenAdmin : f.hiddenReports}</Note>}
      {live && round.answerState !== 'done' && coming.length === 0 && <Pending>{round.mentions.length > 0 ? f.waitingMention : f.answering}</Pending>}

      {(folded ? shown.slice(0, FOLLOWUP_ROUND_ANSWERS) : shown).map((entry) => answer(entry, live))}
      {folded && (
        <button type="button" className="ans-fold" onClick={() => setPressed(true)}>
          <Icon name="chevronDown" className="" />
          {fill(f.moreAnswers, { n: formatNumber(shown.length - FOLLOWUP_ROUND_ANSWERS, locale) })}
        </button>
      )}
      {coming.map((entry) => (
        <WaitingAnswer key={entry.id} ree={answerRee(entry)} />
      ))}

      {/* A paid Ree waits for the asker. They see it below; anyone else, only that it was asked. */}
      {nothing && !mine && round.awaiting > 0 && <Pending>{f.waitingMention}</Pending>}
      {nothing &&
        round.paidRequests.length === 0 &&
        round.awaiting === 0 &&
        (ai && (ai.state === 'answered' || ai.state === 'running') ? (
          <>
            {aiRound(
              <p className="ui-small">{isPrivate ? a.followupNotePrivate : round.aiOnly ? a.followupNoteAiOnly : round.mentions.length > 0 ? a.followupNoteMentioned : a.followupNote}</p>,
              round.aiOnly ? { ...ai, folded: false } : ai,
            )}
            {/* A 继续问 AI round leaves this to the first AI answer's. */}
            {mine && ai.state === 'answered' && !round.aiOnly && <AiGuide items={guide} />}
          </>
        ) : (
          <>
            {mine && round.mentions.length === 0 ? (
              <Note icon="clock">
                {f.noAnswerMine}{' '}
                <Link href={`/p/${postId}?compose=public`} scroll={false}>
                  {t.postPage.postAnew}
                </Link>
              </Note>
            ) : (
              <Note icon="clock">{mine ? f.mentionNoAnswer : f.noAnswer}</Note>
            )}
            {mine && ai?.state === 'skipped_balance' && aiRound()}
          </>
        ))}
      {/* A Ree answered after all. */}
      {ai?.folded && shown.length > 0 && <AiRound ai={ai} postId={postId} followupId={round.id} onChange={onAi} onRefresh={onRefresh} />}

      {mine && round.declined.length > 0 && <p className="ui-small">{fill(f.declined, { names: round.declined.join(locale === 'zh' ? '、' : ', ') })}</p>}
      {mine && round.spent !== null && round.spent > 0 && <p className="ui-small">{fill(f.spent, { n: formatNumber(round.spent, locale) })}</p>}
      {mine && live && round.paidRequests.length > 0 && children}
    </article>
  );
}
