'use client';

import { RoleTag } from '@/components/content/bits';
import { AuthorAvatar } from '@/components/content/post-parts';
import { Icon } from '@/components/ui/icons';
import { IconButton } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { profileWebUrl, type ProfileDetails } from '@/lib/domain/account';
import './ree-page.css';

/** A link someone else wrote: it opens apart, and passes nothing on. */
function OutLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="ui-link">
      <span>{href}</span>
      <Icon name="external" className="" />
    </a>
  );
}

/** A Ree's creator: only their public profile. Their account's email and sign-in are never given to it. */
export function ReeAuthor({ author }: { author: ProfileDetails & { name: string; avatar: string | null; role: string } }) {
  const { t } = useI18n();
  const p = t.discover.public.creator;
  const toast = useToast();
  const website = profileWebUrl(author.website);
  const contacts = author.socialContacts.filter((contact) => contact.platform.trim() && contact.value.trim());
  return (
    <section id="author-profile" className="ui-card reepg-section" aria-labelledby="reepg-author">
      <h2 id="reepg-author" className="ui-h3">
        {p.heading}
      </h2>
      <div className="reepg-author">
        <AuthorAvatar author={{ kind: 'user', name: author.name, avatar: author.avatar, mine: false }} size={48} />
        <div>
          <h3>
            {author.name} <RoleTag role={author.role} />
          </h3>
          {author.title && <p className="ui-small">{author.title}</p>}
        </div>
      </div>
      {author.description && <p className="reepg-prose">{author.description}</p>}
      {(website || contacts.length > 0) && (
        <dl id="author-contact" className="reepg-contacts" aria-label={p.contacts}>
          {website && (
            <div>
              <dt>{p.website}</dt>
              <dd>
                <OutLink href={website} />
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
                    <OutLink href={href} />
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
      )}
    </section>
  );
}
