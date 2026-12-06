import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icons';
import './upload-rows.css';

/*
 * Files and sources being added, or added: mock-up v47 `.ups` / `.up`
 * (新建 Ree step 1, the knowledge page's add card). No state, so a server
 * component can render it too.
 */

/** A list of rows under a head line. `tone="rejs"`: the yellow 没有加进来 list. */
export function UploadRows({ title, summary, tone, label, children }: { title: ReactNode; summary?: ReactNode; tone?: 'rejs'; label?: string; children: ReactNode }) {
  return (
    <div className={`ui-ups${tone ? ` is-${tone}` : ''}`}>
      <div className="ui-ups-h">
        <b>{title}</b>
        {summary && <span>{summary}</span>}
      </div>
      <ul aria-label={label}>{children}</ul>
    </div>
  );
}

/** up: uploading (`progress` 0–100); asr / proc: working; ok: ready; fail: failed; rej: never added. */
export type UploadState = 'up' | 'asr' | 'proc' | 'ok' | 'fail' | 'rej';

const STATUS_ICON: Partial<Record<UploadState, IconName>> = { ok: 'check', fail: 'alert', rej: 'ban' };

export function UploadRow({ state, icon, name, size, url, actions, status, progress }: {
  state: UploadState;
  icon: IconName;
  name: ReactNode;
  /** Beside the name, in small grey: "2.4 MB", "1,240 字". */
  size?: ReactNode;
  /** A web source's address, on its own line in mono. */
  url?: ReactNode;
  actions?: ReactNode;
  /** The status line: "已就绪 · 18 页", the reason it failed, … */
  status: ReactNode;
  progress?: number;
}) {
  const mark = STATUS_ICON[state];
  return (
    <li className={`ui-up is-${state}`}>
      <span className="ui-up-fi">
        <Icon name={icon} className="" />
      </span>
      <span className="ui-up-nm">
        {name}
        {size && <small>{size}</small>}
      </span>
      <span className="ui-up-ac">{actions}</span>
      {url && <span className="ui-up-url">{url}</span>}
      <span className="ui-up-ds">
        {state === 'up' ? (
          <span className="ui-up-bar" aria-hidden="true">
            <i style={{ width: `${Math.max(0, Math.min(100, progress ?? 0))}%` }} />
          </span>
        ) : state === 'asr' || state === 'proc' ? (
          <i className="ui-spinner" aria-hidden="true" />
        ) : (
          mark && <Icon name={mark} className="" />
        )}
        <span>{status}</span>
      </span>
    </li>
  );
}
