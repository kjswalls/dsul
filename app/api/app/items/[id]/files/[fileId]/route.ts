import { deleteAppItemFile, finishAppItemFile, linkAppItemFile } from '@/lib/app-item-files';

/**
 * GET    /api/app/items/:id/files/:fileId: a short link to open the file.
 * POST   /api/app/items/:id/files/:fileId { action: 'ready' }: the bytes are up.
 * DELETE /api/app/items/:id/files/:fileId: the file, bytes and row.
 * Bearer Supabase access token only (lib/app-auth.ts); handlers in
 * lib/app-item-files.ts.
 */
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; fileId: string }> };

export async function GET(req: Request, { params }: Params): Promise<Response> {
  const { id, fileId } = await params;
  return linkAppItemFile(req, id, fileId);
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id, fileId } = await params;
  return finishAppItemFile(req, id, fileId);
}

export async function DELETE(req: Request, { params }: Params): Promise<Response> {
  const { id, fileId } = await params;
  return deleteAppItemFile(req, id, fileId);
}
