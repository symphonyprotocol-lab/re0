/**
 * The dictionaries, split by page (rebuild-proposal.md 8.3). Each page file
 * exports `zh` and an `en` typed to cover every Chinese key.
 */
import * as modelCalls from './pages/model-calls';
import * as traffic from './pages/traffic';
import * as servicePricing from './pages/service-pricing';
import * as knowledgeCosts from './pages/knowledge-costs';
import * as pricingAdmin from './pages/pricing-admin';
import * as admin from './pages/admin';
import * as firecrawl from './pages/firecrawl';
import * as rateLimits from './pages/rate-limits';
import * as sqlConsole from './pages/sql-console';
import * as billing from './pages/billing';
import * as chat from './pages/chat';
import * as common from './pages/common';
import * as dashboard from './pages/dashboard';
import * as knowledge from './pages/knowledge';
import * as legal from './pages/legal';
import * as legalSource from './pages/legal-source';
import * as login from './pages/login';
import * as reeSetup from './pages/ree-setup';
import * as rees from './pages/rees';
import * as settings from './pages/settings';
import * as site from './pages/site';
import * as discover from './pages/discover';
import * as roles from './pages/roles';
import * as statistics from './pages/statistics';
import * as notices from './pages/notices';
import * as console from './pages/console';
import * as consoleUsers from './pages/console-users';
import * as consoleRees from './pages/console-rees';
import * as payouts from './pages/payouts';
import * as consolePayouts from './pages/console-payouts';
import * as share from './pages/share';
import * as apiKeys from './pages/api-keys';
import * as redeemAdmin from './pages/redeem-admin';
import * as consoleConfirm from './pages/console-confirm';
import * as consoleRecovery from './pages/console-recovery';
import * as invites from './pages/invites';
import * as posts from './pages/posts';
import * as ui from './pages/ui';
import * as home from './pages/home';
import * as publicPages from './pages/public-pages';
import * as account from './pages/account';
import * as postPage from './pages/post-page';
import * as bounties from './pages/bounties';
import * as consoleBounties from './pages/console-bounties';
import * as consoleBountyReview from './pages/console-bounty-review';
import * as keepPublic from './pages/keep-public';
import * as reePage from './pages/ree-page';
import * as content from './pages/content';
import * as explore from './pages/explore';
import * as myRees from './pages/my-rees';
import * as myBounties from './pages/my-bounties';
import * as reeCreate from './pages/ree-create';
import * as consoleCreate from './pages/console-create';
import type { Locale } from './locale';

/* Step 5's pages sit in their own spread, so other steps' additions to the first object merge cleanly. */
const step5 = { roles, statistics, notices, console, consoleUsers, consoleRees };
const step6 = { payouts, consolePayouts };
/* Sharing a Ree sits in its own spread too. */
const sharing = { share };
/* The MCP server's API keys sit in their own spread too. */
const mcp = { apiKeys };
/* Redeem codes sit in their own spread too. */
const redeem = { redeemAdmin };
/* The components review's console confirmations sit in their own spread too. */
const confirmations = { consoleConfirm, consoleRecovery };
/* Invitations and starter tasks sit in their own spread too. */
const invitations = { invites };
/* v5's public posts sit in their own spread too. */
const v5 = { posts };
/* Site-wide traffic sits in its own spread too. */
const siteTraffic = { traffic };
/* The new design's texts sit in their own spread too: one page a line, in alphabetical order, so pages added at the same time merge easily. */
const redesign = {
  account,
  bounties,
  consoleBounties,
  consoleBountyReview,
  consoleCreate,
  content,
  explore,
  home,
  keepPublic,
  legalSource,
  myBounties,
  publicPages,
  myRees,
  reeCreate,
  postPage,
  reePage,
  ui,
};
const pages = { servicePricing, modelCalls, knowledgeCosts, pricingAdmin, common, login, dashboard, rees, reeSetup, knowledge, chat, settings, billing, site, legal, admin, firecrawl, rateLimits, sqlConsole, discover, ...step5, ...step6, ...sharing, ...mcp, ...redeem, ...confirmations, ...invitations, ...v5, ...siteTraffic, ...redesign };

type Pages = typeof pages;
export type Messages = { [K in keyof Pages]: Pages[K]['en'] };

export function messages(locale: Locale): Messages {
  return Object.fromEntries(Object.entries(pages).map(([name, page]) => [name, page[locale]])) as Messages;
}

export type { Locale };
