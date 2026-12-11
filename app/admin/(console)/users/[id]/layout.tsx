import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'apiKeys.admin',
  'common.categories',
  'consoleBountyReview.errors',
  'consoleBountyReview.takedown',
  'consoleCreate',
  'consolePayouts.minimum',
  'consoleRees.ree',
  'consoleUsers.detail',
]);
