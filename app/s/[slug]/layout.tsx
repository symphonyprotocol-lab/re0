import { messagesLayout } from '@/i18n/messages-layout';

/**
 * The page's messages, kept here rather than on the page so that they
 * stay on the client while its search parameters (tabs, filters, pages)
 * change (i18n/scope.tsx).
 */
export default messagesLayout([
  'common.actions',
  'common.categories',
  'common.errors',
  'common.language',
  'common.pager',
  'content.post',
  'discover.public',
  'discover.roles',
  'postPage.private',
  'postPage.public',
  'postPage.quoting',
  'posts.ai',
  'posts.ask',
  'posts.card',
  'posts.channels',
  'posts.composer',
  'posts.images',
  'posts.mine',
  'posts.page',
  'posts.quote',
  'posts.visitorAsk',
  'share.page',
  'ui.brand',
  'ui.home',
  'ui.next',
  'ui.pageOf',
  'ui.pages',
  'ui.previous',
  'ui.quoteFailed',
]);
