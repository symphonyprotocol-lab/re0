/**
 * The new shared cards and answers (components/content): what each viewer
 * sees and may do. They draw the server's data and nothing else.
 */
import { createElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { fill } from '@/i18n/format';
import type { CitationSnapshot } from '@/lib/domain/answer';
import { SHARE_STATES } from '@/components/content/share-state';
import type { AiAnswerView, PostAnswerView, PostView } from '@/lib/domain/post';

vi.mock('next/navigation', () => ({ usePathname: () => '/zh', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { AiAnswerCard, AiGuide, AiRound } = await import('@/components/content/ai-answer');
const { AnswerArticle, WaitingAnswer } = await import('@/components/content/answer');
const { Action, ConfirmAction } = await import('@/components/content/bits');
const { AnswerSources, AnswerText } = await import('@/components/content/answer-text');
const { FavoriteButton } = await import('@/components/content/favorite-button');
const { PostCard } = await import('@/components/content/post-card');
const { PostImages } = await import('@/components/content/post-images');
const { HashtagText, PostHelpful, PostSave, QuoteCard, QuoteStrip } = await import('@/components/content/post-parts');
const { ReeCard, ReeCover } = await import('@/components/content/ree-card');
const { SiteBrand } = await import('@/components/shell/site-brand');
const { ReeTile } = await import('@/components/ui/kit/discover');

const NOW = Date.parse('2026-12-01T12:00:00Z');
const none = () => {};

/** The HTML, without the mark every link has for while its page loads. */
function html(node: ReactNode, locale: 'zh' | 'en' = 'zh'): string {
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: node })).replace(/<span class="workspace-link-progress"[^>]*><\/span>/g, '');
}

/** The links whose address starts with `href`, as [address, rel]. */
const links = (out: string, href: string) =>
  [...out.matchAll(/<a ([^>]*)>/g)].flatMap(([, attributes]) => {
    const at = /href="([^"]*)"/.exec(attributes!)?.[1] ?? '';
    return at.startsWith(href) ? [[at, /rel="([^"]*)"/.exec(attributes!)?.[1] ?? null]] : [];
  });

const citation: CitationSnapshot = { index: 1, knowledgeId: 'k1', title: 'Leave guide', kind: 'page', locator: { heading: 'Annual leave' }, excerpt: 'Seven days.' };

const answer = (over: Partial<PostAnswerView> = {}): PostAnswerView => ({
  id: 'a1', reeId: 'r1', reeSlug: 'hr-basics', reeName: 'HR Basics', reeAvatar: null, reeColor: 'default', ownerName: 'Owner', price: 20, official: false, similarity: 0.82, state: 'answered',
  text: 'Seven days [1].', truncated: false, citations: [citation], helpful: 4, voted: false, pinned: false, paid: false, unhelpful: 0, unvoted: false, cost: null, ...over,
});

const post = (over: Partial<PostView> = {}): PostView => ({
  id: 'p1', visibility: 'public', title: null, pinned: false, archived: false, publishedCopyId: null, question: 'How much leave do I get? #leave', detail: '', lang: 'en', category: 'professional',
  author: { kind: 'user', name: 'Grace Liu', avatar: null, mine: false }, status: 'published', answerState: 'done', answered: 1, candidates: 3, skipped: 2, helpful: 7, voted: false, saved: false, following: false,
  createdAt: '2026-12-01T09:00:00Z', answers: [answer()], summary: null, summaryStale: false, summaryRewriteFree: false, hiddenBy: null, quote: null, quotes: 0, images: [], channels: [],
  followupCount: 0, followups: [], followupCandidates: [], followupBlocked: null, followupAiOnly: false, paidRequests: [], spent: null, aiAnswer: null, deleted: false, ...over,
});

const ai = (over: Partial<AiAnswerView> = {}): AiAnswerView => ({
  id: 'ai1', state: 'answered', text: 'Usually a week [1].', truncated: false, vote: null, cost: 0, retry: false, folded: false, mine: false, review: 'passed', private: false, ...over,
});

const card = (view: PostView, signedIn = true, locale: 'zh' | 'en' = 'zh') => html(createElement(PostCard, { post: view, now: NOW, signedIn }), locale);

