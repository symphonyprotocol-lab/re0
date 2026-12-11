import { messagesLayout } from '@/i18n/messages-layout';

/**
 * Messages the client code under here shares, sent once for all of it:
 * its pages, and the loading and error states, which cannot send their
 * own (i18n/scope.tsx).
 */
export default messagesLayout([
  'chat.citation',
  'chat.failed',
  'common.categories',
  'common.errors',
  'common.kinds',
  'content.images',
  'content.post',
  'content.ree',
  'discover.card',
  'discover.public',
  'discover.roles',
  'postPage.added',
  'postPage.answering',
  'postPage.askIt',
  'postPage.copy',
  'postPage.helpful',
  'postPage.mentioned',
  'postPage.owner',
  'postPage.paidTag',
  'postPage.price',
  'postPage.private',
  'postPage.public',
  'postPage.quote',
  'postPage.quoting',
  'postPage.report',
  'postPage.signInToVote',
  'postPage.unhelpful',
  'postPage.writing',
  'posts.card',
  'posts.channels',
  'posts.home',
  'posts.mine',
  'posts.page',
  'rees.favorite',
]);
