/**
 * The signed-in frame loads only what its header shows (review 2026-11-18,
 * #159 item 3): the balance, the Ree count, the unread notices and 活动.
 */
import { describe, expect, it, vi } from 'vitest';

const shellBilling = vi.fn(async () => ({ balance: 0, welcome: 0, debt: 0, plan: null }));
const unreadNotices = vi.fn(async () => 0);
const reeCount = vi.fn(async () => 0);
const activitiesIndicator = vi.fn(async () => ({ visible: false, dot: false }));
vi.mock('@/lib/services/billing', () => ({ shellBilling }));
vi.mock('@/lib/services/notices', () => ({ unreadNotices }));
vi.mock('@/lib/services/rees', () => ({ reeCount }));
vi.mock('@/lib/services/task-rewards', () => ({ activitiesIndicator }));
vi.mock('@/components/shell/site-frame', () => ({ SiteFrame: () => null }));

const { WorkspaceFrame } = await import('@/components/shell/workspace-frame');

describe('workspace frame', () => {
  it('reads only the figures its header shows', async () => {
    await WorkspaceFrame({ user: { id: 'u', name: 'U', avatarBlob: null } as never, children: null });
    expect(shellBilling).toHaveBeenCalledTimes(1);
    expect(unreadNotices).toHaveBeenCalledTimes(1);
    expect(reeCount).toHaveBeenCalledTimes(1);
    expect(activitiesIndicator).toHaveBeenCalledTimes(1);
  });
});
