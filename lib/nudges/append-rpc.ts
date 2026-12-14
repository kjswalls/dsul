/**
 * The append RPC for the one-time nudge set (migration 093,
 * append_dismissed_nudges): its name, and how to tell "not on this database"
 * from a real failure. Shared by the web's nudge store (lib/nudges/service.ts)
 * and the iPhone's POST /api/app/settings (lib/app-api.ts), which both fall
 * back to their old writes while 093 is not applied.
 */
export const APPEND_NUDGES_RPC = 'append_dismissed_nudges';

/**
 * PostgREST's "no such function" (PGRST202, answered as a 404), or Postgres's
 * own (42883). Any other error is a real failure of a function that exists.
 */
export function isMissingAppendRpc(error: { code?: string; status?: number } | null | undefined): boolean {
  return !!error && (error.code === 'PGRST202' || error.code === '42883' || error.status === 404);
}
