import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'chat.insufficient',
  'common.colors',
  'common.status',
  'knowledge',
  'myBounties.ree',
  'myRees.knowledge',
  'myRees.unsure',
  'reeCreate',
  'reeSetup.fields',
  'reeSetup.messages',
  'reeSetup.page',
  'reeSetup.wizard',
  'rees.filters',
  'rees.publication',
  'settings.connections',
]);
