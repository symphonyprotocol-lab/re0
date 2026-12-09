import type { ReactNode } from 'react';
import { ReeAvatar } from '@/components/ui/ree-avatar';
import { DefaultCover } from '@/components/rees/default-cover';
import './ree-identity-cover.css';

export function ReeIdentityCover({ id, src, name, avatar, color, alt = '', compact = false, children }: {
  id: string;
  src: string | null;
  name: string;
  avatar: string | null;
  color: string;
  alt?: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`ree-identity-preview${compact ? ' ree-identity-preview-compact' : ''}`}>
      <div className="ree-identity-cover">
        {src ? <img src={src} alt={alt} loading={compact ? 'lazy' : undefined} />
          : <DefaultCover id={id} name={name} color={color} alt={alt} />}
      </div>
      <div className="ree-identity-avatar-row">
        <div className="ree-identity-avatar">
          <ReeAvatar avatar={avatar} color={color} size={compact ? 'sm' : 'lg'} />
        </div>
        {children}
      </div>
    </div>
  );
}
