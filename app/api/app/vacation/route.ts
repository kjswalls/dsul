import { postVacation } from '@/lib/app-vacation';

/**
 * POST /api/app/vacation — the iPhone's vacation mode: start, schedule, change
 * or end the one trip. Bearer Supabase access token only (lib/app-auth.ts);
 * the handler is in lib/app-vacation.ts.
 */
export const dynamic = 'force-dynamic';

export function POST(req: Request): Promise<Response> {
  return postVacation(req);
}
