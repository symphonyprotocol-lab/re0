'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { IdentityProvider } from '@/lib/domain/auth';
import { createLeaving } from '@/components/login/leaving';
import { ProviderMark } from '@/components/settings/provider-mark';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';

const PROVIDERS = [
  ['google', 'Google'],
  ['github', 'GitHub'],
] as const satisfies readonly (readonly [IdentityProvider, string])[];

/**
 * The two ways to sign in: plain forms, so they work before the page's
 * script does. A press shows where it is going and the other button waits,
 * until it can be tried again (leaving.ts).
 */
export function SignInProviders({ returnTo, invite }: { returnTo: string; invite: string | null }) {
  const { t } = useI18n();
  const [going, setGoing] = useState<IdentityProvider | null>(null);
  const leaving = useRef<ReturnType<typeof createLeaving> | null>(null);
  useEffect(() => {
    const current = createLeaving({ window, document }, setGoing);
    leaving.current = current;
    return () => current.dispose();
  }, []);
  const start = (event: FormEvent, provider: IdentityProvider) => {
    if (leaving.current && !leaving.current.press(provider)) event.preventDefault();
  };
  return (
    <div className="signin-providers" aria-busy={going !== null}>
      {PROVIDERS.map(([provider, name]) => (
        <form key={provider} action={`/api/auth/${provider}/start`} method="post" onSubmit={(event) => start(event, provider)}>
          <input type="hidden" name="returnTo" value={returnTo} />
          {invite && <input type="hidden" name="invite" value={invite} />}
          {/* aria-disabled rather than disabled: the pressed button keeps the focus. */}
          <button type="submit" className="signin-provider" aria-disabled={going !== null} data-going={going === provider || undefined}>
            {going === provider ? <i className="ui-spinner" aria-hidden="true" /> : <ProviderMark provider={provider} />}
            {going === provider ? fill(t.publicPages.login.going, { provider: name }) : t.login[provider]}
          </button>
        </form>
      ))}
    </div>
  );
}
