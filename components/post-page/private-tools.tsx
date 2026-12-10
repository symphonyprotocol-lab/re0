'use client';

import { useEffect, useId, useState } from 'react';
import { POST_TITLE_MAX } from '@/lib/domain/post';
import { Dialog } from '@/components/ui/kit/dialog';
import { actionClass } from '@/components/content/bits';
import { Button, Checkbox, Field, Input, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';

/** 重命名, in place under the question. Left empty, the question itself shows again. */
export function RenameForm({ initial, busy, onSave, onClose }: { initial: string; busy: boolean; onSave: (title: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const p = t.posts.page;
  const id = useId();
  const [title, setTitle] = useState(initial);
  const long = title.trim().length > POST_TITLE_MAX;
  return (
    <form
      className="postpg-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (!long) onSave(title.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onClose();
      }}
    >
      <Field id={id} label={p.renameLabel} note={p.renameHint}>
        <Input id={id} value={title} aria-invalid={long || undefined} autoFocus onChange={(event) => setTitle(event.target.value)} />
      </Field>
      {long && (
        <Note tone="err" icon="alert" role="alert">
          {fill(p.renameTooLong, { n: POST_TITLE_MAX })}
        </Note>
      )}
      <div className="postpg-rename-acts">
        <button type="button" className={actionClass()} disabled={busy} onClick={onClose}>
          {t.postPage.cancel}
        </button>
        <Button type="submit" look="primary" small busy={busy}>
          {p.renameSave}
        </Button>
      </div>
    </form>
  );
}

/** 举报帖子: asked once, in a small dialog. */
export function ReportDialog({ open, busy, onClose, onReport }: { open: boolean; busy: boolean; onClose: () => void; onReport: () => void }) {
  const { t } = useI18n();
  const p = t.posts.page;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={p.reportPostConfirm}
      icon="alert"
      small
      footer={
        <>
          <Button look="secondary" data-autofocus="" onClick={onClose}>
            {t.postPage.cancel}
          </Button>
          <Button look="danger" busy={busy} onClick={onReport}>
            {p.report}
          </Button>
        </>
      }
    />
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
          <Button look="secondary" data-autofocus="" onClick={onClose}>
            {t.postPage.cancel}
          </Button>
          <Button look="primary" busy={busy} onClick={() => onPublish(anonymous)}>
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
