import type { ReeCard } from '@/lib/services/explore';
import type { PostView } from '@/lib/domain/post';
import type { WallItem } from '@/lib/domain/home';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { LinkTabs } from '@/components/ui/kit/choices';
import { AnswerBubble, Button, Citation, Input, QuestionBubble, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { POSTS_PARAM, POSTS_TABS, postsHref } from '@/lib/domain/posts-view';
import type { Messages } from '@/i18n';

/** How many questions and Rees the section under the box lists. */
export const HOME_QAS = 6;
export const HOME_REES = 6;

/** A question short enough for a chip on one line of a phone. */
const SAMPLE_MAX = 28;
const SAMPLES = 3;

/** Real questions to start from, off the wall: people have asked them, and a Ree has answered. Chinese characters are twice as wide. */
export function sampleQuestions(wall: readonly WallItem[]): string[] {
  const width = (text: string) => Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0)! > 0x2e7f ? 2 : 1), 0);
  return wall
    .map((item) => item.question)
    .filter((question) => width(question) <= SAMPLE_MAX * 1.5)
    .slice(0, SAMPLES);
}

/**
 * Under 首页's first screen, a section v45 does not draw: the way to every
 * posts feed, channels and the post search, and some questions, answers and
 * Rees as plain text and links -- for whoever the wall says nothing to (a
 * screen reader, a crawler). The feeds themselves are Explore's 帖子 tab
 * (components/explore/posts-explore.tsx).
 *
 * `posts` stands in for the wall's questions when there are none of those.
 */
export function HomePosts({ t, wall, posts, rees, waiting }: {
  t: Messages;
  wall: WallItem[];
  posts: PostView[];
  rees: Pick<ReeCard, 'id' | 'slug' | 'name' | 'avatarBlob' | 'color'>[];
  /** Posts nobody has answered yet. */
  waiting: number;
}) {
  const p = t.home.posts;
  const qas = wall.slice(0, HOME_QAS);
  return (
    <section className="ui-page-in front-posts" aria-labelledby="front-posts">
      <div className="front-posts-head">
        <div>
          <h2 id="front-posts" className="ui-h2">
            {p.title}
          </h2>
          <p className="ui-small">{p.body}</p>
        </div>
        <form role="search" action="/explore" className="front-search" aria-label={t.posts.explore.searchPosts}>
          <input type="hidden" name={POSTS_PARAM} value="latest" />
          <Input round type="search" name="q" maxLength={200} required aria-label={t.posts.explore.searchPosts} placeholder={t.posts.explore.searchPosts} />
          <Button type="submit" look="white">
            {p.search}
          </Button>
        </form>
      </div>
      <LinkTabs
        toTop
      label={t.posts.tabs.label}
        items={POSTS_TABS.map((tab) => ({ href: postsHref(tab), label: t.posts.tabs[tab], current: false, count: tab === 'unanswered' && waiting > 0 ? waiting : undefined }))}
      />
      <div className="front-qas">
        {qas.length > 0
          ? qas.map((item) => (
              <article key={item.postId} className="ui-card front-qa">
                <QuestionBubble start>
                  <Link href={`/p/${item.postId}`}>{item.question}</Link>
                </QuestionBubble>
                <AnswerBubble ree={item.ree} size={30} sources={<Citation index={item.source.index} title={item.source.title} />}>
                  {item.answer}
                </AnswerBubble>
                <Link href={`/r/${item.ree.slug}`} className="ui-link">
                  {item.ree.name}
                  <Icon name="arrow" className="" />
                </Link>
              </article>
            ))
          : posts.map((post) => (
              <article key={post.id} className="ui-card front-qa">
                <QuestionBubble start>
                  <Link href={`/p/${post.id}`}>{post.question}</Link>
                </QuestionBubble>
                <Link href={`/p/${post.id}`} className="ui-link" aria-label={`${p.open}: ${post.question}`}>
                  {p.open}
                  <Icon name="arrow" className="" />
                </Link>
              </article>
            ))}
      </div>
      {rees.length > 0 && (
        <nav className="front-rees" aria-label={p.rees}>
          <span className="ui-small">{p.rees}</span>
          {rees.map((ree) => (
            <Link key={ree.id} href={`/r/${ree.slug}`} className="ui-chip" title={ree.name}>
              <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={26} />
              <span>{ree.name}</span>
            </Link>
          ))}
        </nav>
      )}
    </section>
  );
}
