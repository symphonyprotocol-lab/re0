'use client';

import { useState, type ReactNode } from 'react';
import { FOLLOWUP_ROUND_ANSWERS, type AiAnswerView, type FollowupView, type PostAnswerView } from '@/lib/domain/post';
import { AiGuide, AiRound, type AiGuideItem } from '@/components/content/ai-answer';
import { answerRee, WaitingAnswer } from '@/components/content/answer';
import { ConfirmAction } from '@/components/content/bits';
import { AuthorAvatar } from '@/components/content/post-parts';
import { ThreadCard, ThreadReply } from '@/components/content/thread-card';
import { answersComing, answersShown } from '@/components/post-page/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { buttonClass, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';

/**
 * One follow-up (追问): a line with its round and how its Rees were chosen,
 * the question on the right, then their answers, or where it stands. Only
 * its asker reads one under review, refused or taken down, and what it
 * cost; only they delete it, and anyone else reports it.
 *
 * `first`: the Rees of the first round; on a private post, any other one
 * was brought in with 加 Ree (新加).
 *
 * Every round is a bubble (v47 `follow`). In a long thread (`brief`)
 * anyone else's is a short card instead (v47 `folds` `.fux`): who and which
 * round, the question, then its answers in brief, two until it is opened.
 * The viewer's own stay bubbles, with everything they can do there.
 */
export function Round({ round, brief = false, number, postId, isPrivate, first, signedIn, open: unfolded = false, busy, guide, onAi, onRefresh, onDelete, onReport, answer, children }: {
  round: FollowupView;
  /** In a long thread: anyone else's round is a short card. */
  brief?: boolean;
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
  const how = round.mentions.length > 0 ? w.byMention : added ? w.added : asked > 0 ? fill(plural(asked, w.byRelevance), { n: formatNumber(asked, locale) }) : null;
  /* v48: a round shows who asked only to that asker; everyone else sees 「?」. */
  const author = mine && round.author.name ? ({ kind: 'user', name: round.author.name, avatar: round.author.avatar, mine } as const) : ({ kind: 'hidden', mine } as const);
  const aiRound = (note?: ReactNode, view = ai!) => <AiRound ai={view} postId={postId} followupId={round.id} note={note} onChange={onAi} onRefresh={onRefresh} />;
  const quiet = (words: ReactNode) => <p className="postpg-fine">{words}</p>;
  /* A brief answer reads without its source numbers. */
  const plain = (text: string) => text.replace(/ ?\[\d{1,2}\]/g, '');
  const question = (
    <>
      {round.mentions.map((entry) => (
        <span key={entry.reeId}>@{entry.reeName} </span>
      ))}
      {round.question}
    </>
  );
  const tools =
    signedIn &&
    (mine ? (
      <ConfirmAction icon="trash" label={f.delete} question={f.deleteConfirm} disabled={busy} onConfirm={onDelete} />
    ) : (
      live && <ConfirmAction icon="alert" label={f.report} question={f.reportConfirm} disabled={busy} onConfirm={onReport} />
    ));
  /* Where it stands, the same on a bubble and on a card: only its asker reads these. */
  const state = (
    <>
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
    </>
  );
  const costs = (
    <>
      {mine && round.declined.length > 0 && quiet(fill(f.declined, { names: round.declined.join(locale === 'zh' ? '、' : ', ') }))}
      {mine && round.spent !== null && round.spent > 0 && (
        <Note tone="ok" icon="coins">
          {fill(f.spent, { n: formatNumber(round.spent, locale) })}
        </Note>
      )}
      {mine && live && round.paidRequests.length > 0 && children}
    </>
  );
  const foldButton = folded && (
    <button type="button" className="ans-fold" aria-expanded="false" onClick={() => setPressed(true)}>
      <Icon name="chevronDown" className="" />
      {fill(plural(shown.length - FOLLOWUP_ROUND_ANSWERS, f.moreAnswers), { n: formatNumber(shown.length - FOLLOWUP_ROUND_ANSWERS, locale) })}
    </button>
  );
  const unanswered = nothing && round.paidRequests.length === 0 && round.awaiting === 0;
  /* Its asker turned the price down: no Ree looked, so only that is said. */
  const declined = mine && round.declined.length > 0;
  const aiShown = unanswered && ai && (ai.state === 'answered' || ai.state === 'running') ? ai : null;
  /* Refused, its AI answer is still its asker's (rejectedAi). */
  const aiKept = mine && round.status === 'rejected' && ai?.state === 'answered' ? ai : null;

  if (brief && !mine) {
    /* Someone else's, so only what anyone may read: no state, cost or price of theirs. */
    return (
      <ThreadCard
        id={`f-${round.id}`}
        head={
          <>
            <AuthorAvatar author={{ kind: 'hidden', mine: false }} />
            <span>{[f.someone, number !== undefined && fill(f.round, { n: formatNumber(number + 1, locale) })].filter(Boolean).join(' · ')}</span>
          </>
        }
        tools={tools}
        question={question}
      >
        {(folded ? shown.slice(0, FOLLOWUP_ROUND_ANSWERS) : shown).map((entry) => (
          <ThreadReply key={entry.id} name={entry.reeName}>
            {plain(entry.text)}
          </ThreadReply>
        ))}
        {foldButton}
        {shown.length === 0 && (round.answerState !== 'done' || coming.length > 0 || round.awaiting > 0) && quiet(round.mentions.length > 0 || round.awaiting > 0 ? f.waitingMention : f.answering)}
        {aiShown ? aiShown.text && <ThreadReply name={`${a.title} · ${a.noSource}`}>{aiShown.text}</ThreadReply> : unanswered && quiet(f.noAnswer)}
      </ThreadCard>
    );
  }

  return (
    <>
      <div id={`f-${round.id}`} className="postpg-round">
        <span className="postpg-rdiv">{[number !== undefined && fill(w.round, { n: formatNumber(number + 1, locale) }), how].filter(Boolean).join(' · ')}</span>
        <div className="postpg-fu">
          <p className="postpg-fu-q">{question}</p>
          {/* After the question, as the design has it. */}
          {tools}
          <AuthorAvatar author={author} />
        </div>
      </div>

      {state}

      {(shown.length > 0 || coming.length > 0) && (
        <div className="postpg-answers">
          {(folded ? shown.slice(0, FOLLOWUP_ROUND_ANSWERS) : shown).map((entry) => answer(entry, live, { mentioned: mentioned.has(entry.reeId), added: isPrivate && !first.has(entry.reeId) }))}
          {foldButton}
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
      {unanswered &&
        (aiShown ? (
          <>
            {aiRound(
              <p className="postpg-fine">{isPrivate ? a.followupNotePrivate : round.aiOnly ? a.followupNoteAiOnly : round.mentions.length > 0 ? a.followupNoteMentioned : a.followupNote}</p>,
              round.aiOnly ? { ...aiShown, folded: false } : aiShown,
            )}
            {/* A 继续问 AI round leaves this to the first AI answer's. */}
            {mine && aiShown.state === 'answered' && !round.aiOnly && <AiGuide items={guide} />}
          </>
        ) : (
          <>
            {declined ? null : mine && round.mentions.length === 0 ? (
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
      {aiKept && aiRound()}
      {/* A Ree answered after all. */}
      {ai?.folded && shown.length > 0 && <AiRound ai={ai} postId={postId} followupId={round.id} onChange={onAi} onRefresh={onRefresh} />}

      {costs}
    </>
  );
}