describe('a post card', () => {
  it('shows the question, the top answer and its first source, and links to both the post and its answers', () => {
    const out = card(post({ channels: ['leave'], followupCount: 2, images: [{ url: '/media/a', thumbUrl: '/media/a-t' }, { url: '/media/b', thumbUrl: '/media/b-t' }] }));
    expect(out).toContain('Grace Liu');
    expect(out).toContain('>How much leave do I get? #leave</a>');
    expect(out).toContain('href="/zh/p/p1#answers"');
    expect(out).toContain('href="/zh/p/p1#followup"');
    expect(out).toContain('href="/zh/c/leave"');
    expect(out).toContain('<p>Seven days.</p>');
    expect(out).toContain('[1] Leave guide');
    expect(out).toContain('src="/media/a-t"');
    expect(out).not.toContain('/media/b');
  });

  it('heads the card with an h2, so a list right under a page\'s h1 skips no level, on its author\'s list too', () => {
    for (const out of [card(post()), html(createElement(PostCard, { post: post(), now: NOW, signedIn: true, mine: true }))]) {
      expect(out).toMatch(/<h2 class="pcard-q"><a [^>]*>How much leave do I get\?/);
      expect(out).not.toContain('<h3');
    }
  });

  it('never names an anonymous author or a visitor', () => {
    expect(card(post({ author: { kind: 'hidden', mine: false } }))).toContain('>一位用户</b>');
    expect(card(post({ author: { kind: 'hidden', mine: true } }))).toContain('>你</b>');
    expect(card(post({ author: { kind: 'visitor' } }))).toContain('>一位访客</b>');
    expect(card(post({ author: { kind: 'example' } }))).toContain('示例问题');
  });

  it('sends a visitor to sign in, and back to the post, to vote or save', () => {
    const out = card(post(), false);
    expect(links(out, '/login')).toEqual(Array(2).fill(['/login?returnTo=%2Fp%2Fp1', 'nofollow']));
    expect(out).not.toContain('aria-pressed');
  });

  it('shows a private post to its author without anything others would use', () => {
    const out = card(post({ visibility: 'private', title: 'Leave', pinned: true, archived: true, author: { kind: 'user', name: 'Me', avatar: null, mine: true } }));
    expect(out).toContain('私密 · 仅你可见');
    expect(out).toContain('>Leave</a>');
    expect(out).not.toContain('有帮助');
    expect(out).not.toContain('aria-label="收藏"');
    expect(out).not.toContain('复制链接');
    expect(out).not.toContain('专业知识');
  });

  it('says a private question nobody answered is never listed', () => {
    const out = card(post({ visibility: 'private', answered: 0, answers: [] }));
    expect(out).toContain('不会出现在');
    expect(out).not.toContain('/rees/new');
    expect(card(post({ answered: 0, answers: [] }))).toContain('href="/rees/new"');
  });

  it.each([
    ['pending', { status: 'pending' }, '正在审核问题'],
    ['rejected', { status: 'rejected' }, '没有通过审核'],
    ['taken down', { status: 'hidden', hiddenBy: 'admin' }, '已被管理员下架'],
    ['reported', { status: 'hidden', hiddenBy: 'reports' }, '被多人举报'],
  ] as const)('says a %s post is so', (_, over, text) => {
    expect(card(post({ ...over, answered: 0, answers: [] }))).toContain(text);
  });

  it('says first that a post is not published, once, and keeps its answer', () => {
    for (const [over, text] of [
      [{ status: 'hidden', hiddenBy: 'admin' }, '已被管理员下架'],
      [{ status: 'hidden', hiddenBy: 'reports' }, '被多人举报'],
      [{ status: 'rejected' }, '没有通过审核'],
      [{ status: 'pending' }, '正在审核问题'],
    ] as const) {
      const below: [Partial<PostView>, string | null][] = [
        [{}, 'Seven days.'],
        [{ answered: 0, answers: [], aiAnswer: ai() }, 'Usually a week'],
        [{ answered: 0, answers: [] }, null],
      ];
      for (const [under, shows] of below) {
        const out = card(post({ ...over, ...under }));
        expect(out.split(text), `${text} ${shows}`).toHaveLength(2);
        if (shows) expect(out.indexOf(text)).toBeLessThan(out.indexOf(shows));
        if (shows) expect(out).toContain(shows);
        expect(out).not.toContain('还没有 Ree 能回答');
      }
    }
  });

  it('says nothing more of a published post than before', () => {
    expect(card(post())).not.toMatch(/ui-note|content-pending|pcard-empty/);
    expect(card(post({ answered: 0, answers: [], aiAnswer: ai() }))).not.toMatch(/ui-note|content-pending|pcard-empty/);
    expect(card(post({ answered: 0, answers: [] })).match(/pcard-empty/g)).toHaveLength(1);
    /* Still being answered, with one answer: only the answer, as before. */
    expect(card(post({ answerState: 'answering' }))).not.toMatch(/content-pending/);
  });

  it('has 有帮助, save and the link only where others can see the post', () => {
    for (const signedIn of [true, false]) {
      for (const text of ['有帮助', '收藏', '复制链接']) expect(card(post(), signedIn), text).toContain(text);
      for (const over of [{ status: 'pending' }, { status: 'rejected' }, { status: 'hidden', hiddenBy: 'admin' }, { status: 'hidden', hiddenBy: 'reports' }, { deleted: true }, { visibility: 'private' }] as const) {
        const out = card(post(over), signedIn);
        for (const text of ['有帮助', '收藏', '复制链接', 'pcard-acts', '/login']) expect(out, `${JSON.stringify(over)} ${text}`).not.toContain(text);
        /* Wherever they are put, not only on a card. */
        expect(html(createElement(PostHelpful, { post: post(over), signedIn, onChange: none }))).toBe('');
        expect(html(createElement(PostSave, { post: post(over), signedIn, onChange: none }))).toBe('');
      }
    }
  });

  it('says what it is still waiting for', () => {
    expect(card(post({ answerState: 'answering', answered: 0, answers: [] }))).toContain('role="status"');
    const request = { id: 'q', reeId: 'r', reeSlug: 's', reeName: 'Paid', reeAvatar: null, reeColor: 'default', ownerName: 'O', similarity: null, mentioned: false, price: 40, state: 'awaiting' as const };
    expect(card(post({ answered: 0, answers: [], paidRequests: [request] }))).toContain('等你确认：1 个');
  });

  it('marks an AI answer as not a Ree’s', () => {
    const out = card(post({ answered: 0, answers: [], aiAnswer: ai() }));
    expect(out).toContain('AI 通用回答 · 还在等 Ree');
    expect(out).toContain('is-ai');
    expect(out).not.toContain('还没有 Ree 能回答');
  });

  it('opens a quoted answer where it is, and says nothing of one that is gone', () => {
    const quote = { kind: 'answer', available: true, postId: 'p0', question: 'Old?', author: { kind: 'hidden', mine: false }, createdAt: '2026-11-30T00:00:00Z', answer: { id: 'a0', reeId: 'rx', reeName: 'X', reeSlug: 'x', reeAvatar: null, reeColor: 'default', text: 'Yes' } } as const;
    expect(card(post({ quote }))).toContain('href="/zh/p/p0#a-a0"');
    const gone = card(post({ quote: { kind: 'post', available: false } }));
    expect(gone).toContain('被引用的内容已不可见');
    expect(gone).not.toContain('/p/p0');
  });

  it('gives a Ree one colour: in a quote, its answer and its cover, whether or not its owner chose one', () => {
    const colorOf = (out: string, name: string) => new RegExp(`--${name}:(var\\(--color-re-c\\d\\))`).exec(out)?.[1];
    for (let n = 0; n < 12; n += 1) {
      for (const color of ['default', 'sage']) {
        const ree = { id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, slug: `slug-${n}`, name: 'X' };
        const mark = { reeId: ree.id, reeName: ree.name, reeSlug: ree.slug, reeAvatar: null, reeColor: color };
        const quote = { kind: 'answer', available: true, postId: 'p0', question: 'Old?', author: { kind: 'hidden', mine: false }, createdAt: '2026-11-30T00:00:00Z', answer: { id: 'a0', text: 'Yes', ...mark } } as const;
        const cover = colorOf(html(createElement(ReeCover, { ree: { ...ree, color, coverBlob: null } })), 'cover');
        expect(cover).toBeDefined();
        expect(colorOf(html(createElement(QuoteCard, { quote, now: NOW })), 'c'), `${n} ${color}`).toBe(cover);
        expect(colorOf(html(createElement(AnswerArticle, { answer: answer(mark), onSource: none })), 'c')).toBe(cover);
      }
    }
  });

  it('is in English too, one Ree in the singular (v48 saved-posts)', () => {
    expect(card(post(), true, 'en')).toContain('1 Ree answered · See all answers');
  });
});

