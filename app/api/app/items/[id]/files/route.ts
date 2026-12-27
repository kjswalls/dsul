import { listAppItemFiles, startAppItemFile } from '@/lib/app-item-files';

/**
 * GET  /api/app/items/:id/files: the item's files and picture links.
 * POST /api/app/items/:id/files: a file's row, not ready, for the phone to
 * upload the bytes under. Bearer Supabase access token only (lib/app-auth.ts);
 * the handlers and the upload's three steps are in lib/app-item-files.ts.
 */
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return listAppItemFiles(req, id);
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return startAppItemFile(req, id);
}
