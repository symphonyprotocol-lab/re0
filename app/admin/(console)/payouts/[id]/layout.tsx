import { messagesLayout } from '@/i18n/messages-layout';

/**
 * Messages the client code under here shares, sent once for all of it:
 * its pages, and the loading and error states, which cannot send their
 * own (i18n/scope.tsx).
 */
export default messagesLayout([
  'consoleBounties.actions',
  'consoleBounties.editor',
  'consoleBounties.endConfirm',
  'consoleBounties.ended',
  'consoleBounties.featuredOff',
  'consoleBounties.featuredOn',
  'consoleBounties.paused',
  'consoleBounties.resumed',
  'consoleBountyReview.appeals',
  'consoleBountyReview.errors',
  'consoleBountyReview.payoutRewards',
  'consoleBountyReview.payouts',
  'consoleBountyReview.review',
  'consoleConfirm.payout',
  'consolePayouts.errors',
  'consolePayouts.payoutDetail',
]);
