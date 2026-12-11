import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'content.share',
  'explore.answered',
  'explore.seeAll',
  'reePage',
  'share.button',
  'share.dialog',
]);
