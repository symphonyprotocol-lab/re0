import { describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import { newReeDraft } from '@/lib/domain/ree';
import { createSession } from '@/lib/services/auth';
import { createReeFromDraft, deleteRee, saveDraft } from '@/lib/services/rees';
import { gunzipSync } from 'node:zlib';
import { GET as sitemapIndexRoute } from '@/app/sitemap-index.xml/route';
import { GET as sitemapFile } from '@/app/sitemap/[file]/route';
import { parseSitemapId, sitemapIds, sitemapPart } from '@/lib/sitemaps';
import { authorOthers, authorOthersPages, publicAuthorOthers, publicReeBySlug } from '@/lib/services/public-rees';
import { PUBLIC_LIST_PAGE_SIZE, REE_CATEGORIES } from '@/lib/constants';
import { explore } from '@/lib/services/explore';
import { crawlable } from '../fixtures/robots-match';
import { publishForTest } from '../fixtures/publish';
import { answeredExampleFor } from '../fixtures/ree-example';
import { hasAnsweredExample, reeAnsweredExamples, setPostTrashed } from '@/lib/services/posts';
import { sitemapReeCategories, sitemapReeTotals, sitemapRees } from '@/lib/services/public-rees';

const suite = TEST_DATABASE_URL ? describe : describe.skip;

/** A part's entries, as app/sitemap/[file]/route.ts serves them; throws for one that does not exist (its 404). */
async function sitemap({ id }: { id: string }) {
  const part = parseSitemapId(id);
  const entries = part && (await sitemapPart(part));
  if (!entries) throw new Error(`no sitemap part ${id}`);
  return entries;
}
const sitemapIndex = () => sitemapIndexRoute(new Request('https://re0.test/sitemap.xml'));
const sitemapGet = (file: string, acceptEncoding?: string) =>
  sitemapFile(new Request(`https://re0.test/sitemap/${file}`, { headers: acceptEncoding ? { 'accept-encoding': acceptEncoding } : {} }), { params: Promise.resolve({ file }) });

async function person() {
  const name = uniqueName('mapped');
  return (await createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: name, avatarUrl: null }, 'en', '/')).userId;
}
async function ree(ownerId: string, { published = true, answered = true } = {}) {
  await saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Ree'), category: 'technology', isPublic: true, isPublished: true, step: 3, reached: 3 });
  const created = (await createReeFromDraft(ownerId)).ree;
  if (published) await publishForTest(ownerId, created.id);
  /* An answered question to show, without which the sitemap leaves a Ree out. */
  if (answered) await answeredExampleFor(created.id, ownerId);
  return created;
}

