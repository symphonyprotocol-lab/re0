import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'account.api',
  'account.ledger',
  'apiKeys',
  'billing',
  'bounties.feeValue',
  'bounties.gap',
  'bounties.gapAdj',
  'bounties.placesLeft',
  'knowledge.addModal',
  'payouts.card',
  'payouts.kyc',
  'payouts.paypal',
  'payouts.request',
  'payouts.usdt',
  'reeSetup.fields',
  'roles.apply',
  'settings',
  'statistics.calendar',
  'statistics.period',
]);
