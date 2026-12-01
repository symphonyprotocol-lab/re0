'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { IdentityProvider } from '@/lib/domain/auth';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';

const PROVIDERS = [
  ['google', 'Google'],
  ['github', 'GitHub'],
] as const satisfies readonly (readonly [IdentityProvider, string])[];

/** Google's mark in its own colours, as its sign-in button rules ask. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3a7.2 7.2 0 0 1-10.7-3.8H1.4v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.4 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1A7.2 7.2 0 0 1 12 4.8z" />
    </svg>
  );
}

/**
 * The two ways to sign in: plain forms, so they work before the page's
 * script does. A press shows where it is going and the other button waits;
 * coming back with the browser's Back starts over.
 */
export function SignInProviders({ returnTo, invite }: { returnTo: string; invite: string | null }) {
  const { t } = useI18n();
  const [going, setGoing] = useState<IdentityProvider | null>(null);
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setGoing(null);
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);
  const start = (event: FormEvent, provider: IdentityProvider) => {
    if (going) event.preventDefault();
    else setGoing(provider);
  };
  return (
    <div className="signin-providers" aria-busy={going !== null}>
      {PROVIDERS.map(([provider, name]) => (
        <form key={provider} action={`/api/auth/${provider}/start`} method="post" onSubmit={(event) => start(event, provider)}>
          <input type="hidden" name="returnTo" value={returnTo} />
          {invite && <input type="hidden" name="invite" value={invite} />}
          {/* aria-disabled rather than disabled: the pressed button keeps the focus. */}
          <button type="submit" className="signin-provider" aria-disabled={going !== null} data-going={going === provider || undefined}>
            {going === provider ? <i className="ui-spinner" aria-hidden="true" /> : provider === 'google' ? <GoogleMark /> : <Icon name="github" className="" />}
            {going === provider ? fill(t.publicPages.login.going, { provider: name }) : t.login[provider]}
          </button>
        </form>
      ))}
    </div>
  );
}
