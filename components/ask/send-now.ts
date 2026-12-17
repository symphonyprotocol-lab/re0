import type { Messages } from '@/i18n';
import { fill } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { POST_MAX_ANSWERS } from '@/lib/domain/post';
import { HOME_DRAFT, keepAskDraft, type AskOwner } from '@/components/ask/drafts';
import type { AskForm, Matched, QuickReply, SendPlan } from '@/components/ask/flow';
import { publishedPostHref, type AskRefusal } from '@/components/ask/rules';

/*
 * One press of 发送, as 首页's box and Explore's run it: what is planned
 * (flow.ts `homeSend`, `exploreSend`) is done here, apart from React, so
 * tests/unit/ask-send-now.test.ts can press it the way people do. Each box
 * makes one with its own parts and keeps it for as long as it is open.
 */

/** A refusal of a private ask after which its Rees and prices are looked up again: the list sent is not the one that can be asked any more. */
const REQUOTE = new Set(['price_changed', 'ree_unavailable', 'no_rees', 'too_many_rees']);

export function requotes(form: AskForm, refusal: AskRefusal | null): boolean {
  return form.visibility === 'private' && REQUOTE.has(refusal?.error ?? '');
}

/** What a box does with each step. Read again after every wait, so they are the box's latest. */
export interface SendNowParts {
  /** The plan for what is in the box now; with `matched`, for what was just found for it. */
  plan(matched?: Matched): SendPlan | null;
  /** Find the Rees for what is in the box (the preview), and keep what was found. */
  look(): Promise<Matched>;
  ask(form: AskForm): Promise<QuickReply>;
  /** The box waits, its text and its other ways to ask included; or is free again. */
  busy(on: boolean): void;
  /** Nothing to say under the box any more. */
  clear(): void;
  /** Why it was not asked: the form that was refused (null when nothing was sent), and the server's answer (null when there was none). */
  refused(form: AskForm | null, refusal: AskRefusal | null): void;
  /** Look the private Rees and their prices up again (`requotes`). */
  requote(): void;
  /** Asked: open the post. */
  asked(id: string): void;
  /** Not asked: the search, the private window or sign-in, as planned. */
  follow(plan: Extract<SendPlan, { href: string }>): void;
}

export type Pressed = 'asked' | 'refused' | 'followed' | 'ignored';

/**
 * 发送 for one box. A press while one is being handled is ignored -- known
 * at once, before the box has drawn itself busy -- and so is every press
 * after an ask was made: the page is leaving for the post. Anything else
 * frees it again.
 */
export function sendNow(parts: () => SendNowParts): { press(): Promise<Pressed>; readonly pressed: boolean } {
  let pressed = false;
  return {
    get pressed() {
      return pressed;
    },
    async press() {
      if (pressed) return 'ignored';
      let plan = parts().plan();
      if (!plan) return 'ignored';
      pressed = true;
      parts().clear();
      let outcome: Pressed = 'ignored';
      try {
        if (plan.to === 'look') {
          parts().busy(true);
          plan = parts().plan(await parts().look().catch((): Matched => 'failed')) ?? plan;
        }
        if (plan.to === 'ask') {
          parts().busy(true);
          const form = plan.form;
          const reply = await parts().ask(form);
          if (reply.ok) {
            parts().asked(reply.id);
            return (outcome = 'asked');
          }
          parts().refused(form, reply.refusal);
          if (requotes(form, reply.refusal)) parts().requote();
          return (outcome = 'refused');
        }
        if (plan.to === 'stop') {
          parts().refused(null, plan.refusal);
          return (outcome = 'refused');
        }
        if (plan.to === 'look') return outcome;
        parts().follow(plan);
        return (outcome = 'followed');
      } finally {
        /* Asked: busy until the post's page opens. */
        if (outcome !== 'asked') {
          pressed = false;
          parts().busy(false);
        }
      }
    },
  };
}

/** Asked: the post opens at its own address, in this page's language. With `draft`, what was typed there is dropped first, so coming back shows an empty box. */
export function leaveForPost({ locale, push, draft }: { locale: Locale; push: (href: string) => void; draft?: { owner: AskOwner } }): (id: string) => void {
  return (id) => {
    if (draft) keepAskDraft(HOME_DRAFT, draft.owner, null);
    push(publishedPostHref(locale, id));
  };
}

/**
 * 发送's name and tooltip for a signed-in account's public plan: what this
 * press will do. Undefined where 发送 stays a plain button (a visitor's
 * search, the private plans, which say it in their own words).
 */
export function sendName(t: Messages, plan: SendPlan | null): string | undefined {
  const h = t.home;
  switch (plan?.to) {
    case 'ask':
      return plan.form.visibility === 'public' ? fill(h.sendPublic, { max: POST_MAX_ANSWERS, fee: QUERY_BASE_FEE }) : undefined;
    case 'look':
      return h.sendLook;
    case 'search':
      return h.sendSearch;
    default:
      return undefined;
  }
}
