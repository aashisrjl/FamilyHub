import { supabase } from '@/lib/supabase';

/** Where Google sends phone users back to (must be allowed in Supabase → Auth → URL Configuration). */
export const NATIVE_OAUTH_REDIRECT = 'familyhub://oauth-callback';

/**
 * Finish a Google sign-in from the URL the app was opened with.
 * Handles both token fragments (#access_token=…) and PKCE codes (?code=…).
 * Returns true when a session was created.
 */
export async function completeOAuthFromUrl(url: string | null | undefined): Promise<{ ok: boolean; error?: string }> {
  if (!url) return { ok: false };
  const hash = url.includes('#') ? url.slice(url.indexOf('#') + 1) : '';
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  const params = new URLSearchParams(hash || query);
  if (!hash && query) new URLSearchParams(query).forEach((v, k) => params.set(k, v));

  const err = params.get('error_description') ?? params.get('error');
  if (err) return { ok: false, error: err.replace(/\+/g, ' ') };

  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    return error ? { ok: false, error: error.message } : { ok: true };
  }

  const code = params.get('code');
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? { ok: false, error: error.message } : { ok: true };
  }
  return { ok: false };
}
