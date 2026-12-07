'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { formatNumber } from '@/i18n/format';
import './showcase.css';

/*
 * The mock-up's presentation parts (v47), first drawn for 首页 and shared so
 * a second page uses these instead of its own copy: stat pills, tags, a
 * section's small title and a card that offers one thing. Each part's
 * styles are in showcase.css; docs/design/redesign-build.md lists them.
 */

const COUNT_UP_MS = 700;

/** A number that runs up from 0 once. The server and screen readers have the real one from the start. */
export function CountUp({ value }: { value: number }) {
  const { locale } = useI18n();
  const shown = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = shown.current;
    if (!element || value === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const at = Math.min(1, Math.max(0, now - start) / COUNT_UP_MS);
      element.textContent = formatNumber(Math.round(value * (1 - (1 - at) ** 3)), locale);
      if (at < 1) frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
      element.textContent = formatNumber(value, locale);
    };
  }, [value, locale]);
  const text = formatNumber(value, locale);
  return (
    <>
      <span ref={shown} className="ui-num" aria-hidden="true">
        {text}
      </span>
      <span className="ui-sr">{text}</span>
    </>
  );
}

export type StatTone = 'c1' | 'c2' | 'coral';

export interface StatPill {
  key: string;
  value: number;
  label: ReactNode;
  /** The label on phones (760px and under); `label` when left out. */
  short?: ReactNode;
  title?: string;
  /** The dot's colour; `coral` also colours the number. */
  tone?: StatTone;
}

/** The mock-up's speech-bubble stat cards (首页's counts): three in a row, smaller on phones. */
export function StatPills({ label, items }: { label: string; items: readonly StatPill[] }) {
  return (
    <ul className="ui-statpills" aria-label={label}>
      {items.map((item) => (
        <li key={item.key} className={`ui-statpill is-${item.tone ?? 'c1'}`} title={item.title}>
          <CountUp value={item.value} />
          <span className="ui-statpill-label">
            {/* Both are never read out: only one is displayed. */}
            <span className="ui-statpill-long">{item.label}</span>
            <span className="ui-statpill-short">{item.short ?? item.label}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export type TagTone = 'mute' | 'ok' | 'coral';

/** A small rounded label: 官方, 你的, 4 个进行中, 你定价. */
export function Tag({ tone = 'mute', children }: { tone?: TagTone; children: ReactNode }) {
  return <span className={`ui-tag is-${tone}`}>{children}</span>;
}

/** A section's small centred title with an icon (首页's 「在 re0 上赚钱的两种方式」). */
export function SectionTitle({ id, icon, children }: { id?: string; icon?: IconName; children: ReactNode }) {
  return (
    <h2 id={id} className="ui-section-title">
      {icon && <Icon name={icon} className="" />}
      {children}
    </h2>
  );
}

/**
 * A card that offers one thing (首页's two ways to earn): an icon, a title
 * with a tag, a line or two, an optional note and one link. Only the link's
 * words are the link; the whole card presses through it.
 */
export function FeatureCard({ icon, tone = 'coral', title, tag, note, noteIcon = 'wallet', link, children }: {
  icon: IconName;
  /** The icon's and the tag's colour. */
  tone?: 'coral' | 'ok';
  title: ReactNode;
  tag?: ReactNode;
  note?: ReactNode;
  noteIcon?: IconName;
  link: { href: string; label: ReactNode };
  children: ReactNode;
}) {
  return (
    <div className="ui-feature">
      <span className={`ui-feature-icon is-${tone}`}>
        <Icon name={icon} className="" />
      </span>
      <span className="ui-feature-body">
        <span className="ui-feature-head">
          <b>{title}</b>
          {tag && <Tag tone={tone === 'coral' ? 'coral' : 'ok'}>{tag}</Tag>}
        </span>
        <small>{children}</small>
        {note && (
          <span className="ui-feature-note">
            <Icon name={noteIcon} className="" />
            <span>{note}</span>
          </span>
        )}
        <Link href={link.href} className="ui-feature-go">
          {link.label}
          <Icon name="arrow" className="" />
        </Link>
      </span>
    </div>
  );
}