suite('sitemap', () => {
  it('lists the public pages and public Rees once per language, each with its hreflang alternates', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    const owner = await person();
    const shown = await ree(owner);
    const privateOne = await ree(owner);
    const unpublished = await ree(owner, { published: false });
    const takenDown = await ree(owner);
    const deleted = await ree(owner);
    /* Published once, then made private again (which unpublishes it: ree_published_public_check). */
    await db().update(schema.ree).set({ isPublic: false, isPublished: false }).where(eq(schema.ree.id, privateOne.id));
    await db().update(schema.ree).set({ moderatedAt: new Date(), isPublic: false, isPublished: false }).where(eq(schema.ree.id, takenDown.id));
    expect(await deleteRee(owner, deleted.id)).toBe(true);

    const pages = (await sitemap({ id: 'pages' })).map((entry) => entry.url);
    for (const path of ['', '/explore', '/pricing', '/legal/terms', '/legal/privacy']) {
      expect(pages).toContain(`https://re0.test/zh${path}`);
      expect(pages).toContain(`https://re0.test/en${path}`);
    }
    expect(pages.join('\n')).not.toContain('/r/');
    const entries = (await Promise.all((await sitemapIds()).filter((id) => id.startsWith('rees-')).map((id) => sitemap({ id })))).flat();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain(`https://re0.test/zh/r/${shown.slug}`);
    expect(urls).toContain(`https://re0.test/en/r/${shown.slug}`);
    for (const hidden of [privateOne, unpublished, takenDown, deleted]) expect(urls.join('\n')).not.toContain(`/r/${hidden.slug}`);
    expect([...pages, ...urls].some((url) => /re0\.test\/(r|s|explore|pricing)\b/.test(url))).toBe(false);
    /* Nothing the sitemap lists may be one robots.txt keeps crawlers off. */
    for (const url of [...pages, ...urls]) expect(crawlable(new URL(url).pathname + new URL(url).search), url).toBe(true);
    expect(entries.find((entry) => entry.url === `https://re0.test/en/r/${shown.slug}`)).toMatchObject({
      lastModified: expect.any(Date),
      alternates: { languages: { zh: `https://re0.test/zh/r/${shown.slug}`, en: `https://re0.test/en/r/${shown.slug}`, 'x-default': `https://re0.test/en/r/${shown.slug}` } },
    });
    vi.unstubAllEnvs();
  });

  it('lists an official Ree once, on its English page, with no hreflang (A7)', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    const owner = await person();
    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, owner));
    const official = await ree(owner);
    const entries = (await Promise.all((await sitemapIds()).filter((id) => id.startsWith('rees-')).map((id) => sitemap({ id })))).flat();
    const listed = entries.filter((entry) => entry.url.endsWith(`/r/${official.slug}`));
    expect(listed).toEqual([{ url: `https://re0.test/en/r/${official.slug}`, lastModified: expect.any(Date), changeFrequency: 'weekly', priority: 0.8 }]);
    vi.unstubAllEnvs();
  });

  it('lists exactly the Explore categories whose page has Rees, in both languages', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    await ree(await person());
    const pages = (await sitemap({ id: 'pages' })).map((entry) => entry.url);
    for (const category of REE_CATEGORIES) {
      const { total } = await explore({ q: '', category, sort: 'active' }, { cursor: null, size: 1 });
      for (const locale of ['zh', 'en']) expect(pages.includes(`https://re0.test/${locale}/explore?category=${category}`)).toBe(total > 0);
    }
    expect(pages).toContain('https://re0.test/en/explore?category=technology');
    for (const url of pages) expect(crawlable(new URL(url).pathname + new URL(url).search), url).toBe(true);
    vi.unstubAllEnvs();
  });

  it('serves /sitemap.xml as an index of the parts there are, and 404s a part that is not', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    await ree(await person());
    const ids = await sitemapIds();
    expect(ids[0]).toBe('pages');
    expect(ids).toContain('rees-1');
    expect(ids.every((id) => /^(pages|rees-\d+|posts-\d+)$/.test(id))).toBe(true);
    const response = await sitemapIndex();
    expect(response.headers.get('content-type')).toBe('application/xml');
    const xml = await response.text();
    expect([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])).toEqual(ids.map((id) => `https://re0.test/sitemap/${id}.xml`));
    const past = ids.filter((id) => id.startsWith('rees-')).length + 1;
    await expect(sitemap({ id: `rees-${past}` })).rejects.toThrow();
    await expect(sitemap({ id: 'nope' })).rejects.toThrow();
    vi.unstubAllEnvs();
  });

  it('serves each part at /sitemap/<id>.xml, gzipped for a client that takes it, and 404s one that is not', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    const shown = await ree(await person());
    const ids = (await sitemapIds()).filter((id) => id.startsWith('rees-'));
    const plain = await Promise.all(ids.map((id) => sitemapGet(`${id}.xml`)));
    for (const response of plain) {
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/xml');
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(response.headers.get('vary')).toBe('Accept-Encoding');
    }
    const xml = (await Promise.all(plain.map((response) => response.text()))).join('\n');
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9"/);
    expect(xml).toContain(`<loc>https://re0.test/zh/r/${shown.slug}</loc>\n<xhtml:link rel="alternate" hreflang="zh" href="https://re0.test/zh/r/${shown.slug}" />`);
    const [first] = ids;
    const gzipped = await sitemapGet(`${first}.xml`, 'gzip, deflate, br');
    expect(gzipped.headers.get('content-encoding')).toBe('gzip');
    const body = Buffer.from(await gzipped.arrayBuffer());
    expect(Number(gzipped.headers.get('content-length'))).toBe(body.length);
    expect(gunzipSync(body).toString()).toBe(await (await sitemapGet(`${first}.xml`)).text());
    expect((await sitemapGet(`${first}.xml`, 'gzip;q=0, identity')).headers.get('content-encoding')).toBeNull();
    const index = await sitemapIndexRoute(new Request('https://re0.test/sitemap.xml', { headers: { 'accept-encoding': 'gzip' } }));
    expect(gunzipSync(Buffer.from(await index.arrayBuffer())).toString()).toContain(`<loc>https://re0.test/sitemap/${first}.xml</loc>`);
    for (const file of [`rees-${ids.length + 1}.xml`, 'nope.xml', `${first}`, `${first}.txt`, 'pages.xml.gz']) expect((await sitemapGet(file)).status, file).toBe(404);
    expect((await sitemapGet('pages.xml')).status).toBe(200);
    vi.unstubAllEnvs();
  });

  it('lists only Rees whose page shows an answered question, by the rule the page goes by', async () => {
    vi.stubEnv('APP_BASE_URL', 'https://re0.test');
    const owner = await person();
    const answer = 'Tea reached Japan in the ninth century [1].';
    const gap = 'The provided passages do not mention it; they describe something else [1].';
    const one = (reeId: string, values: Partial<typeof schema.postAnswer.$inferInsert> = {}, post: Partial<typeof schema.post.$inferInsert> = {}) =>
      (async () => {
        const [row] = await db().insert(schema.post).values({ userId: owner, source: 'post', question: `${uniqueName('Q')}?`, lang: 'en', visibility: 'public', status: 'published', publishedAt: new Date(), answerState: 'done', ...post }).returning({ id: schema.post.id });
        await db().insert(schema.postAnswer).values({ postId: row!.id, reeId, state: 'answered', text: answer, answeredAt: new Date(), ...values });
        return row!.id;
      })();
    const bare = () => ree(owner, { answered: false });
    const cases = {
      none: { ree: await bare(), listed: false },
      answered: { ree: await bare(), listed: true },
      pinnedOnly: { ree: await bare(), listed: true },
      uncovered: { ree: await bare(), listed: false },
      opensWithGap: { ree: await bare(), listed: false },
      hiddenAnswer: { ree: await bare(), listed: false },
      stillAnswering: { ree: await bare(), listed: false },
      privatePost: { ree: await bare(), listed: false },
      hiddenPost: { ree: await bare(), listed: false },
      refusalAndAnswer: { ree: await bare(), listed: true },
    };
    await one(cases.answered.ree.id);
    await one(cases.pinnedOnly.ree.id, { pinnedAt: new Date() });
    await one(cases.uncovered.ree.id, { uncovered: true });
    await one(cases.opensWithGap.ree.id, { text: gap });
    await one(cases.hiddenAnswer.ree.id, { hiddenBy: 'owner' });
    await one(cases.stillAnswering.ree.id, { state: 'answering', text: undefined, answeredAt: undefined });
    await one(cases.privatePost.ree.id, {}, { visibility: 'private' });
    await one(cases.hiddenPost.ree.id, {}, { status: 'hidden' });
    await one(cases.refusalAndAnswer.ree.id, { text: gap });
    await one(cases.refusalAndAnswer.ree.id);

    const listedSlugs = async () => {
      const slugs = new Set<string>();
      const { total } = await sitemapReeTotals();
      for (let offset = 0; offset < total; offset += 100) for (const row of await sitemapRees({ offset, limit: 100 })) slugs.add(row.slug);
      expect(slugs.size).toBe(total);
      return slugs;
    };
    const slugs = await listedSlugs();
    for (const [name, { ree: row, listed }] of Object.entries(cases)) {
      /* The sitemap, the rule on its own, and the list the page renders (which is what the page's robots go by) agree. */
      expect(slugs.has(row.slug), name).toBe(listed);
      const byRule = await db().select({ id: schema.ree.id }).from(schema.ree).where(and(eq(schema.ree.id, row.id), hasAnsweredExample()));
      expect(byRule.length === 1, name).toBe(listed);
      expect((await reeAnsweredExamples(row.id)).length > 0, name).toBe(listed);
    }
    const urls = (await Promise.all((await sitemapIds()).filter((id) => id.startsWith('rees-')).map((id) => sitemap({ id })))).flat().map((entry) => entry.url);
    expect(urls).toContain(`https://re0.test/en/r/${cases.answered.ree.slug}`);
    expect(urls.join('\n')).not.toContain(`/r/${cases.none.ree.slug}`);

    /* Nothing is stored: the first example lists a Ree, at its own place by age; the last one going takes it out. */
    const first = await one(cases.none.ree.id);
    const ordered = async () => (await sitemapRees({ offset: 0, limit: 100_000 })).map((row) => row.slug);
    let order = await ordered();
    expect(order.indexOf(cases.none.ree.slug)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(cases.none.ree.slug)).toBeLessThan(order.indexOf(cases.answered.ree.slug));
    expect(await setPostTrashed(owner, first, true)).toBe(true);
    order = await ordered();
    expect(order).not.toContain(cases.none.ree.slug);

    /* Explore still shows every public Ree: its lastmod and its categories count the ones the sitemap leaves out. */
    const newest = new Date(Date.now() + 3_600_000);
    await db().update(schema.ree).set({ updatedAt: newest, category: 'design' }).where(eq(schema.ree.id, cases.uncovered.ree.id));
    expect((await sitemapReeTotals()).latest?.getTime()).toBe(newest.getTime());
    expect((await sitemapReeCategories()).find((row) => row.category === 'design')?.latest.getTime()).toBe(newest.getTime());
    vi.unstubAllEnvs();
  });

  it('counts the pages of 同一创作者的更多 Ree the way the list pages them (the ?ap= gate)', async () => {
    const owner = await person();
    const first = await ree(owner);
    const shown = await publicReeBySlug(first.slug);
    expect(shown).not.toBeNull();
    expect(await authorOthersPages(shown!)).toBe(1);
    for (let i = 0; i <= PUBLIC_LIST_PAGE_SIZE; i += 1) await ree(owner);
    const pages = await authorOthersPages(shown!);
    expect(pages).toBe(2);
    expect((await authorOthers(shown!, 99)).page).toBe(pages);
    /* The page's pager (GET /api/rees/[id]/author-rees): the same pages by the Ree's id, none for a Ree that is not public. */
    const second = await publicAuthorOthers(first.id, 2);
    expect(second).toMatchObject({ page: 2, pages: 2, total: PUBLIC_LIST_PAGE_SIZE + 1 });
    expect(second!.items).toHaveLength(1);
    expect(second!.items.map((item) => item.id)).not.toContain(first.id);
    expect((await publicAuthorOthers(first.id, 99))?.page).toBe(2);
    const hidden = await ree(owner, { published: false });
    expect(await publicAuthorOthers(hidden.id, 1)).toBeNull();
    expect(await publicAuthorOthers('not-a-uuid', 1)).toBeNull();
  });
});
