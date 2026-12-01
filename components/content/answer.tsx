'use client';

import type { MouseEvent, ReactNode } from 'react';
import type { CitationSnapshot } from '@/lib/domain/answer';
import type { PostAnswerView } from '@/lib/domain/post';
import { Action, actionClass, ConfirmAction, Pending } from '@/components/content/bits';
import { AnswerSources, AnswerText } from '@/components/content/answer-text';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, ReeMarkAvatar, type ReeMark } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import './answer.css';

/** The Ree of an answer, as the avatar and the source panel take it. */
export const answerRee = (answer: Pick<PostAnswerView, 'reeId' | 'reeName' | 'reeAvatar' | 'reeColor'>): ReeMark => ({
  id: answer.reeId,
  name: answer.reeName,
  avatar: answer.reeAvatar,
  color: answer.reeColor,
});

/** Who answers: the avatar, the name (a link with `slug`), then its tags. `note` goes under the name. */
export function AnswerHead({ ree, slug, note, children }: { ree: ReeMark; slug?: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ans-head">
      <ReeMarkAvatar ree={ree} size={36} />
      <div className="ans-who">
        {slug ? (
          <Link href={`/r/${slug}`} className="ans-name">
            {ree.name}
          </Link>
        ) : (
          <b className="ans-name">{ree.name}</b>
        )}
        {note && <small>{note}</small>}
      </div>
      {children}
    </div>
  );
}

/** What the reader may do with an answer. An action that is not given is not shown; the server checks every one again. */
export interface AnswerActions {
  /** 有帮助, on or off. Without it, `loginHref` shows the count as a link to sign in. */
  onHelpful?: () => void;
  loginHref?: string;
  /** 没帮助: a private post's answer only. */
  onUnhelpful?: () => void;
  /** Copies the answer (a private post's). */
  onCopyText?: () => void;
  /** Copies a link to it (a public post's). */
  onCopyLink?: () => void;
  /** Asks to confirm first. */
  onReport?: () => void;
  /** 继续问 this Ree. */
  onAskMore?: () => void;
  /** 引用: where the new post starts, or the way to sign in (`nofollow`). */
  quote?: { href: string; nofollow?: boolean; onFollow?: (event: MouseEvent<HTMLElement>) => void };
}

/**
 * One Ree's answer: who it is from, the text with its source numbers, the
 * sources, and one row of small actions. `isPrivate` hides the match score
 * and the number of votes, and shows what the answer cost.
 */
export function AnswerArticle({ answer, isPrivate = false, busy = false, actions = {}, onSource }: {
  answer: PostAnswerView;
  isPrivate?: boolean;
  /** Its last action is still being saved. */
  busy?: boolean;
  actions?: AnswerActions;
  onSource: (citation: CitationSnapshot, answer: PostAnswerView) => void;
}) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  const p = t.posts.page;
  const open = (citation: CitationSnapshot) => onSource(citation, answer);
  const helpful = isPrivate ? c.helpful : `${c.helpful} ${formatNumber(answer.helpful, locale)}`;
  return (
    <article id={`a-${answer.id}`} className="ans" aria-label={answer.reeName}>
      <AnswerHead
        ree={answerRee(answer)}
        slug={answer.reeSlug}
        note={!isPrivate && answer.similarity !== null ? fill(p.match, { score: answer.similarity.toFixed(2) }) : undefined}
      >
        {answer.official && <Badge tone="ok">{c.official}</Badge>}
        {answer.paid && <Badge tone="warn">{p.paidTag}</Badge>}
        {answer.pinned && (
          <Badge tone="info" icon="pin">
            {t.discover.public.qa.pinned}
          </Badge>
        )}
      </AnswerHead>
      <AnswerText text={answer.text} citations={answer.citations} onSource={open} />
      <AnswerSources citations={answer.citations} onSource={open} />
      <div className="ans-actions">
        {actions.onHelpful ? (
          <Action icon="thumbUp" pressed={answer.voted} disabled={busy} onClick={actions.onHelpful}>
            {helpful}
          </Action>
        ) : (
          actions.loginHref && (
            <Link rel="nofollow" href={actions.loginHref} className={actionClass()} title={p.signInToVote} aria-label={`${helpful} · ${p.signInToVote}`}>
              <Icon name="thumbUp" className="" />
              {helpful}
            </Link>
          )
        )}
        {actions.onUnhelpful && (
          <Action icon="thumbDown" pressed={answer.unvoted} disabled={busy} onClick={actions.onUnhelpful}>
            {p.unhelpful}
          </Action>
        )}
        {actions.onCopyText && (
          <Action icon="copy" onClick={actions.onCopyText}>
            {p.copyAnswer}
          </Action>
        )}
        {actions.onCopyLink && (
          <Action icon="link" onClick={actions.onCopyLink}>
            {c.share}
          </Action>
        )}
        {actions.onAskMore && (
          <Action icon="reply" title={isPrivate ? undefined : fill(p.followUpHint, { name: answer.reeName })} onClick={actions.onAskMore}>
            {fill(p.followUp, { name: answer.reeName })}
          </Action>
        )}
        {actions.quote && (
          <Link
            rel={actions.quote.nofollow ? 'nofollow' : undefined}
            href={actions.quote.href}
            /* The post window opens over this page, where it is; signing in is another page. */
            scroll={Boolean(actions.quote.nofollow)}
            className={actionClass()}
            title={fill(t.posts.quote.quoteAnswerHint, { name: answer.reeName })}
            onClick={actions.quote.onFollow}
          >
            <Icon name="quote" className="" />
            {t.posts.quote.quoteAnswer}
          </Link>
        )}
        {actions.onReport && <ConfirmAction icon="info" label={p.report} question={p.reportConfirm} disabled={busy} onConfirm={actions.onReport} />}
        {answer.cost !== null && answer.cost > 0 && <span className="ans-cost">{fill(p.answerCost, { n: formatNumber(answer.cost, locale) })}</span>}
      </div>
    </article>
  );
}

/** A Ree that has been asked and has not answered yet. `label` replaces 正在回答…. */
export function WaitingAnswer({ ree, label }: { ree: ReeMark; label?: ReactNode }) {
  const { t } = useI18n();
  return (
    <article className="ans" aria-label={ree.name}>
      <AnswerHead ree={ree} />
      <div className="ans-body is-dashed">
        <Pending>{label ?? t.posts.page.answering}</Pending>
      </div>
    </article>
  );
}
