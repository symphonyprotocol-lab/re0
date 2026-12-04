'use client';

import { useState, type ReactNode } from 'react';
import { FOLLOWUP_ROUND_ANSWERS, type AiAnswerView, type FollowupView, type PostAnswerView } from '@/lib/domain/post';
import { AiGuide, AiRound, type AiGuideItem } from '@/components/content/ai-answer';
import { answerRee, WaitingAnswer } from '@/components/content/answer';
import { ConfirmAction } from '@/components/content/bits';
import { AuthorAvatar } from '@/components/content/post-parts';
import { answersComing, answersShown } from '@/components/post-page/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { buttonClass, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';

/**
 * One follow-up (追问): a line with its round and how its Rees were chosen,
 * the question on the right, then their answers, or where it stands. Only
 * its asker reads one under review, refused or taken down, and what it
 * cost; only they delete it, and anyone else reports it.
 *
 * `first`: the Rees of the first round; on a private post, any other one
 * was brought in with 加 Ree (新加).
 */
export function Round({ round, number, postId, isPrivate, first, signedIn, open: unfolded = false, busy, guide, onAi, onRefresh, onDelete, onReport, answer, children }: {
  round: FollowupView;
  number?: number;
  postId: string;
  isPrivate: boolean;
  first: ReadonlySet<string>;
  signedIn: boolean;
  /** Starts with all of its answers shown: an address points at one. */
  open?: boolean;
  busy: boolean;
  guide: AiGuideItem[];
  onAi: (next: AiAnswerView) => void;
  onRefresh: () => void;
  onDelete: () => void;
  onReport: () => void;
  answer: (entry: PostAnswerView, open: boolean, tags: { mentioned: boolean; added: boolean }) => ReactNode;
  /** The Rees waiting for its asker to agree. */
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const f = t.posts.followups;
  const a = t.posts.ai;
  const w = t.postPage;
  const [pressed, setPressed] = useState(false);
  const mine = round.author.mine;

  if (round.status === 'hidden' && !mine) {
    return (
      <div id={`f-${round.id}`} className="postpg-round">
        <Note icon="eyeOff">{f.hidden}</Note>
      </div>
    );
  }

  const live = round.status === 'published';
  const shown = answersShown(round.answers);
  const coming = answersComing(round.answers);
  const folded = shown.length > FOLLOWUP_ROUND_ANSWERS && !unfolded && !pressed;
  const nothing = live && round.answerState === 'done' && shown.length === 0 && coming.length === 0;
  const { aiAnswer: ai } = round;
  const mentioned = new Set(round.mentions.map((entry) => entry.reeId));
  const added = isPrivate && round.answers.some((entry) => !first.has(entry.reeId));
  const asked = round.answerState === 'done' ? round.candidates - round.skipped : round.candidates;
  const how = round.mentions.length > 0 ? w.byMention : added ? w.added : asked > 0 ? fill(w.byRelevance, { n: formatNumber(asked, locale) }) : null;
  const author = round.author.name ? ({ kind: 'user', name: round.author.name, avatar: round.author.avatar, mine } as const) : ({ kind: 'hidden', mine } as const);
  const aiRound = (note?: ReactNode, view = ai!) => <AiRound ai={view} postId={postId} followupId={round.id} note={note} onChange={onAi} onRefresh={onRefresh} />;
  const quiet = (words: ReactNode) => <p className="postpg-fine">{words}</p>;

  return (
    <>
      <div id={`f-${round.id}`} className="postpg-round">
        <span className="postpg-rdiv">{[number !== undefined && fill(w.round, { n: formatNumber(number + 1, locale) }), how].filter(Boolean).join(' · ')}</span>
        <div className="postpg-fu">
          <p className="postpg-fu-q">
            {round.mentions.map((entry) => (
              <span key={entry.reeId}>@{entry.reeName} </span>
            ))}
            {round.question}
          </p>
          {/* After the question, as the design has it. */}
          {signedIn &&
            (mine ? (
              <ConfirmAction icon="trash" label={f.delete} question={f.deleteConfirm} disabled={busy} onConfirm={onDelete} />
            ) : (
              live && <ConfirmAction icon="alert" label={f.report} question={f.reportConfirm} disabled={busy} onConfirm={onReport} />
            ))}
          <AuthorAvatar author={author} />
        </div>
      </div>

      {round.status === 'pending' && (
        <Note icon="clock" role="status">
          {round.aiOnly ? f.pendingAi : f.pending}
        </Note>
      )}
      {round.status === 'rejected' && (
        <Note tone="err" icon="alert">
          {ai?.state === 'answered' ? f.rejectedAi : f.rejected}
        </Note>
      )}
      {round.status === 'hidden' &&
        (round.hiddenBy === 'admin' ? (
          <Note tone="err" icon="alert">
            {f.hiddenAdmin}
          </Note>
        ) : (
          <Note tone="warn" icon="alert">
            {f.hiddenReports}
          </Note>
        ))}
      {live && round.answerState !== 'done' && coming.length === 0 && (
        <Note icon="clock" role="status">
          {round.mentions.length > 0 ? f.waitingMention : f.answering}
        </Note>
      )}

      {(shown.length > 0 || coming.length > 0) && (
        <div className="postpg-answers">
          {(folded ? shown.slice(0, FOLLOWUP_ROUND_ANSWERS) : shown).map((entry) => answer(entry, live, { mentioned: mentioned.has(entry.reeId), added: isPrivate && !first.has(entry.reeId) }))}
          {folded && (
            <button type="button" className="ans-fold" aria-expanded="false" onClick={() => setPressed(true)}>
              <Icon name="chevronDown" className="" />
              {fill(f.moreAnswers, { n: formatNumber(shown.length - FOLLOWUP_ROUND_ANSWERS, locale) })}
            </button>
          )}
          {coming.map((entry) => (
            <WaitingAnswer key={entry.id} ree={answerRee(entry)} />
          ))}
        </div>
      )}

      {/* A paid Ree waits for the asker. They see it below; anyone else, only that it was asked. */}
      {nothing && !mine && round.awaiting > 0 && (
        <Note icon="clock" role="status">
          {f.waitingMention}
        </Note>
      )}
      {nothing &&
        round.paidRequests.length === 0 &&
        round.awaiting === 0 &&
        (ai && (ai.state === 'answered' || ai.state === 'running') ? (
          <>
            {aiRound(
              <p className="postpg-fine">{isPrivate ? a.followupNotePrivate : round.aiOnly ? a.followupNoteAiOnly : round.mentions.length > 0 ? a.followupNoteMentioned : a.followupNote}</p>,
              round.aiOnly ? { ...ai, folded: false } : ai,
            )}
            {/* A 继续问 AI round leaves this to the first AI answer's. */}
            {mine && ai.state === 'answered' && !round.aiOnly && <AiGuide items={guide} />}
          </>
        ) : (
          <>
            {mine && round.mentions.length === 0 ? (
              <div className="postpg-fine-row">
                {quiet(f.noAnswerMine)}
                <Link href={`/p/${postId}?compose=public`} scroll={false} className={buttonClass('secondary', { small: true })}>
                  {f.postAnew}
                </Link>
              </div>
            ) : (
              quiet(mine ? f.mentionNoAnswer : f.noAnswer)
            )}
            {mine && ai?.state === 'skipped_balance' && aiRound()}
          </>
        ))}
      {/* A Ree answered after all. */}
      {ai?.folded && shown.length > 0 && <AiRound ai={ai} postId={postId} followupId={round.id} onChange={onAi} onRefresh={onRefresh} />}

      {mine && round.declined.length > 0 && quiet(fill(f.declined, { names: round.declined.join(locale === 'zh' ? '、' : ', ') }))}
      {mine && round.spent !== null && round.spent > 0 && (
        <Note tone="ok" icon="coins">
          {fill(f.spent, { n: formatNumber(round.spent, locale) })}
        </Note>
      )}
      {mine && live && round.paidRequests.length > 0 && children}
    </>
  );
}