it('keeps a small action that is still being saved focusable: it is only marked as disabled', () => {
  for (const disabled of [true, false]) {
    const out = html([createElement(Action, { key: 'a', icon: 'thumbUp', disabled, onClick: none }, 'Vote'), createElement(ConfirmAction, { key: 'b', icon: 'info', label: 'Report', question: 'Sure?', disabled, onConfirm: none })]);
    expect(out.match(/<button/g)).toHaveLength(2);
    expect(out.match(/ aria-disabled="true"/g) ?? []).toHaveLength(disabled ? 2 : 0);
    expect(out).not.toMatch(/ disabled=/);
  }
});

it('a small action ignores presses while it is being saved, and not after', () => {
  const pressed = vi.fn();
  const press = (disabled?: boolean) => (Action({ icon: 'thumbUp', disabled, onClick: pressed }) as ReactElement<{ onClick: () => void }>).props.onClick();
  press(true);
  expect(pressed).not.toHaveBeenCalled();
  press(false);
  expect(pressed).toHaveBeenCalledTimes(1);
  press();
  expect(pressed).toHaveBeenCalledTimes(2);
});

describe('ConfirmAction while it is being saved', () => {
  type Button = ReactElement<{ onClick: () => void; onConfirm?: () => void; children: ReactNode }>;

  /** ConfirmAction, pressed as it is drawn; React draws it again for what that changed. `disabled` and the press are each drawing's. */
  function pressing(steps: { disabled: boolean; press?: (drawn: Button) => Button }[], onConfirm: () => void): string {
    let drawing = 0;
    function Pressed() {
      const step = steps[Math.min(drawing, steps.length - 1)]!;
      const drawn = ConfirmAction({ icon: 'info', label: 'Report', question: 'Sure?', disabled: step.disabled, onConfirm }) as Button;
      if (drawing < steps.length) {
        drawing += 1;
        step.press?.(drawn).props.onClick();
      }
      return drawn;
    }
    return html(createElement(Pressed));
  }
  const itself = (drawn: Button) => drawn;
  /* Once asking, ConfirmAction draws ConfirmPrompt: its confirm is the prompt's onConfirm. */
  const yes = (drawn: Button) => ({ props: { onClick: drawn.props.onConfirm! } }) as unknown as Button;

  it('does not ask', () => {
    expect(pressing([{ disabled: false, press: itself }], none)).toContain('Sure?');
    expect(pressing([{ disabled: true, press: itself }], none)).not.toContain('Sure?');
  });

  it('does not confirm', () => {
    const confirmed = vi.fn();
    expect(pressing([{ disabled: false, press: itself }, { disabled: true, press: yes }], confirmed)).toContain('Sure?');
    expect(confirmed).not.toHaveBeenCalled();
    expect(pressing([{ disabled: false, press: itself }, { disabled: false, press: yes }], confirmed)).not.toContain('Sure?');
    expect(confirmed).toHaveBeenCalledTimes(1);
  });
});

