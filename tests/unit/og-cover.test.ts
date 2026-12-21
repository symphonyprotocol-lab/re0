/**
 * Posts' link previews (封面图设计稿, 2026-11-20): the cuts before satori's
 * line clamp, the answer excerpt's cleaning, the cover's version, and the
 * post page's Open Graph tags for each state of a post.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coverExcerpt, coverVersion, ems, fitLines, fitText } from '@/lib/og/text';
import { postCoverPath, postMetadata } from '@/lib/og/post-meta';
import type { PostCover } from '@/lib/services/posts';
import { ReeTile } from '@/lib/og/parts';
import { avatarColor } from '@/lib/domain/ree-mark';
import { QUERY_BASE_FEE } from '@/lib/constants';

beforeEach(() => vi.stubEnv('APP_BASE_URL', 'https://re0.io/'));
afterEach(() => vi.unstubAllEnvs());

describe('fitLines', () => {
  it('leaves what fits alone, folding whitespace', () => {
    expect(fitText('  How do  I\ndeploy? ', 40)).toBe('How do I deploy?');
    expect(fitLines('How do I deploy a Next.js app with a Postgres database on a small VPS?', 1072 / 54, 2, true)).toBe('How do I deploy a Next.js app with a Postgres database on a small VPS?');
  });

  it('cuts Chinese anywhere, with an ellipsis and no trailing punctuation', () => {
    expect(fitText('一二三四五六七八，十一十二十三', 10)).toBe('一二三四五六七八…');
    const cut = fitLines('我在杭州工作三年，社保和公积金都在杭州交，现在准备回老家成都发展，社保要不要转移？公积金能不能提取出来？', 1072 / 54, 2, true);
    expect(cut).toBe('我在杭州工作三年，社保和公积金都在杭州交，现在准备回老家成都发展，社保要不…');
  });

  it('cuts English after the last whole word of the last line', () => {
    expect(fitLines('My landlord in Berlin is asking for a 15% rent increase after only one year, citing renovations to the building we never asked for.', 1072 / 54, 2, true)).toBe('My landlord in Berlin is asking for a 15% rent increase after only one year…');
    expect(fitText('My landlord in Berlin is asking for a fifteen percent rent increase', 12)).toBe('My landlord in Berlin is…');
  });

  it('cuts a word longer than a line by its characters', () => {
    expect(fitText('Supercalifragilisticexpialidocious', 6)).toBe('Supercalifr…');
  });

  it('counts CJK as one em and ASCII by Nunito’s widths, wider in bold', () => {
    expect(ems('提问')).toBe(2);
    expect(ems('提问', true)).toBe(2);
    expect(ems('ab')).toBeCloseTo(1.13);
    expect(ems('ab', true)).toBeCloseTo(1.19);
    expect(ems('é')).toBeCloseTo(0.6);
  });
});

describe('coverExcerpt', () => {
  it('is plain text without citation markers', () => {
    expect(coverExcerpt('**Yes.** Run [Caddy](https://caddyserver.com) in front [1][2].\n\n- back up nightly [3]', 'en')).toBe('Yes. Run Caddy in front. back up nightly');
  });

  it('hides phone numbers and e-mail addresses an answer quoted from its sources', () => {
    const zh = coverExcerpt('可以先拨打 13812345678 咨询，或写信到 help@example.com [2]。', 'zh');
    expect(zh).not.toMatch(/13812345678|help@example\.com|\[2\]/);
    expect(zh).toContain('[已隐去]');
    expect(coverExcerpt('Call +1 415 555 0134 or mail jane.doe@example.org.', 'en')).not.toMatch(/555|jane/);
  });
});

describe('coverVersion', () => {
  const base = { question: 'Q?', lang: 'en', answers: 2, firstAnswerId: 'a1', firstText: 'Yes.' };

  it('is stable for the same picture and short enough for a URL', () => {
    expect(coverVersion(base)).toBe(coverVersion({ ...base }));
    expect(coverVersion(base)).toMatch(/^[A-Za-z0-9_-]{12}$/);
  });

  it('changes with a new answer, a new first answer, an edited question or another language', () => {
    const versions = new Set([coverVersion(base), coverVersion({ ...base, answers: 3 }), coverVersion({ ...base, firstAnswerId: 'a2' }), coverVersion({ ...base, question: 'Q2?' }), coverVersion({ ...base, lang: 'zh' }), coverVersion({ ...base, firstText: 'No.' })]);
    expect(versions.size).toBe(6);
  });
});

describe('postMetadata', () => {
  const id = '6f1c3c1e-8a3b-4d2e-9b1f-0c2d3e4f5a6b';
  const shown: Extract<PostCover, { state: 'shown' }> = {
    state: 'shown',
    lang: 'zh',
    question: '租房合同还没到期，房东要求提前收回房子，押金怎么算？',
    detail: '',
    answers: 2,
    indexable: 2,
    rees: [{ reeId: 'r1', name: '租房法律助手', avatar: null, color: 'sage' }, { reeId: 'r2', name: '消费维权指南', avatar: null, color: 'rose' }],
    first: { id: 'a1', reeId: 'r1', name: '租房法律助手', avatar: null, color: 'sage', text: '属于房东违约 [1]。', helpful: 3 },
    lead: '属于房东违约 [1]。',
    primaryId: null,
  };
  /* An English post, and one whose stored language its question does not bear out. */
  const english = { ...shown, lang: 'en' as const, question: 'What was the Fleet Prison?' };
  const unknown = { ...shown, lang: 'en' as const };

  it('names the versioned cover for Open Graph and a large Twitter card', () => {
    const meta = postMetadata(id, shown, 'en');
    const image = { url: postCoverPath(id, shown), width: 1200, height: 630 };
    expect(image.url).toMatch(new RegExp(`^/og/p/${id}\\?v=[A-Za-z0-9_-]{12}$`));
    expect(meta.openGraph).toMatchObject({ type: 'article', url: `https://re0.io/zh/p/${id}`, images: [image] });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', images: [image] });
    expect(meta.robots).toBeUndefined();
  });

  it('is canonical at the URL in the post\'s language from both URLs, with no hreflang', () => {
    for (const locale of ['zh', 'en'] as const) {
      const en = postMetadata(id, english, locale);
      expect(en.alternates).toEqual({ canonical: `https://re0.io/en/p/${id}` });
      expect(en.openGraph).toMatchObject({ url: `https://re0.io/en/p/${id}`, locale: 'en_US', alternateLocale: [] });
      const zh = postMetadata(id, shown, locale);
      expect(zh.alternates).toEqual({ canonical: `https://re0.io/zh/p/${id}` });
      expect(zh.openGraph).toMatchObject({ url: `https://re0.io/zh/p/${id}`, locale: 'zh_CN', alternateLocale: [] });
    }
  });

  it('stays canonical on each URL, with hreflang, when the question is not in the language recorded', () => {
    const paths = { zh: `https://re0.io/zh/p/${id}`, en: `https://re0.io/en/p/${id}`, 'x-default': `https://re0.io/en/p/${id}` };
    for (const cover of [unknown, { ...shown, question: 'What was the Fleet Prison?' }, { ...shown, question: 'React 的 useEffect 是什么？' }]) {
      expect(postMetadata(id, cover, 'zh').alternates).toEqual({ canonical: paths.zh, languages: paths });
      expect(postMetadata(id, cover, 'en').alternates).toEqual({ canonical: paths.en, languages: paths });
      expect(postMetadata(id, cover, 'en').openGraph).toMatchObject({ url: paths.en, locale: 'en_US', alternateLocale: ['zh_CN'] });
      expect(postMetadata(id, cover, 'zh').openGraph).toMatchObject({ url: paths.zh, locale: 'zh_CN', alternateLocale: ['en_US'] });
    }
  });

  it('names the earlier post that asked the same question as its canonical, with no hreflang', () => {
    const primaryId = '00000000-0000-4000-8000-000000000001';
    for (const locale of ['zh', 'en'] as const) {
      const meta = postMetadata(id, { ...english, primaryId }, locale);
      expect(meta.alternates).toEqual({ canonical: `https://re0.io/en/p/${primaryId}` });
      expect(meta.openGraph).toMatchObject({ url: `https://re0.io/en/p/${primaryId}` });
      /* Still its own page: its own title, cover and answers, and not kept out of search by a tag. */
      expect(meta.title).toBe('What was the Fleet Prison?');
      expect(meta.openGraph).toMatchObject({ images: [{ url: postCoverPath(id, english) }] });
      expect(meta.robots).toBeUndefined();
      /* A language not known: the primary's page in the reader's language. */
      expect(postMetadata(id, { ...unknown, primaryId }, locale).alternates).toEqual({ canonical: `https://re0.io/${locale}/p/${primaryId}` });
    }
  });

  it('describes the page with the opening of its answer: plain text, no markers, one line cut on a word', () => {
    const lead = '## Short answer\n\nThe **Fleet Prison** was a London gaol for debtors [1][2].\nIt stood beside the Fleet river from the twelfth century [3], and Griffiths describes its wardens selling lodging, food and even liberty to those who could pay.';
    const meta = postMetadata(id, { ...english, lead }, 'en');
    const description = meta.description!;
    expect(description).toMatch(/^Short answer The Fleet Prison was a London gaol for debtors\. It stood beside the Fleet river from the twelfth century, and Griffiths .*…$/);
    expect(Array.from(description).length).toBeLessThanOrEqual(155);
    expect(Array.from(description).length).toBeGreaterThan(120);
    expect(description).not.toMatch(/[\n*#[\]]/);
    expect(meta.openGraph?.description).toBe(description);
    expect(meta.twitter?.description).toBe(description);
    /* The title is still the question. */
    expect(meta.title).toBe('What was the Fleet Prison?');
    expect(postMetadata(id, shown, 'zh').description).toBe('属于房东违约。');
  });

  it('describes the page with the question, or its detail, when no answer can be quoted', () => {
    /* No answer yet, or only refusals: `postCover` gives no lead. */
    expect(postMetadata(id, { ...english, answers: 0, indexable: 0, rees: [], first: null, lead: null }, 'en').description).toBe('What was the Fleet Prison?');
    expect(postMetadata(id, { ...english, indexable: 0, lead: null }, 'en').description).toBe('What was the Fleet Prison?');
    expect(postMetadata(id, { ...english, detail: 'In Griffiths\'s account.', lead: null }, 'en').openGraph?.description).toBe('In Griffiths\'s account.');
    /* An answer with no words leaves nothing to quote. */
    expect(postMetadata(id, { ...english, lead: ' \n' }, 'en').description).toBe('What was the Fleet Prison?');
  });

  it('keeps a post out of search when every shown answer is a refusal, and indexes it once one is not', () => {
    expect(postMetadata(id, { ...shown, indexable: 0 }, 'en').robots).toEqual({ index: false, follow: true });
    expect(postMetadata(id, { ...shown, indexable: 1 }, 'en').robots).toBeUndefined();
  });

  it('gives a new image URL once another Ree answers', () => {
    const more = { ...shown, answers: 3, rees: [...shown.rees, { reeId: 'r3', name: 'Third', avatar: null, color: 'default' }] };
    expect(postCoverPath(id, more)).not.toBe(postCoverPath(id, shown));
  });

  it('keeps an unanswered post out of search, cover and all', () => {
    const meta = postMetadata(id, { ...shown, answers: 0, indexable: 0, rees: [], first: null, lead: null }, 'zh');
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image' });
  });

  it('gives away nothing of a private post: no image, no question, no index', () => {
    for (const cover of [{ state: 'private' } as const, null]) {
      const meta = postMetadata(id, cover, 'zh');
      expect(meta.title).toEqual({ absolute: 'RE0' });
      expect(meta.robots).toEqual({ index: false, follow: true });
      expect(meta.openGraph && 'images' in meta.openGraph).toBe(false);
      expect(meta.twitter && 'images' in meta.twitter).toBe(false);
      expect(JSON.stringify(meta)).not.toContain('/og/p/');
    }
  });

  it('shows the site image in the page language for a hidden, deleted or unapproved post', () => {
    const meta = postMetadata(id, { state: 'gone', lang: 'en' }, 'zh');
    expect(meta.openGraph).toMatchObject({ images: [{ url: '/og/site/zh', alt: 'RE0 — 问一次，多个 Ree 来回答。' }] });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', images: [{ url: '/og/site/zh' }] });
    expect(meta.robots).toEqual({ index: false, follow: true });
  });
});

