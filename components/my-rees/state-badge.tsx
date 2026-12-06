import { Badge, type Tone } from '@/components/ui/kit/parts';
import type { IconName } from '@/components/ui/icons';
import type { Messages } from '@/i18n';
import type { ReeState } from '@/lib/domain/my-rees';

const LOOK: Record<ReeState, { tone?: Tone; icon: IconName }> = {
  published: { tone: 'ok', icon: 'globe' },
  unpublished: { tone: 'info', icon: 'lock' },
  private: { icon: 'lock' },
  moderated: { tone: 'err', icon: 'shield' },
};

/** Who can see a Ree, for its owner. */
export function ReeStateBadge({ state, t }: { state: ReeState; t: Messages }) {
  return (
    <Badge tone={LOOK[state].tone} icon={LOOK[state].icon}>
      {t.rees.status[state]}
    </Badge>
  );
}
