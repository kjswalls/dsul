import { postSettings } from '@/lib/app-api';

/**
 * POST /api/app/settings — the iPhone's Settings page (Habit reminders, the
 * last call and its time, Leftovers on Today, the week's first day and
 * the clock), the first-run tour's end and
 * the one-time hints seen (SETTINGS_WRITES). Bearer
 * Supabase access token only (lib/app-auth.ts); the handler is in
 * lib/app-api.ts.
 */
export const dynamic = 'force-dynamic';

export function POST(req: Request): Promise<Response> {
  return postSettings(req);
}
