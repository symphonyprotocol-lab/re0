import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'discover.allCategories',
  'discover.explore',
  'explore',
  'home.idle',
  'home.label',
  'home.none',
  'home.placeholders',
  'home.send',
  'home.sendLook',
  'home.sendPublic',
  'home.sendSearch',
  'posts.explore',
  'posts.tabs',
]);
