import type { Metadata } from 'next';
import { publicPage, SITE_NAME } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';

/**
 * The front page's title, description, canonical `/` and hreflang, for 首页
 * and the posts feed behind `/?tab=` and `/?q=` alike. It is on its own,
 * with nothing that draws a page, so that neither page loads the other's
 * code and styles.
 */
export async function homeMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/', title: `${t.site.home.title} · ${SITE_NAME}`, absoluteTitle: true, description: t.site.seo.description, locale });
}
