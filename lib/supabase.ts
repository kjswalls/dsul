import { createBrowserClient } from '@supabase/ssr';

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/**
 * Refuse, before it leaves, a database write with nobody signed in.
 *
 * When a session has lapsed and can't be renewed (a laptop back from days
 * offline), supabase-js sends the request with the public key instead. Row
 * level security then matches nothing and the server answers 200, so the write
 * reads as saved and is lost. Failing it as an unreachable server keeps the
 * change (lib/unsaved.ts), and it goes once the person is signed in again.
 *
 * Reads stay as they are: they answer empty, which is the truth for nobody.
 */
export const signedInWrites: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.href;
  const method = (init?.method ?? 'GET').toUpperCase();
  if (
    method !== 'GET' &&
    method !== 'HEAD' &&
    url.includes('/rest/v1/') &&
    new Headers(init?.headers).get('Authorization') === `Bearer ${ANON_KEY}`
  ) {
    return Promise.reject(new TypeError('Failed to fetch: nobody is signed in'));
  }
  return fetch(input, init);
};

export function createClient() {
  return createBrowserClient(URL, ANON_KEY, { global: { fetch: signedInWrites } });
}
