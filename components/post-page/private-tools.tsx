'use client';

import { useEffect, useState } from 'react';
import { POST_TITLE_MAX } from '@/lib/domain/post';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, Checkbox, Input } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';

/** 重命名, in place. Left empty, the question itself shows again. */
export function RenameForm({ initial, busy, onSave, onClose }: { initial: string; busy: boolean; onSave: (title: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const p = t.posts.page;
  const [title, setTitle] = useState(initial.slice(0, POST_TITLE_MAX));
  return (
    <form
      className="postpg-rename"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(title.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onClose();
      }}
    >
      <Input aria-label={p.renameLabel} placeholder={p.renameHint} value={title} maxLength={POST_TITLE_MAX} autoFocus onChange={(event) => setTitle(event.target.value)} />
      <Button type="submit" look="primary" small busy={busy}>
        {p.renameSave}
      </Button>
      <Button look="white" small disabled={busy} onClick={onClose}>
        {t.common.actions.cancel}
      </Button>
    </form>
  );
}

/** 转为公开: what it makes public, and whether under a name. It can be done once. */
export function PublishDialog({ open, busy, onClose, onPublish }: { open: boolean; busy: boolean; onClose: () => void; onPublish: (anonymous: boolean) => void }) {
  const { t } = useI18n();
  const p = t.posts.page;
  const [anonymous, setAnonymous] = useState(false);
  useEffect(() => {
    if (!open) setAnonymous(false);
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={p.makePublicTitle}
      icon="globe"
      small
      footer={
        <>
          <Button look="white" autoFocus onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look="primary" icon="globe" busy={busy} onClick={() => onPublish(anonymous)}>
            {p.makePublicGo}
          </Button>
        </>
      }
    >
      <p>{p.makePublicBody}</p>
      <Checkbox checked={anonymous} disabled={busy} onChange={(event) => setAnonymous(event.target.checked)}>
        {p.makePublicAnonymous}
      </Checkbox>
    </Dialog>
  );
}
