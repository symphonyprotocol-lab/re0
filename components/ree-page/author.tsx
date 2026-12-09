'use client';

import type { ReactNode } from 'react';
import { RoleTag } from '@/components/content/bits';
import { AuthorAvatar } from '@/components/content/post-parts';
import { Icon } from '@/components/ui/icons';
import { IconButton } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { profileWebUrl, type ProfileDetails } from '@/lib/domain/account';
import './ree-page.css';

/** A link someone else wrote, shown as its host: it opens apart, and passes nothing on. */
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
      <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="ui-icon-btn is-flat reepg-out" aria-label={`${label}: ${shown}`} title={label}>
        <Icon name="link" className="" />
      </a>
    </>
  );
}

/**
 * 关于作者: a Ree's creator, only their public profile -- their account's
 * email and sign-in are never given to it -- and, below, their other Rees.
 */
export function ReeAuthor({ author, children }: { author: ProfileDetails & { name: string; avatar: string | null; role: string }; children?: ReactNode }) {
  const { t } = useI18n();
  const p = t.discover.public.creator;
  const toast = useToast();
  const website = profileWebUrl(author.website);
  const contacts = author.socialContacts.filter((contact) => contact.platform.trim() && contact.value.trim());
  return (
    <section id="author-profile" className="reepg-sec" aria-labelledby="reepg-author">
      <h2 id="reepg-author">{p.heading}</h2>
      <div className="reepg-author">
        <AuthorAvatar author={{ kind: 'user', name: author.name, avatar: author.avatar, mine: false }} size={48} />
        <div>
          <h3>
            {author.name} <RoleTag role={author.role} />
          </h3>
          {author.title && <p>{author.title}</p>}
          {author.description && <p className="reepg-prose">{author.description}</p>}
        </div>
      </div>
      {(website || contacts.length > 0) && (
        <>
          <h2 className="reepg-sub">{p.contacts}</h2>
          <dl id="author-contact" className="reepg-contacts">
            {website && (
              <div>
                <dt>{p.website}</dt>
                <dd>
                  <OutLink href={website} label={t.reePage.openSite} />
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
                      <OutLink href={href} label={t.reePage.openSite} />
                    ) : (
                      <>
                        <span>{contact.value}</span>
                        <IconButton
                          icon="copy"
                          flat
                          label={fill(p.copyContact, { platform: contact.platform })}
                          onClick={() => void navigator.clipboard.writeText(contact.value).then(() => toast(p.copied), () => toast(p.copyFailed))}
                        />
                      </>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
      {children}
    </section>
  );
}
