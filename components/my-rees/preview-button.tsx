'use client';

import { createContext, useContext } from 'react';
import { Button } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';

/** What 预览 in 设置 does, from the form that holds the edits. The button is in the header, above the form. */
export const ReeSettingsPreview = createContext<(() => void) | undefined>(undefined);

/** 预览 in 设置: shows what is typed, saved or not. */
export function SettingsPreviewButton() {
  const open = useContext(ReeSettingsPreview);
  const { t } = useI18n();
  return (
    <Button small look="white" icon="external" disabled={!open} onClick={open}>
      {t.reeSetup.settings.preview}
    </Button>
  );
}
