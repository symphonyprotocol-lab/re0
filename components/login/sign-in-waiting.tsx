'use client';

import { useEffect, useState } from 'react';
import { keepAskDraft, readAskDraft, type AskDraft } from '@/components/ask/drafts';
import { waitingAt } from '@/components/login/waiting';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { QuestionBubble } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { QUERY_BASE_FEE } from '@/lib/constants';

/**
 * What the visitor was doing, on the sign-in card: the question they typed
 * (read from this tab, so only after the page opens) or the redeem code
 * they opened. Signing in sends and redeems nothing. 不用了 drops the
 * question; for a code it signs in without it (`plainHref`).
 */
export function SignInWaiting({ returnTo, plainHref, titleId }: { returnTo: string; plainHref: string; titleId: string }) {
  const { t, locale } = useI18n();
  const l = t.publicPages.login;
  const waiting = waitingAt(returnTo);
  const key = waiting?.kind === 'draft' ? waiting.key : null;
  const [draft, setDraft] = useState<AskDraft | null>(null);
  const [dropped, setDropped] = useState(false);
  useEffect(() => {
    /* A visitor's own draft only: an account's stays unseen until that account signs in. */
    const kept = key ? readAskDraft(key, null) : null;
    setDraft(kept?.text.trim() ? kept : null);
  }, [key]);

  if (dropped) {
    return (
      <p className="ui-small" role="status">
        {l.dropped}
      </p>
    );
  }
  if (waiting?.kind === 'redeem') {
    return (
      <section className="signin-waiting" aria-label={l.next}>
        <div className="signin-waiting-head">
          <Icon name="gift" className="" />
          <b>{l.next}</b>
          <Link href={plainHref} className="signin-dismiss">
            {l.dismiss}
          </Link>
        </div>
        <span className="signin-code">
          <small>{l.redeemCode}</small>
          {waiting.code}
        </span>
        <small>{l.redeem}</small>
      </section>
    );
  }
  if (!draft || !key) return null;
  const drop = () => {
    keepAskDraft(key, null, null);
    setDropped(true);
    /* The button that had the focus is gone. */
    document.getElementById(titleId)?.focus();
  };
  return (
    <section className="signin-waiting" aria-label={l.next}>
      <div className="signin-waiting-head">
        <Icon name="chat" className="" />
        <b>{l.next}</b>
        <button type="button" className="signin-dismiss" onClick={drop}>
          {l.dismiss}
        </button>
      </div>
      <QuestionBubble start>
        <span className="signin-question">{draft.text.trim()}</span>
      </QuestionBubble>
      <small>{fill(l.draft[draft.visibility], { fee: formatNumber(QUERY_BASE_FEE, locale) })}</small>
    </section>
  );
}