it('links only the tags a post is filed under', () => {
  const out = html(createElement(HashtagText, { text: 'On #leave and #pay', channels: ['leave'] }));
  expect(out).toContain('href="/zh/c/leave"');
  expect(out).toContain('#pay');
  expect(out).not.toContain('/c/pay');
});

describe('an answer', () => {
  it('makes a button only of a number with a source', () => {
    const out = html(createElement(AnswerText, { text: 'Yes **now [1]** [2].', citations: [citation], onSource: none }));
    expect(out.match(/class="ans-cite"/g)).toHaveLength(1);
    expect(out).toContain('<strong>now <button');
    expect(out).toContain('<span>[2]</span>');
  });

  it('in a summary, draws its markers and none of the bare numbers', () => {
    const marker = (name: string, key: string) => createElement('i', { key }, name);
    const out = html(createElement(AnswerText, { text: 'Yes [A2] [1], **no [2]** [B].\n\n| [3] |\n| - |\n| [A] [4] |', marker, citations: [citation], onSource: none }));
    expect([...out.matchAll(/<i>(\w+)<\/i>/g)].map((match) => match[1])).toEqual(['A2', 'B', 'A']);
    expect(out).not.toMatch(/\[\d\]|ans-cite/);
    /* Its links keep their text. */
    expect(html(createElement(AnswerText, { text: 'See [1](https://example.com/a) and [A](https://example.com/b), not [1].', marker }))).toContain('See [1](https://example.com/a) and [A](https://example.com/b), not .');
    /* Only in a summary. */
    expect(html(createElement(AnswerText, { text: 'Yes [A2] [2].' }))).toContain('Yes [A2] <span>[2]</span>');
  });

  it('names only the columns a table’s head names', () => {
    const out = html(createElement(AnswerText, { text: '|a|\n|-|\n|x|kept|' }));
    expect(out).toContain('<thead><tr><th scope="col">a</th><td></td></tr></thead><tbody><tr><td>x</td><td>kept</td></tr></tbody>');
  });

  it('draws no more for a table than its limit', () => {
    const table = (columns: number, rows: number) => [`|${'a|'.repeat(columns)}`, `|${'-|'.repeat(columns)}`, ...Array(rows).fill('||')].join('\n');
    const elements = (text: string) => html(createElement(AnswerText, { text })).match(/<[a-z]/g)!.length;
    expect(elements(table(20, 49))).toBeGreaterThan(1_000);
    expect(elements(table(400, 1_000))).toBeLessThan(5);
    expect(elements(Array(20).fill(table(20, 49)).join('\n\n'))).toBeLessThan(1_200);
  });

  it('never turns its text into markup', () => {
    expect(html(createElement(AnswerText, { text: '<img src=x onerror=alert(1)>\n\n`<b>`' }))).not.toMatch(/<img|<b>/);
  });

  it('is a bubble when short and an article when long, and says when it did not complete', () => {
    expect(html(createElement(AnswerText, { text: 'Short.' }))).not.toContain('is-article');
    const long = html(createElement(AnswerText, { text: '# Steps\n\n1. One\n\n| a |\n| - |\n| b |', failed: true }));
    expect(long).toContain('is-article');
    expect(long).toContain('<h3>Steps</h3>');
    expect(long).toContain('<th scope="col">a</th>');
    expect(long).toContain('回答没有完成');
  });

  it('lists every source by its number and title; where in it is for its panel', () => {
    const out = html(createElement(AnswerSources, { citations: [citation], onSource: none }));
    expect(out).toContain('[1] Leave guide');
    expect(out).not.toContain('Leave guide · Annual leave');
    expect(html(createElement(AnswerSources, { citations: [], onSource: none }))).toBe('');
  });

  it('says whose Ree it is and what an answer costs, and offers only the actions it is given', () => {
    const bare = html(createElement(AnswerArticle, { answer: answer(), onSource: none }));
    expect(bare).toContain('id="a-a1"');
    expect(bare).toContain('Owner · 20 credits');
    expect(bare).not.toContain('匹配');
    /* Without a way to vote, only the count. */
    expect(bare).toContain('有帮助 4');
    for (const text of ['举报', '引用</a>', '继续问它', '复制']) expect(bare).not.toContain(text);
    const all = html(
      createElement(AnswerArticle, { answer: answer({ paid: true, official: true }), mentioned: true, onSource: none, actions: { onHelpful: none, onCopy: none, onReport: none, onAskMore: none, quote: { href: '/p/p1?compose=public', nofollow: true } } }),
    );
    for (const text of ['有帮助 4', '复制', '举报', '继续问它', '付费回答', '被 @']) expect(all).toContain(text);
    expect(all).not.toContain('官方');
    expect(links(all, '/zh/p/')).toEqual([['/zh/p/p1?compose=public', 'nofollow']]);
    expect(links(html(createElement(AnswerArticle, { answer: answer(), onSource: none, actions: { loginHref: '/login' } })), '/login')).toEqual([['/login', 'nofollow']]);
  });

  it('on a private post offers 没帮助, and marks a Ree added to the thread', () => {
    const out = html(createElement(AnswerArticle, { answer: answer({ cost: 20, unvoted: true }), added: true, onSource: none, actions: { onHelpful: none, onUnhelpful: none, onCopy: none } }));
    expect(out).toContain('没帮助');
    expect(out).toContain('新加');
    expect(out).not.toContain('匹配');
  });

  it('says it is being written', () => {
    expect(html(createElement(WaitingAnswer, { ree: { id: 'r', name: 'HR' } }))).toContain('正在回答…');
  });
});

