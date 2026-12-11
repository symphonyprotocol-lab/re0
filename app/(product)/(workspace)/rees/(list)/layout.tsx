import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'account.api',
  'apiKeys',
  'common.status',
  'keepPublic',
  'knowledge.activity',
  'knowledge.children',
  'knowledge.errors',
  'knowledge.failures',
  'knowledge.folders',
  'knowledge.pv',
  'myBounties.mark',
  'myRees.bounties',
  'myRees.card',
  'myRees.draft',
  'myRees.empty',
  'myRees.figures',
  'myRees.lede',
  'myRees.loadFailed',
  'myRees.mcp',
  'myRees.mcpCard',
  'myRees.search',
  'myRees.searchLabel',
  'myRees.viaMcp',
  'reeCreate.after',
  'reeCreate.check',
  'reeCreate.wizard',
  'reeSetup.wizard',
  'rees',
]);
