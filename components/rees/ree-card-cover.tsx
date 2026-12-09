import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { ReeIdentityCover } from '@/components/rees/ree-identity-cover';

export function ReeCardCover({ ree, href, label, children }: {
  ree: { id: string; name: string; avatarBlob: string | null; coverBlob: string | null; color: string };
  href: string;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="ree-card-cover">
      <Link href={href} className="ree-card-cover-link" aria-label={label}>
        <ReeIdentityCover
          id={ree.id}
          src={ree.coverBlob ? `/media/${ree.coverBlob}` : null}
          name={ree.name}
          avatar={ree.avatarBlob}
          color={ree.color}
          compact
        />
        <span className="ree-card-cover-title">{ree.name}</span>
      </Link>
      {children}
    </div>
  );
}