describe('the AI answer', () => {
  const round = (view: AiAnswerView) => html(createElement(AiRound, { ai: view, postId: 'p1', onChange: none, onRefresh: none, note: 'Above' }));
  const own = (over: Partial<AiAnswerView>) => html(createElement(AiAnswerCard, { ai: ai({ mine: true, ...over }), onChange: none }));

  it('says it has no sources, and shows no source numbers', () => {
    const out = html(createElement(AiAnswerCard, { ai: ai(), onChange: none }));
    expect(out).toContain('无出处 · 仅供参考');
    expect(out).not.toContain('[1]');
    expect(out).not.toContain('ans-cite');
  });

  it('lets its asker vote 有帮助 (the design has no 没帮助), anyone else report it once it is public, and nobody report a private one', () => {
    expect(own({})).toContain('有帮助');
    expect(own({})).not.toContain('没帮助');
    expect(own({})).not.toContain('举报');
    const other = html(createElement(AiAnswerCard, { ai: ai(), onChange: none }));
    expect(other).toContain('举报');
    expect(other).not.toContain('没帮助');
    expect(html(createElement(AiAnswerCard, { ai: ai({ private: true, review: null }), onChange: none }))).not.toContain('举报');
  });

  it('tells its asker where the review stands', () => {
    expect(own({ review: 'pending' })).toContain('审核通过后所有人都能看到');
    expect(own({ review: 'rejected' })).toContain('没有通过审核');
    /* A private one has no 仅你可见 of its own: the page's mark says it. */
    expect(own({ review: null, private: true })).not.toContain('仅你可见');
  });

  it('shows each state: being written, skipped, folded, failed', () => {
    expect(round(ai({ state: 'running' }))).toContain('AI 正在写');
    const skipped = round(ai({ state: 'skipped_balance', retry: true }));
    expect(skipped).toContain('href="/settings?tab=balance"');
    expect(skipped).toContain('生成 AI 回答 · 20 credits');
    expect(round(ai({ state: 'skipped_balance' }))).not.toContain('生成 AI 回答 ·');
    const folded = round(ai({ folded: true }));
    expect(folded).toContain('aria-expanded="false"');
    expect(folded).not.toContain('Usually');
    expect(folded).not.toContain('Above');
    expect(round(ai())).toContain('Above');
    expect(round(ai({ state: 'failed' }))).toBe('');
  });

  it('offers its ways on as links or buttons', () => {
    const out = html(createElement(AiGuide, { items: [{ icon: 'plus', title: 'Make one', body: 'b', href: '/rees/new' }, { icon: 'text', title: 'Again', body: 'b', onClick: none }] }));
    expect(out).toContain('href="/rees/new"');
    expect(out).toContain('<button type="button" class="ans-guide-item"');
  });
});

