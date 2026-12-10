'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { DISPLAY_NAME_MAX } from '@/lib/constants';
import { PROFILE_LIMITS, profileChanges, type ProfileDetails } from '@/lib/domain/account';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatRelative } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { changeLanguage } from '@/components/account/language-change';
import { Section } from '@/components/account/parts';
import { useOneAtATime } from '@/components/content/one-at-a-time';
import { Segmented } from '@/components/ui/kit/choices';
import { Button, Field, IconButton, Input, Note, Textarea } from '@/components/ui/kit/parts';
import { Icon } from '@/components/ui/icons';
import { useToast } from '@/components/ui/toast';
import { ProfileAvatar } from '@/components/settings/profile-avatar';
import { ProviderMark } from '@/components/settings/provider-mark';

interface Account extends ProfileDetails {
  name: string;
  avatarBlob: string | null;
  email: string;
  provider: 'google' | 'github';
  providerHandle: string | null;
  lastLoginAt: string | null;
}

/** Editable profile, read-only sign-in details, interface language, and how to delete the account (v47 个人资料). */
export function AccountForm({ account, now }: { account: Account; now: number }) {
  const { t, locale } = useI18n();
  const s = t.settings;
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState(account.name);
  const [title, setTitle] = useState(account.title);
  const [description, setDescription] = useState(account.description);
  const [website, setWebsite] = useState(account.website);
  const [contacts, setContacts] = useState(() => account.socialContacts.map((contact, id) => ({ ...contact, id })));
  const [nextContactId, setNextContactId] = useState(account.socialContacts.length);
  const [avatar, setAvatar] = useState(account.avatarBlob);
  const [cropping, setCropping] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const github = account.provider === 'github';
  const providerName = github ? 'GitHub' : 'Google';
  /** GitHub's login as `@handle`; Google's handle is the email, so its account shows as the display name. */
  const handle = github && account.providerHandle ? `@${account.providerHandle}` : null;

  const save = async () => {
    if (saving) return;
    const trimmed = name.trim();
    if (cropping) return setError(s.crop.pending);
    if (!trimmed || Array.from(trimmed).length > DISPLAY_NAME_MAX) return setError(s.errors.name);
    const details = profileChanges({ title, description, website, socialContacts: contacts });
    if ('error' in details) return setError(s.errors[details.error]);
    setSaving(true);
    setError('');
    try {
      const result = await api<{ error?: string }>('/api/account', { method: 'PATCH', json: { name: trimmed, avatarBlob: avatar, ...details.changes } });
      if (!result.ok) {
        const code = result.data.error;
        return setError(code && code in s.errors ? s.errors[code as keyof typeof s.errors] : t.common.errors.generic);
      }
      toast(s.saved);
      router.refresh();
    } catch {
      setError(t.common.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const { run: runLanguage } = useOneAtATime();
  const [refreshing, startRefresh] = useTransition();
  const refreshed = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (refreshing) return;
    refreshed.current?.();
    refreshed.current = null;
  }, [refreshing]);
  const switchLanguage = (lang: Locale) =>
    runLanguage(() =>
      changeLanguage({
        save: async () => (await api('/api/account', { method: 'PATCH', json: { lang } })).ok,
        refresh: () =>
          new Promise((resolve) => {
            refreshed.current = resolve;
            startRefresh(() => router.refresh());
          }),
        failed: () => toast(t.common.errors.generic),
      }),
    );

  const count = (value: string) => Array.from(value).length;
  return (
    <>
      <Section title={s.profile}>
        <form
          id="profile-form"
          className="acct-profile-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset className="acct-profile" disabled={saving}>
            <ProfileAvatar name={name.trim() || account.name} value={avatar} onChange={setAvatar} onCropping={setCropping} />
            <div className="acct-fields">
              <div className="acct-two">
                <Field id="profile-name" label={s.name} note={`${count(name)} / ${DISPLAY_NAME_MAX}`}>
                  <Input id="profile-name" name="name" maxLength={DISPLAY_NAME_MAX} required value={name} onChange={(event) => setName(event.target.value)} />
                </Field>
                <Field id="profile-title" label={s.details.title} note={s.details.optional}>
                  <Input id="profile-title" name="title" maxLength={PROFILE_LIMITS.title} value={title} placeholder={s.details.titlePlaceholder} onChange={(event) => setTitle(event.target.value)} />
                </Field>
              </div>
              <Field id="profile-description" label={s.details.description} note={`${count(description)} / ${PROFILE_LIMITS.description}`}>
                <Textarea id="profile-description" name="description" rows={2} maxLength={PROFILE_LIMITS.description} value={description} placeholder={s.details.descriptionPlaceholder} onChange={(event) => setDescription(event.target.value)} />
              </Field>
              <Field id="profile-website" label={s.details.website}>
                <Input id="profile-website" name="website" type="url" className="is-mono" autoCapitalize="none" maxLength={PROFILE_LIMITS.website} value={website} placeholder="https://example.com" onChange={(event) => setWebsite(event.target.value)} />
              </Field>
              <div className="ui-field" role="group" aria-labelledby="profile-socials-heading">
                <span id="profile-socials-heading" className="ui-field-label">
                  {s.details.socials}
                  <small>{fill(s.details.socialsMax, { n: PROFILE_LIMITS.socialContacts })}</small>
                </span>
                {contacts.map((contact, index) => (
                  <div key={contact.id} className="acct-contact">
                    <Input aria-label={s.details.platform} maxLength={PROFILE_LIMITS.platform} value={contact.platform} placeholder={s.details.platformPlaceholder} onChange={(event) => setContacts(contacts.map((item) => item.id === contact.id ? { ...item, platform: event.target.value } : item))} />
                    <Input aria-label={s.details.contact} className="is-mono" maxLength={PROFILE_LIMITS.contact} value={contact.value} placeholder={s.details.contactPlaceholder} onChange={(event) => setContacts(contacts.map((item) => item.id === contact.id ? { ...item, value: event.target.value } : item))} />
                    <IconButton icon="trash" flat label={fill(s.details.removeContact, { index: index + 1 })} onClick={() => setContacts(contacts.filter((item) => item.id !== contact.id))} />
                  </div>
                ))}
                {contacts.length >= PROFILE_LIMITS.socialContacts ? (
                  <p className="ui-small">{s.details.socialsLimit}</p>
                ) : (
                  <button
                    type="button"
                    className="ui-link acct-add"
                    onClick={() => {
                      setContacts([...contacts, { id: nextContactId, platform: '', value: '' }]);
                      setNextContactId(nextContactId + 1);
                    }}
                  >
                    <Icon name="plus" className="" />
                    {s.details.addContact}
                  </button>
                )}
              </div>
            </div>
          </fieldset>
          {error && <Note tone="err" role="alert">{error}</Note>}
          <div className="acct-acts">
            <Button type="submit" look="primary" small busy={saving} disabled={saving} icon="check">
              {s.save}
            </Button>
          </div>
        </form>
      </Section>
      <Section headingId="profile-login-heading" title={s.login.title}>
        <dl className="acct-kv">
          <div>
            <dt>{s.login.provider}</dt>
            <dd>
              <ProviderMark provider={account.provider} />
              {providerName}
              {handle && <span className="acct-kv-aside">{handle}</span>}
            </dd>
          </div>
          <div>
            <dt>{s.login.email}</dt>
            <dd>{account.email}</dd>
          </div>
          {account.lastLoginAt && (
            <div>
              <dt>{s.login.lastLogin}</dt>
              <dd>
                <time dateTime={new Date(account.lastLoginAt).toISOString()} title={formatDateTime(account.lastLoginAt, locale)}>
                  {formatRelative(account.lastLoginAt, now, locale, t.discover.public.qa.justNow)}
                </time>
              </dd>
            </div>
          )}
        </dl>
        <p className="acct-fine">{s.login.note}</p>
      </Section>
      <Section title={s.languageTitle}>
        <Segmented
          label={s.languageTitle}
          items={[
            { key: 'zh', label: '中文' },
            { key: 'en', label: 'English' },
          ]}
          value={locale}
          onChange={(next) => next !== locale && void switchLanguage(next)}
        />
      </Section>
      <Section title={s.deleteTitle}>
        <p className="acct-fine">{s.deleteBody}</p>
      </Section>
    </>
  );
}
