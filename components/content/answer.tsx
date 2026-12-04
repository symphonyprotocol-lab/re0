'use client';

import type { MouseEvent, ReactNode } from 'react';
import type { CitationSnapshot } from '@/lib/domain/answer';
import type { PostAnswerView } from '@/lib/domain/post';
import { Action, actionClass, ConfirmAction } from '@/components/content/bits';
import { AnswerSources, AnswerText } from '@/components/content/answer-text';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ReeMarkAvatar, type ReeMark } from '@/components/ui/kit/parts';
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

/** A small grey (or, `paid`, amber) word beside a name: 被 @, 新加, 付费回答. */
export function Tag({ paid = false, children }: { paid?: boolean; children: ReactNode }) {
  return <span className={`ans-tag${paid ? ' is-paid' : ''}`}>{children}</span>;
}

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

/** Its owner and what one answer from it costs the reader, under a Ree's name. */
export function useReeNote() {
  const { t, locale } = useI18n();
  const w = t.postPage;
  return (owner: string, price: number) => fill(w.owner, { owner, price: fill(w.price, { n: formatNumber(price, locale) }) });
}

/** What the reader may do with an answer. An action that is not given is not shown; the server checks every one again. */
export interface AnswerActions {
  /** 有帮助, on or off. Without it, `loginHref` makes the count a way to sign in; without both it is only the count. */
  onHelpful?: () => void;
  loginHref?: string;
  /** 没帮助: a private post's answer only. */
  onUnhelpful?: () => void;
  /** 复制: the answer's text. */
  onCopy?: () => void;
  /** 引用: where the new post starts, or the way to sign in (`nofollow`). */
  quote?: { href: string; nofollow?: boolean; onFollow?: (event: MouseEvent<HTMLElement>) => void };
  /** 继续问它. */
  onAskMore?: () => void;
  /** 举报: asks to confirm first. */
  onReport?: () => void;
}

/**
 * One Ree's answer: who it is from (its owner, and what one answer costs),
 * the text with its source numbers, the sources, then one row of small
 * actions. `mentioned`, `added`: it answered because it was @-ed, or added
 * to a private thread.
 */
export function AnswerArticle({ answer, mentioned = false, added = false, busy = false, actions = {}, onSource }: {
  answer: PostAnswerView;
  mentioned?: boolean;
  added?: boolean;
  /** Its last action is still being saved. */
  busy?: boolean;
  actions?: AnswerActions;
  onSource: (citation: CitationSnapshot, answer: PostAnswerView) => void;
}) {
  const { t, locale } = useI18n();
  const w = t.postPage;
  const note = useReeNote();
  const open = (citation: CitationSnapshot) => onSource(citation, answer);
  const helpful = fill(w.helpful, { n: formatNumber(answer.helpful, locale) });
  return (
    <article id={`a-${answer.id}`} className="ans" aria-label={answer.reeName}>
      <AnswerHead ree={answerRee(answer)} slug={answer.reeSlug} note={note(answer.ownerName, answer.price)}>
        {mentioned && <Tag>{w.mentioned}</Tag>}
        {added && <Tag>{w.added}</Tag>}
        {answer.paid && <Tag paid>{w.paidTag}</Tag>}
      </AnswerHead>
      <AnswerText text={answer.text} citations={answer.citations} onSource={open} />
      <AnswerSources citations={answer.citations} onSource={open} />
      <div className="ans-actions">
        {actions.onHelpful ? (
          <Action icon="thumbUp" pressed={answer.voted} disabled={busy} onClick={actions.onHelpful}>
            {helpful}
          </Action>
        ) : actions.loginHref ? (
          <Link rel="nofollow" href={actions.loginHref} className={actionClass()} title={w.signInToVote} aria-label={`${helpful} · ${w.signInToVote}`}>
            <Icon name="thumbUp" className="" />
            {helpful}
          </Link>
        ) : (
          <span className={actionClass('is-off')}>
            <Icon name="thumbUp" className="" />
            {helpful}
          </span>
        )}
        {actions.onUnhelpful && (
          <Action pressed={answer.unvoted} disabled={busy} onClick={actions.onUnhelpful}>
            {w.unhelpful}
          </Action>
        )}
        {actions.onCopy && <Action onClick={actions.onCopy}>{w.copy}</Action>}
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
            {w.quote}
          </Link>
        )}
        {actions.onAskMore && (
          <Action icon="chat" title={fill(t.posts.page.followUpHint, { name: answer.reeName })} onClick={actions.onAskMore}>
            {w.askIt}
          </Action>
        )}
        {actions.onReport && <ConfirmAction label={w.report} question={t.posts.page.reportConfirm} disabled={busy} onConfirm={actions.onReport} />}
      </div>
    </article>
  );
}

/**
 * A Ree that has been asked and has not answered yet: a dashed bubble with
 * 正在回答…; or, with `text`, what it has written so far, still going.
 */
export function WaitingAnswer({ ree, note, text, label }: { ree: ReeMark; note?: ReactNode; text?: string; label?: ReactNode }) {
  const { t } = useI18n();
  const w = t.postPage;
  if (text) {
    return (
      <article className="ans" aria-label={ree.name} aria-busy="true">
        <AnswerHead ree={ree} note={note} />
        {/* Plain text until it is done: its numbers have no sources yet. */}
        <div className="ans-body">
          <p>
            {text.replace(/ ?\[\d{1,2}\]/g, '')}
            <span className="ans-caret" aria-hidden="true" />
          </p>
        </div>
        <div className="ans-actions">
          <span className="ans-quiet">{w.writing}</span>
        </div>
      </article>
    );
  }
  return (
    <article className="ans" aria-label={ree.name}>
      <AnswerHead ree={ree} note={note} />
      <div className="ans-body is-dashed" role="status">
        <p>
          <span className="content-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>{' '}
          <span className="ans-quiet">{label ?? w.answering}</span>
        </p>
      </div>
    </article>
  );
}
