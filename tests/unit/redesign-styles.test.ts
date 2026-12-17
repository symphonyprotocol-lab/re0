/**
 * Old and new pages are open side by side while the site changes over
 * (docs/design/redesign-build.md), and Next keeps a page's stylesheet
 * loaded after leaving it. So a new stylesheet may not use a class name an
 * old one styles -- `.home-hero h1` once restyled the new front page -- and
 * the new look's plain-element rules stay inside a `.ui` root.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../..');

/** The new design's stylesheets. A page that takes the new look adds its own here. */
const NEW = [
  'components/ui/kit/bounty.css',
  'components/ui/kit/kit.css',
  'components/ui/kit/showcase.css',
  'components/ui/kit/discover.css',
  'components/shell/site-frame.css',
  'components/ask/ask-box.css',
  'components/checkout/checkout.css',
  'components/home/home.css',
  'components/home/wall.css',
  'components/login/login.css',
  'components/site/about.css',
  'components/site/bare-top.css',
  'components/site/public-page.css',
  'components/site/legal-document.css',
  'components/site/not-found-card.css',
  'components/site/pricing.css',
  'components/share/share.css',
  'components/bounties/bounties.css',
  'components/account/account.css',
  'components/billing/billing.css',
  'components/settings/settings-tabs.css',
  'components/explore/explore.css',
  'components/content/answer.css',
  'components/content/bits.css',
  'components/content/favorite-button.css',
  'components/content/post.css',
  'components/content/post-images.css',
  'components/content/ree-card.css',
  'components/content/share-button.css',
  'components/content/source-panel.css',
  'components/ui/kit/records.css',
  'components/admin/console.css',
  'components/admin/cn-rees.css',
  'components/admin/cn-money.css',
  'components/admin/cn-settings.css',
  'components/admin/cn-users.css',
  'components/admin/cn-govern.css',
  'components/admin/cn-platform.css',
  'components/admin/cn-bounties.css',
  'components/admin/cn-sql.css',
  'components/content/thread-card.css',
  'components/content/top-bar.css',
  'components/post-page/post-page.css',
  'components/knowledge/ree-knowledge.css',
  'components/knowledge/add-knowledge-panel.css',
  'components/my-rees/my-rees.css',
  'components/ree-create/ree-create.css',
  'components/ree-create/publish-dialog.css',
  'components/ui/kit/upload-rows.css',
  'components/ree-form/ree-form.css',
  'components/statistics/owner/owner-stats.css',
  'components/my-rees/ree-header.css',
  'components/ui/kit/period-picker.css',
  'components/rees/ree-try.css',
  'components/ui/kit/stat-tiles.css',
  'components/ui/kit/data-table.css',
  'components/ui/kit/list-pager.css',
  'components/ui/kit/audio-player.css',
  'components/ree-page/ree-page.css',
  'components/ui/kit/chip-choice.css',
  'components/ui/kit/filter-bar.css',
  'components/ui/kit/editor.css',
  'components/ui/kit/review-queue.css',
  'components/ui/kit/source-list.css',
  'components/workspace/workspace-lists.css',
];

/** Old names the frame talks about on purpose: the old page's column inside it. */
const SHARED = new Set(['app-main', 'xshell', 'site-frame', 'ui']);

function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return stylesheets(path);
    return name.endsWith('.css') ? [relative(root, path)] : [];
  });
}

const read = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/* A state (`is-open`) only ever qualifies another class. */
const classes = (path: string) => new Set([...read(path).matchAll(/\.([a-zA-Z][\w-]*)/g)].map((match) => match[1]!).filter((name) => !name.startsWith('is-')));

describe('the new design’s stylesheets', () => {
  const all = [...stylesheets(join(root, 'app')), ...stylesheets(join(root, 'components'))];

  it('are all still there', () => {
    for (const path of NEW) expect(all, path).toContain(path);
  });

  it('share no class name with an old one', () => {
    const old = new Map<string, string>();
    for (const path of all.filter((entry) => !NEW.includes(entry))) for (const name of classes(path)) old.set(name, path);
    const shared = NEW.flatMap((path) => [...classes(path)].filter((name) => !SHARED.has(name) && old.has(name)).map((name) => `${path}: .${name} is also in ${old.get(name)}`));
    expect(shared).toEqual([]);
  });

  it('take their colours from the tokens, and the old pages do not use those', () => {
    for (const path of all.filter((entry) => !NEW.includes(entry) && entry !== 'app/globals.css' && entry !== 'components/shell/workspace-motion.css')) expect(read(path), path).not.toContain('--color-re-');
    for (const path of NEW) expect(read(path), path).not.toMatch(/var\(--color-(?!re-)/);
  });

  it('are left alone by the old pages’ own rules for every control', () => {
    const motion = read('components/shell/workspace-motion.css');
    for (const line of motion.split('\n').filter((entry) => /^\s*body:has\(\.app-main, \.console-app\) (:is\(|dialog)/.test(entry))) expect(line).toContain(':not(:where(.ui, .ui *))');
  });

  /*
   * records.tsx once had its own table on the same class names, with its
   * columns in `--gc`: a page that loaded both stylesheets (the account
   * ledger, once the payout dialogs imported records.tsx) lost its columns
   * to whichever came last. Now one stylesheet draws every kit table.
   */
  it('draw every kit table from one stylesheet and one column variable', () => {
    const bare = all.filter((path) => /(^|[}\n])\s*\.ui-table(-row)?\s*\{/.test(read(path)));
    expect(bare).toEqual(['components/ui/kit/data-table.css']);
    expect(read('components/ui/kit/data-table.css')).toContain('grid-template-columns: var(--ui-table-cols)');
    expect(readFileSync(join(root, 'components/ui/kit/data-table.tsx'), 'utf8')).toContain("'--ui-table-cols': columns");
    expect(readFileSync(join(root, 'components/ui/kit/records.tsx'), 'utf8')).toMatch(/import \{ DataTable as Table \} from '\.\/data-table'/);
    const code = (dir: string): string[] =>
      readdirSync(join(root, dir)).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(join(root, path)).isDirectory()) return code(path);
        return /\.(tsx?|css)$/.test(name) ? [path] : [];
      });
    const gc = ['app', 'components', 'lib'].flatMap(code).filter((path) => /--gc\b/.test(readFileSync(join(root, path), 'utf8')));
    expect(gc).toEqual([]);
  });
});