it('opens a post’s images from links that also work on their own', () => {
  const out = html(createElement(PostImages, { images: [{ url: '/media/a' }, { url: '/media/b' }] }));
  expect(out.match(/<a href="\/media\/[ab]" target="_blank"/g)).toHaveLength(2);
  expect(out).toContain('alt="帖子图片 2"');
  expect(html(createElement(PostImages, { images: [] }))).toBe('');
});

describe('a Ree card', () => {
  const ree = { id: 'r1', slug: 'hr-basics', name: 'HR Basics', description: 'Leave and pay', avatarBlob: null, color: 'sage' };
  const full = { ...ree, coverBlob: 'ree-covers/a/b.png', ownerId: 'u1', ownerName: 'Tan', role: 'verified', category: 'professional', price: 30, queryFee: 10, sources: 18, answers: 1214, positiveRate: 84, asked7: 37, publicQa: 5, lastAnsweredAt: '2026-12-01T09:00:00Z', excerpt: 'Seven days' };
  const show = (over: Partial<Parameters<typeof ReeCard>[0]> = {}) => html(createElement(ReeCard, { ree: full, returnTo: '/explore?sort=fee', now: NOW, state: 'public', ...over } as Parameters<typeof ReeCard>[0]));

  it('shows everything it is given', () => {
    const out = show({ pinned: true, question: 'How long?' });
    for (const text of ['src="/media/ree-covers/a/b.png"', 'Tan', '认证', '专业知识', '30 credits / 次', '18 个知识来源', '1,214 个回答', '84% 有帮助', '本周 37 个新提问', '5 条公开问答', '3 小时前有新回答', 'Seven days', 'How long?', '置顶', 'href="/zh/r/hr-basics#ask"', '20 基本费 + 10 查询费']) expect(out).toContain(text);
  });

  it('leaves out what it is not given, and draws the default cover', () => {
    const out = show({ ree, favorite: true });
    expect(out).toContain('default-cover');
    expect(out).toContain('aria-pressed="true"');
    for (const text of ['undefined', 'NaN', '知识来源', 'credits', '暂无评价', '上架']) expect(out).not.toContain(text);
  });

  it('says it has no ratings, and when it was listed if that was lately', () => {
    expect(show({ ree: { ...full, positiveRate: null, lastAnsweredAt: null, createdAt: '2026-11-30T12:00:00Z' } })).toMatch(/暂无评价.*上架/);
    expect(show({ ree: { ...full, lastAnsweredAt: null, createdAt: '2026-01-01T00:00:00Z' } })).not.toContain('上架');
  });

  it('offers a share link only for a Ree that has a share page, and no link of its own beside other actions', () => {
    for (const state of SHARE_STATES) expect(show({ state }).includes('分享'), state).toBe(state === 'public');
    const own = show({ state: undefined, actions: createElement('b', null, 'Mine') });
    expect(own).toContain('<b>Mine</b>');
    expect(own).not.toContain('分享');
    expect(own).not.toContain('#ask');
  });

  it('takes either its state or actions that are there (checked by typecheck)', () => {
    type Props = ComponentProps<typeof ReeCard>;
    const base = { ree, returnTo: '/', now: NOW };
    const actions = createElement('b');
    const good: Props[] = [{ ...base, state: 'public' }, { ...base, actions }];
    const bad: Props[] = [
      // @ts-expect-error neither
      { ...base },
      // @ts-expect-error both
      { ...base, state: 'public', actions },
      // @ts-expect-error no actions
      { ...base, actions: undefined },
      // @ts-expect-error no actions
      { ...base, actions: null },
      // @ts-expect-error no actions, as `cond && <Actions />` can be
      { ...base, actions: false },
    ];
    expect([good.length, bad.length]).toEqual([2, 5]);
  });

  it('cannot be saved by its owner; a visitor signs in and comes back to the list', () => {
    expect(show({ viewerId: 'u1', favorite: false })).not.toContain('收藏');
    expect(show({ viewerId: 'u2', favorite: false })).toContain('aria-pressed="false"');
    expect(show()).toContain('href="/login?returnTo=%2Fexplore%3Fsort%3Dfee"');
  });
});

