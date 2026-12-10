'use client';

import { Icon } from '@/components/ui/icons';
import { IconButton } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { profileWebUrl, type ProfileDetails } from '@/lib/domain/account';

/** A link someone else wrote, shown as its host and path: it opens in a new tab and passes nothing on. */
function OutLink({ href, label }: { href: string; label: string }) {
  let shown = href;
  try {
    const url = new URL(href);
    shown = `${url.host}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    /* Shown as written. */
  }
  return (
    <>
      <span>{shown}</span>
      <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="ui-icon-btn is-flat" aria-label={`${label}: ${shown}`} title={label}>
        <Icon name="link" className="" />
      </a>
    </>
  );
}

/**
 * The mock-up's `.cinfo`: a creator's website and contacts, each in a small
 * tile -- a web address opens in a new tab, anything else is copied. Only
 * the public profile: an account's email and sign-in never come here.
 * Nothing at all when there is nothing to show.
 */
export function CreatorContacts({ profile }: { profile: Pick<ProfileDetails, 'website' | 'socialContacts'> }) {
  const { t } = useI18n();
  const p = t.discover.public.creator;
  const toast = useToast();
  const website = profileWebUrl(profile.website);
  const contacts = profile.socialContacts.filter((contact) => contact.platform.trim() && contact.value.trim());
  if (!website && !contacts.length) return null;
  return (
    <dl className="ui-contacts">
      {website && (
        <div>
          <dt>{p.website}</dt>
          <dd>
            <OutLink href={website} label={p.openLink} />
          </dd>
        </div>
      )}
      {contacts.map((contact, index) => {
        const href = profileWebUrl(contact.value);
        return (
          <div key={`${contact.platform}-${index}`}>
            <dt>{contact.platform}</dt>
            <dd>
              {href ? (
                <OutLink href={href} label={p.openLink} />
              ) : (
                <>
                  <span>{contact.value}</span>
                  <IconButton icon="copy" flat label={fill(p.copyContact, { platform: contact.platform })} onClick={() => void navigator.clipboard.writeText(contact.value).then(() => toast(p.copied), () => toast(p.copyFailed))} />
                </>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
