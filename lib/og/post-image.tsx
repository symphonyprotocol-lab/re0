import { ImageResponse } from 'next/og';
import { OG_FONT_FAMILY, ogFonts, textOf } from '@/lib/og/font';
import { avatarData, Blobs, Chip, EDGE, nameColor, OG_SIZE, PAPER, ReeTile } from '@/lib/og/parts';
import { cardHeaders, notModified, SHORT_CACHE } from '@/lib/og/cache';
import { siteOpenGraphImage } from '@/lib/og/site-image';
import { postCoverVersion } from '@/lib/og/post-meta';
import { coverExcerpt, fitLines, fitText } from '@/lib/og/text';
import { OgWordmark } from '@/lib/og/wordmark';
import { postCover, type CoverRee, type PostCover } from '@/lib/services/posts';

/*
 * A post's link preview (封面图设计稿 02, in the redesign's look): the question, the
 * answer that leads its page with the Ree that gave it, and how many Rees
 * answered; a post nobody answered yet asks for answers instead. Never the
 * asker: a cover is the same for an anonymous post. Its words follow the
 * post's language, not the reader's -- `/zh/p/…` and `/en/p/…` share it.
 */

const WORDS = {
  zh: { asked: '提问', best: '最有帮助', answers: (n: number) => `${n} 个 Ree 回答了这个问题`, more: '在 re0 查看全部回答', open: '在 re0 查看', pendingTitle: '还没有 Ree 回答', pendingBody: '让你的知识库来回答它：re0.io' },
  en: { asked: 'Question', best: 'Most helpful', answers: (n: number) => (n === 1 ? '1 Ree answered' : `${n} Rees answered`), more: 'See every answer on re0', open: 'Open on re0', pendingTitle: 'No Ree has answered yet', pendingBody: 'Let your knowledge answer it: re0.io' },
} as const;

/** How many avatars stack before "+N". */
const STACK = 4;
const TITLE = { answered: { size: 54, lines: 2 }, pending: { size: 64, lines: 3 } } as const;
const EXCERPT = { size: 25, lines: 2 };
/** The text column: 1200 less 64 a side; the answer card's text sits 28 further in. */
const WIDTH = 1072;

type Shown = Extract<PostCover, { state: 'shown' }>;
type Avatar = CoverRee & { image?: string | null };
export type CoverData = Pick<Shown, 'lang' | 'question' | 'answers'> & { rees: Avatar[]; first: (Avatar & { text: string; helpful: number }) | null };

