import type { SupabaseClient, User } from '@supabase/supabase-js';

/**
 * Who this browser is signed in as, read straight from where supabase-js keeps
 * the session, without asking Supabase.
 *
 * `getSession()` is the way to ask, and with no network it does not answer: a
 * token past its hour is refreshed first, and the retries hold it for about
 * 30s. This says who the planner on this browser belongs to meanwhile. It is
 * not proof of anything: every read and write still goes out under a real
 * token, or not at all (lib/supabase.ts), and a session that turns out to be
 * over still ends the usual way (SIGNED_OUT).
 *
 * The two fields are `protected` in auth-js, so a version that moves them
 * answers null here, and the page waits for getSession as it always did.
 */
export async function storedSessionUser(supabase: SupabaseClient): Promise<User | null> {
  try {
    const auth = supabase.auth as unknown as {
      storage?: { getItem(key: string): string | null | Promise<string | null> };
      storageKey?: string;
    };
    if (!auth.storage || !auth.storageKey) return null;
    const raw = await auth.storage.getItem(auth.storageKey);
    if (!raw) return null;
    const session = JSON.parse(raw) as { refresh_token?: unknown; user?: User } | null;
    return session?.refresh_token && typeof session.user?.id === 'string' ? session.user : null;
  } catch {
    return null;
  }
}