it('drops the parameters of a long address, and anything off the site, from where saving comes back to', () => {
  const at = (returnTo: string) => html(createElement(FavoriteButton, { ree: { id: 'r', name: 'R' }, returnTo }));
  expect(at(`/explore?q=${'x'.repeat(600)}`)).toContain('href="/login?returnTo=%2Fexplore"');
  expect(at('https://example.com/')).not.toContain('example.com');
});

describe('the logo', () => {
  it('leads home with a label that starts with its visible text: the bubble\'s "0" is drawn, not written', () => {
    for (const [locale, label] of [['en', 're0 home'], ['zh', 're0 首页']] as const) {
      const out = html(createElement(SiteBrand), locale);
      expect(out).toContain(`aria-label="${label}"`);
      expect(out).toContain('<span class="site-brand-bubble" aria-hidden="true"></span>re0');
      expect(out.replace(/<[^>]+>/g, '')).toBe('re0');
    }
  });
});

describe("a Ree's tile", () => {
  it('names the Ree in an h2: Explore and 我的 Ree put the tiles straight under the page\'s h1 (Lighthouse heading-order)', () => {
    const out = html(createElement(ReeTile, { label: 'HR Basics', href: '/r/hr-basics', cover: null, avatar: null, name: 'HR Basics' }));
    expect(out).toMatch(/<div class="ui-tile-id"><h2><a [^>]*href="\/zh\/r\/hr-basics"[^>]*>HR Basics<\/a><\/h2>/);
    expect(out).not.toMatch(/<h[13-6]\b/);
  });
});