export function PostCard({ cover, font }: { cover: CoverData; font: boolean }) {
  const words = WORDS[cover.lang];
  const first = cover.answers > 0 ? cover.first : null;
  const title = first ? TITLE.answered : TITLE.pending;
  const stacked = cover.rees.slice(0, STACK);
  const extra = cover.answers - stacked.length;
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '52px 64px 50px', position: 'relative', background: PAPER.ground, color: PAPER.ink, fontWeight: 600, ...(font ? { fontFamily: OG_FONT_FAMILY } : {}) }}>
      <Blobs />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <OgWordmark size={30} color={PAPER.ink} />
        <Chip>{words.asked}</Chip>
      </div>
      <div style={{ display: 'block', lineClamp: title.lines, fontSize: title.size, fontWeight: 900, lineHeight: 1.24, letterSpacing: cover.lang === 'zh' ? 0.5 : -0.5 }}>{fitLines(cover.question, WIDTH / title.size, title.lines, true)}</div>
      {first ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '22px 28px', borderRadius: 24, background: PAPER.card, border: EDGE }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <ReeTile id={first.reeId} name={first.name} color={first.color} image={first.image} size={42} />
            <div style={{ display: 'flex', fontSize: 25, fontWeight: 900, color: nameColor(first.reeId, first.color) }}>{fitText(first.name, 28, true)}</div>
            {cover.answers > 1 && first.helpful > 0 && (
              <Chip size={17} color={PAPER.coralText} background={PAPER.coralSoft}>
                {words.best}
              </Chip>
            )}
          </div>
          <div style={{ display: 'block', lineClamp: EXCERPT.lines, fontSize: EXCERPT.size, lineHeight: 1.5, color: PAPER.muted }}>{fitLines(first.text, (WIDTH - 56) / EXCERPT.size, EXCERPT.lines)}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 22, padding: '22px 28px', borderRadius: 24, border: `2px dashed ${PAPER.dashed}`, background: 'rgba(255,255,255,0.6)' }}>
          <div style={{ display: 'flex' }}>
            {[0, 1, 2].map((index) => (
              <div key={index} style={{ width: 44, height: 44, marginLeft: index ? -12 : 0, borderRadius: 999, border: `2px dashed ${PAPER.dashed}`, background: PAPER.card }} />
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', fontSize: 26, fontWeight: 900 }}>{words.pendingTitle}</div>
            <div style={{ display: 'flex', fontSize: 21, color: PAPER.muted }}>{words.pendingBody}</div>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          {first && (
            <div style={{ display: 'flex' }}>
              {stacked.map((entry, index) => (
                <div key={index} style={{ display: 'flex', marginLeft: index ? -10 : 0 }}>
                  <ReeTile id={entry.reeId} name={entry.name} color={entry.color} image={entry.image} size={36} ring={PAPER.card} />
                </div>
              ))}
              {extra > 0 && <div style={{ display: 'flex', marginLeft: -10, width: 36, height: 36, borderRadius: 999, background: PAPER.coralSoft, color: PAPER.coralText, border: `3px solid ${PAPER.card}`, fontSize: 15, fontWeight: 900, alignItems: 'center', justifyContent: 'center' }}>{`+${extra}`}</div>}
            </div>
          )}
          {first && <div style={{ display: 'flex', fontSize: 23, fontWeight: 800, color: PAPER.ink }}>{words.answers(cover.answers)}</div>}
        </div>
        <div style={{ display: 'flex', fontSize: 21, fontWeight: 800, color: PAPER.coralText }}>{`${first ? words.more : words.open} →`}</div>
      </div>
    </div>
  );
}

/** The cover's data from a shown post: its first answer's excerpt cleaned, the stacked Rees' images fetched. */
export async function coverData(cover: Shown): Promise<CoverData> {
  const stacked = cover.rees.slice(0, STACK);
  const images = await Promise.all(stacked.map((entry) => avatarData(entry.avatar)));
  const rees = stacked.map((entry, index) => ({ ...entry, image: images[index] }));
  const first = cover.first ? { ...cover.first, image: images[0], text: coverExcerpt(cover.first.text, cover.lang) } : null;
  return { lang: cover.lang, question: cover.question, answers: cover.answers, rees, first };
}

/**
 * `/og/p/[id]`: the cover. A private post's is 404 -- the URL must not
 * tell that it exists. Hidden, deleted or unapproved: the site's image in
 * the post's language, briefly cached, so a card already shared shows that
 * instead of a broken image when it is fetched again. Without the font:
 * the site's English image, briefly cached, rather than boxes. A request
 * for an old or missing version gets the current picture, briefly cached;
 * the current one is kept (lib/og/cache.ts `CARD_CACHE`), and a request
 * that already holds it (`ifNoneMatch`) is answered 304 without drawing.
 * A post or its first answer taken down keeps its version (review S6),
 * which is why that cache is bounded and never `immutable`.
 */
export async function postOpenGraphImage(id: string, version: string | null, ifNoneMatch: string | null = null): Promise<Response> {
  const cover = await postCover(id);
  if (!cover || cover.state === 'private') return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (cover.state === 'gone') return siteOpenGraphImage(cover.lang, { 'Cache-Control': SHORT_CACHE });
  const current = postCoverVersion(cover);
  const unchanged = notModified(ifNoneMatch, current, version);
  if (unchanged) return unchanged;
  const data = await coverData(cover);
  /* The subset holds the glyphs drawn: `fitLines` has already cut what the clamp would hide. */
  const fonts = await ogFonts(textOf(<PostCard cover={data} font />));
  if (!fonts) return siteOpenGraphImage('en', { 'Cache-Control': SHORT_CACHE });
  return new ImageResponse(<PostCard cover={data} font />, { ...OG_SIZE, fonts, headers: cardHeaders(current, version) });
}

