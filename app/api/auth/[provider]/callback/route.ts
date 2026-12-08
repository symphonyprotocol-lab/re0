import { NextResponse, type NextRequest } from 'next/server';
import { AuthFailure, isIdentityProvider, loginRetryPath } from '@/lib/domain/auth';
import { appBaseUrl, HANDSHAKE_COOKIE, LOCALE_COOKIE, LOCALE_COOKIE_OPTIONS } from '@/lib/http/cookies';
import { localeFromRequest } from '@/i18n/locale';
import { callbackUrl, clearHandshakeCookie, setSessionCookie } from '@/lib/http/session';
import { completeOAuth, handshakeInvite, handshakeReturnTo } from '@/lib/services/auth';

export async function GET(request: NextRequest, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  const params = request.nextUrl.searchParams;
  /* The invite the visitor arrived with, and the page they signed in from, go back to the login page on every failure, so a retry still carries them. */
  const sealed = request.cookies.get(HANDSHAKE_COOKIE)?.value;
  const [invite, returnTo] = await Promise.all([handshakeInvite(sealed), handshakeReturnTo(sealed)]);
  const back = (error: string) => {
    const response = NextResponse.redirect(new URL(loginRetryPath(error, invite, returnTo), appBaseUrl()), 303);
    clearHandshakeCookie(response);
    return response;
  };
  if (!isIdentityProvider(provider)) return back('oauth_failed');
  /* The user pressed "cancel" on the provider's consent screen. */
  if (params.get('error')) return back(params.get('error') === 'access_denied' ? 'oauth_canceled' : 'oauth_failed');

  try {
    const result = await completeOAuth({
      provider,
      code: params.get('code'),
      state: params.get('state'),
      sealedHandshake: request.cookies.get(HANDSHAKE_COOKIE)?.value,
      redirectUri: callbackUrl(provider),
      lang: localeFromRequest(request.cookies.get.bind(request.cookies), request.headers.get('accept-language')),
    });
    const response = NextResponse.redirect(new URL(result.returnTo, appBaseUrl()), 303);
    setSessionCookie(response, result.sessionToken, result.expiresAt);
    /* The account's language, which outranks the cookie, becomes this browser's too: plain public URLs redirect by it. */
    response.cookies.set(LOCALE_COOKIE, result.lang, LOCALE_COOKIE_OPTIONS);
    clearHandshakeCookie(response);
    return response;
  } catch (error) {
    const failure = error instanceof AuthFailure ? error : new AuthFailure('oauth_failed', 'unexpected failure');
    console.warn(`auth ${provider} failed code=${failure.loginError} detail=${error instanceof Error ? error.message : 'unknown'}`);
    return back(failure.loginError);
  }
}