describe('a button with a name of its own', () => {
  it('has a label that contains what it shows, in both languages (Lighthouse label-content-name-mismatch)', () => {
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      const name = 'HR Basics';
      /* Explore's tiles and search matches, and the saved Rees: 问它 / Ask. */
      expect(fill(t.discover.card.askItTitle, { name }).startsWith(t.explore.ask)).toBe(true);
      expect(fill(t.discover.card.askItTitle, { name }).startsWith(t.posts.saved.ask)).toBe(true);
      /* The other Ree cards: 提问 / Ask. */
      expect(fill(t.discover.card.askTitle, { name })).toContain(t.discover.card.ask);
      /* A post's channel chip shows #name. */
      expect(fill(t.posts.channels.label, { name: 'gardening' })).toContain('#gardening');
    }
  });
});

describe('a link or button named by what it shows', () => {
  const quote = { kind: 'answer', available: true, postId: 'p0', question: 'Old?', author: { kind: 'hidden', mine: false }, createdAt: '2026-11-30T00:00:00Z', answer: { id: 'a0', reeId: 'rx', reeName: 'X', reeSlug: 'x', reeAvatar: null, reeColor: 'default', text: 'Yes' } } as const;

  it('a quote: its words are its name, no label that leaves out what it shows', () => {
    for (const out of [html(createElement(QuoteCard, { quote, now: NOW })), html(createElement(QuoteStrip, { quote }))]) {
      expect(out).toMatch(/<a [^>]*href="\/zh\/p\/p0#a-a0"/);
      expect(out).not.toMatch(/<a [^>]*aria-label=/);
    }
  });

  it('收藏 with words: says them, then the Ree only to a screen reader; the icon alone keeps its label', () => {
    for (const [locale, add, saved] of [['zh', '收藏', '已收藏'], ['en', 'Favorite', 'Favorited']] as const) {
      for (const [favorite, words] of [[false, add], [true, saved]] as const) {
        const out = html(createElement(FavoriteButton, { ree: { id: 'r', name: 'HR Basics' }, favorite, returnTo: '/explore', look: 'button' }), locale);
        expect(out).toMatch(new RegExp(`<button [^>]*aria-pressed="${favorite}"`));
        expect(out).not.toMatch(/<button [^>]*aria-label=/);
        expect(out).toContain(`${words}<span class="ui-sr">${locale === 'zh' ? '：' : ': '}HR Basics</span></button>`);
      }
      const icon = html(createElement(FavoriteButton, { ree: { id: 'r', name: 'HR Basics' }, favorite: true, returnTo: '/explore', look: 'icon' }), locale);
      expect(icon).toMatch(/<button [^>]*aria-label="[^"]*HR Basics"/);
    }
  });
});
