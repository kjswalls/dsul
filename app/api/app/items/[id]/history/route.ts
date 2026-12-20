import { getItemHistory } from '@/lib/app-history';

/**
 * GET /api/app/items/:id/history: the iPhone app's History for one item, the
 * web's History chip rows, flat and newest first:
 * `{ rows: [{ key, at, icon, text, by, actor, happened }] }`. Bearer Supabase
 * access token only (lib/app-auth.ts); never cached. The handler is in
 * lib/app-history.ts.
 */
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return getItemHistory(req, id);
}
