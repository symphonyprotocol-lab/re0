'use client';

import { useState, type ReactNode } from 'react';
import type { WallItem } from '@/lib/domain/home';
import { BubbleWall } from '@/components/home/wall';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';

/** 首页's bubble wall behind the sign-in card, and under the card the button that stops it and the legal links. */
export function SignInWall({ items, children }: { items: WallItem[]; children: ReactNode }) {
  const { t, locale } = useI18n();
  const [paused, setPaused] = useState(false);
  return (
    <>
      <BubbleWall items={items} locale={locale} paused={paused} />
      {children}
      <footer className="signin-foot">
        {/* Nothing moves under reduced motion, so there is nothing to pause (login.css). */}
        <button type="button" className="signin-pause" onClick={() => setPaused((value) => !value)}>
          <Icon name={paused ? 'play' : 'pause'} className="" />
          {paused ? t.home.resume : t.home.pause}
        </button>
        <Link href="/legal/privacy">{t.ui.footer.privacy}</Link>
        <Link href="/legal/terms">{t.ui.footer.terms}</Link>
      </footer>
    </>
  );
}
