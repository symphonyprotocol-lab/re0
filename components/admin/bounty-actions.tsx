'use client';

import { useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { TextAction, textActionClass } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { CI } from '@/components/admin/console-icon';
import { ConfirmModal } from '@/components/admin/console-modal';
import type { BountyStatus } from '@/lib/domain/bounty';

/** Sends one of the console's bounty actions; the error code, or null when it went through. */
export async function sendBountyAction(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', payload: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: string; data: Record<string, unknown> }> {
  try {
    const response = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const data = ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    if (!response.ok) return { ok: false, code: typeof data.error === 'string' ? data.error : 'generic', data };
    return { ok: true, data };
  } catch {
    return { ok: false, code: 'network', data: {} };
  }
}

/** The text for an error code from the bounty actions. */
export function useBountyError() {
  const { t } = useI18n();
  const errors = t.consoleBounties.editor.errors as Record<string, string>;
  return (code: string) => errors[code] ?? (code === 'network' ? t.common.errors.network : t.common.errors.generic);
}

/**
 * A row's actions on the bounty list (the mockup's admin-list): 编辑, then
 * 暂停 or 继续, 发布 for a draft (in the editor, where its checks show),
 * 结束 after a confirmation, and the home-page feature.
 */
export function BountyRowActions({ id, status, revision, featured, title }: { id: string; status: BountyStatus; revision: number; featured: boolean; title: string }) {
  const { t } = useI18n();
  const b = t.consoleBounties;
  const router = useRouter();
  const toast = useToast();
  const errorText = useBountyError();
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const href = `/admin/bounties/${id}`;

  async function run(path: string, payload: unknown, done: string) {
    setBusy(true);
    const result = await sendBountyAction(path, 'POST', payload);
    setBusy(false);
    setEnding(false);
    toast(result.ok ? done : errorText(result.code));
    router.refresh();
  }

  return (
    <>
      <Link className={textActionClass()} href={href}>
        <CI name="pen" />
        {b.actions.edit}
      </Link>
      {status === 'live' && (
        <TextAction disabled={busy} onClick={() => run(`/api/admin/bounties/${id}/status`, { move: 'pause', revision }, b.paused)}>
          <CI name="pause" />
          {b.actions.pause}
        </TextAction>
      )}
      {status === 'paused' && (
        <TextAction disabled={busy} onClick={() => run(`/api/admin/bounties/${id}/status`, { move: 'resume', revision }, b.resumed)}>
          <CI name="play" />
          {b.actions.resume}
        </TextAction>
      )}
      {status === 'draft' && (
        <Link className={textActionClass()} href={href}>
          <CI name="globe" />
          {b.actions.publish}
        </Link>
      )}
      {(status === 'live' || status === 'full') && (
        <TextAction
          className={featured ? 'cn-bt-pinned' : undefined}
          disabled={busy}
          aria-label={featured ? b.actions.unfeature : b.actions.feature}
          aria-pressed={featured}
          title={featured ? b.actions.unfeature : b.actions.feature}
          onClick={() => run(`/api/admin/bounties/${id}/feature`, { featured: !featured }, featured ? b.featuredOff : b.featuredOn)}
        >
          <CI name="pin" />
        </TextAction>
      )}
      {(status === 'live' || status === 'paused') && (
        <TextAction danger disabled={busy} onClick={() => setEnding(true)}>
          <CI name="stop" />
          {b.actions.end}
        </TextAction>
      )}
      <ConfirmModal
        open={ending}
        danger
        icon="stop"
        busy={busy}
        title={fill(b.endConfirm.title, { title })}
        body={b.endConfirm.body}
        confirmLabel={b.endConfirm.confirm}
        onClose={() => setEnding(false)}
        onConfirm={() => run(`/api/admin/bounties/${id}/status`, { move: 'end', revision }, b.ended)}
      />
    </>
  );
}