describe('a Ree’s avatar in a link preview', () => {
  const tile = (props: Parameters<typeof ReeTile>[0]) => ReeTile(props) as unknown as { type: string; props: { style: Record<string, unknown>; children?: unknown; src?: string } };

  it('is two letters of its name in white on its colour, in a circle, as the site draws it', () => {
    const drawn = tile({ id: 'r1', name: '租房法律助手', color: 'sage', size: 42 });
    expect(drawn.props.children).toBe('租房');
    expect(drawn.props.style).toMatchObject({ background: '#12b886', color: '#ffffff', borderRadius: 999 });
    /* Satori reads every style value as a string: without a ring there is no border key at all. */
    expect(drawn.props.style).not.toHaveProperty('border');
    expect(tile({ id: 'r1', name: 'x', size: 36, ring: '#ffffff' }).props.style).toMatchObject({ border: '3px solid #ffffff' });
    expect(tile({ id: 'r2', name: 'Japan Road Trips', color: 'slate', size: 34 }).props).toMatchObject({ children: 'JT', style: { background: '#3b8cff' } });
  });

  it('takes the colour its id picks when the owner picked none', () => {
    const hex = { c1: '#12b886', c2: '#3b8cff', c3: '#ff5c93', c4: '#f5a623', c5: '#8b6cff', c6: '#10b4c8' };
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) expect(tile({ id, name: 'x', color: 'default', size: 36 }).props.style.background).toBe(hex[avatarColor({ id, color: 'default' })]);
  });

  it('shows an uploaded picture as it is', () => {
    expect(tile({ id: 'r1', name: 'x', image: 'data:image/png;base64,AA', size: 36 })).toMatchObject({ type: 'img', props: { src: 'data:image/png;base64,AA' } });
  });

  /* Fetching the web font fails here, as it can in production: the previews still draw, in the built-in font. */
  const isPng = async (image: Response) => Array.from(new Uint8Array(await image.arrayBuffer()).slice(1, 4), (byte) => String.fromCharCode(byte)).join('') === 'PNG';

  it('renders in the site’s link preview', async () => {
    const { siteOpenGraphImage } = await import('@/lib/og/site-image');
    expect(await isPng(await siteOpenGraphImage('en'))).toBe(true);
  });

  it('renders in a Ree’s link preview', async () => {
    vi.doMock('@/lib/services/public-rees', () => ({ publicReeBySlug: async () => ({ id: 'r1', name: 'Rent Law Helper', description: 'Answers on tenancy law.', color: 'default', avatarBlob: null, queryFee: 5, sources: 12, answers: 40 }) }));
    const { reeOpenGraphImage } = await import('@/lib/og/ree-image');
    expect(await isPng(await reeOpenGraphImage('rent-law'))).toBe(true);
    vi.doUnmock('@/lib/services/public-rees');
  });

  it('draws a Ree’s price and sources, and no answer count', async () => {
    const { reeCardData } = await import('@/lib/og/ree-image');
    const ree = { id: 'r1', name: 'Rent Law Helper', description: 'Answers on tenancy law.', color: 'default', queryFee: 5, sources: 12, answers: 40 };
    const data = reeCardData(ree, null);
    expect(data).toEqual({ id: 'r1', name: 'Rent Law Helper', color: 'default', image: null, description: 'Answers on tenancy law.', price: `${QUERY_BASE_FEE + 5} credits / answer`, facts: '12 sources' });
    expect(reeCardData({ ...ree, sources: 1 }, null).facts).toBe('1 source');
    /* Another answer changes nothing the card draws. */
    const answeredAgain = { ...ree, answers: 41 };
    expect(reeCardData(answeredAgain, null)).toEqual(data);
    expect(JSON.stringify(data)).not.toMatch(/40|answers/);
  });
});
