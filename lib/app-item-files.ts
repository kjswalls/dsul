import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authenticateAppRequest, dbErrorResponse, unavailable } from './app-auth';
import { notFound, parseBody, refused, UUID } from './app-http';
import {
  ITEM_FILE_LIMITS,
  ITEM_FILES_BUCKET,
  cleanFileName,
  deleteItemFile,
  fileLink,
  listItemFiles,
  refusalOf,
  thumbLinks,
  type ItemFile,
} from './item-files';

/**
 * /api/app/items/:id/files[/:fileId]: files kept on an item, for the iPhone
 * app (Kirby 2026-12-27: the phone's + menu and item page match the web's).
 *
 * EVERYTHING RUNS AS THE USER. The client is the caller's own (lib/app-auth.ts:
 * the anon key plus their JWT), so 073's row and Storage policies are the
 * tenant guard on every statement here, exactly as for the browser's session
 * client (lib/item-files.ts). No service role, no `user_id` or `added_by` sent:
 * a phone's file is "You", like a browser's.
 *
 * THE BYTES NEVER PASS THROUGH HERE. A file can be 10 MB and a Vercel function
 * body at most 4.5 MB, so the phone writes the bytes to Storage itself, with
 * its own token, where 073's write policy lets an object in only at the path
 * of a row of theirs that is not ready yet. So an upload is three steps, the
 * browser's order (row, then bytes, then ready) split across the wire:
 *
 *   POST   …/files              { name, mime, size }  → the row, not ready:
 *                                { fileId, bucket, path, upload: { url, apikey } }
 *   (the phone)                  POST upload.url, its Bearer token, `apikey`,
 *                                and the declared type as Content-Type
 *   POST   …/files/:fileId      { action: 'ready' }   → checks the bytes are
 *                                there at the declared size, then ready
 *   DELETE …/files/:fileId       a delete, and the phone's undo of a failed upload
 *
 * The size the caps trigger counts is the declared one, as the browser's is.
 * `ready` here checks it, and the type, against what Storage holds, and a
 * mismatch removes both, so this app's own uploads are what they said. It is
 * not the rule for a client that skips this route (073 grants `update (ready)`
 * to every signed-in user, so a hand-rolled client could flip ready itself, as
 * it always could from the browser); closing that needs a trigger, not a route.
 * The type matters because the open link shows a picture or a PDF inline
 * under the object's STORED type, not the row's. A row the phone never
 * finishes is swept a day later (073).
 *
 *   GET    …/files              { files, thumbs }: ready files, oldest first,
 *                                and one-minute-or-so links for the pictures
 *   GET    …/files/:fileId      { url }: a 60-second link, inline for what a
 *                                browser shows, a download otherwise
 *
 * Answers are bare codes (`item_full`, `account_full`, `not_uploaded`,
 * `size_mismatch`, `type_mismatch`), which the phone words. Nothing here reaches a model or an
 * agent (tests/unit/item-files-boundary.test.ts holds their side).
 */

export interface AppItemFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  /** null: you. Otherwise the agent that added it. */
  addedBy: string | null;
}

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

const toApp = (f: ItemFile): AppItemFile => ({
  id: f.id,
  name: f.name,
  mime: f.mime,
  size: f.size,
  createdAt: f.createdAt,
  addedBy: f.addedBy,
});

/** A declared type as stored: lowercase `type/subtype`, else a download. */
export function cleanMime(raw: string | undefined): string {
  const t = (raw ?? '').split(';')[0].trim().toLowerCase();
  // 073 holds a type to 200 characters.
  return t.length <= 200 && /^[a-z0-9][a-z0-9!#$&^_.+-]{0,99}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,99}$/.test(t)
    ? t
    : 'application/octet-stream';
}

const StartSchema = z.object({
  name: z.string().min(1).max(1000),
  mime: z.string().max(300).optional(),
  size: z.number().int().min(1).max(ITEM_FILE_LIMITS.bytes),
});

const FinishSchema = z.object({ action: z.literal('ready') });

const isMissingTable = (code: string | undefined) => code === '42P01' || code === 'PGRST205';

/** GET …/files */
export async function listAppItemFiles(req: Request, rawId: string): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  if (!UUID.test(rawId)) return notFound();
  const files = await listItemFiles(rawId.toLowerCase(), auth.client);
  if (files === 'unavailable') {
    return NextResponse.json({ files: [], thumbs: {}, available: false }, { headers: NO_STORE });
  }
  if (files === 'failed') return unavailable();
  const thumbs = await thumbLinks(files, auth.userId, auth.client);
  return NextResponse.json({ files: files.map(toApp), thumbs, available: true }, { headers: NO_STORE });
}

/** POST …/files: the row, not ready, for the phone to put the bytes under. */
export async function startAppItemFile(req: Request, rawId: string): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  if (!UUID.test(rawId)) return notFound();
  const body = await parseBody(req, StartSchema);
  if (body instanceof Response) return body;
  // Where the phone puts the bytes. Both values are public (GET /api/app/config
  // serves the same two); asked before the row, so a misconfigured deploy
  // leaves nothing behind.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !apikey) return unavailable();

  const id = crypto.randomUUID();
  const path = `${auth.userId}/${id}`;
  try {
    const { error } = await auth.client
      .from('item_files')
      .insert({
        id,
        item_id: rawId.toLowerCase(),
        name: cleanFileName(body.name),
        mime: cleanMime(body.mime),
        size: body.size,
        path,
      })
      .select('id')
      .single();
    if (error) {
      // 073's WITH CHECK: no item of yours by that id.
      if (error.code === '42501') return notFound();
      const refusal = refusalOf(error);
      if (refusal === 'item_full' || refusal === 'account_full') return refused(refusal, 409);
      if (refusal === 'unavailable') return unavailable();
      return dbErrorResponse(error, 'app/items/files');
    }
  } catch (err) {
    return dbErrorResponse(err, 'app/items/files');
  }
  return NextResponse.json(
    {
      fileId: id,
      bucket: ITEM_FILES_BUCKET,
      path,
      upload: { url: `${supabaseUrl}/storage/v1/object/${ITEM_FILES_BUCKET}/${path}`, apikey },
    },
    { headers: NO_STORE }
  );
}

interface Row {
  id: string;
  item_id: string;
  name: string;
  mime: string;
  size: number;
  path: string;
  ready: boolean;
  created_at: string;
  added_by?: string | null;
}

/** The caller's row for this item and file, or the Response to send instead. */
async function readRow(client: SupabaseClient, itemId: string, fileId: string): Promise<Row | Response> {
  const read = (columns: string) =>
    client.from('item_files').select(columns).eq('id', fileId).eq('item_id', itemId).maybeSingle();
  const columns = 'id, item_id, name, mime, size, path, ready, created_at';
  let { data, error } = await read(`${columns}, added_by`);
  // Before 081 there is no added_by: every file is yours.
  if (error && (error.code === '42703' || error.code === 'PGRST204')) ({ data, error } = await read(columns));
  if (error) return isMissingTable(error.code) ? notFound() : dbErrorResponse(error, 'app/items/files');
  if (!data) return notFound();
  return data as unknown as Row;
}

function ids(rawId: string, rawFileId: string): { itemId: string; fileId: string } | null {
  if (!UUID.test(rawId) || !UUID.test(rawFileId)) return null;
  return { itemId: rawId.toLowerCase(), fileId: rawFileId.toLowerCase() };
}

/** POST …/files/:fileId { action: 'ready' }: the bytes are up; the file shows. */
export async function finishAppItemFile(req: Request, rawId: string, rawFileId: string): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const key = ids(rawId, rawFileId);
  if (!key) return notFound();
  const body = await parseBody(req, FinishSchema);
  if (body instanceof Response) return body;

  try {
    const row = await readRow(auth.client, key.itemId, key.fileId);
    if (row instanceof Response) return row;
    const file: AppItemFile = {
      id: row.id,
      name: row.name,
      mime: row.mime,
      size: Number(row.size),
      createdAt: row.created_at,
      addedBy: row.added_by ?? null,
    };
    // A retried ready whose first answer was lost.
    if (row.ready) return NextResponse.json({ file }, { headers: NO_STORE });

    const bucket = auth.client.storage.from(ITEM_FILES_BUCKET);
    const info = await bucket.info(row.path);
    if (info.error) {
      // Storage answers a missing object with a 400 or 404; anything else is
      // Storage being down, and must never cost the phone a good upload.
      const status = (info.error as { status?: unknown }).status;
      return status === 400 || status === 404 ? refused('not_uploaded', 409) : unavailable();
    }
    const stored = info.data;
    if (!stored || typeof stored.size !== 'number') return unavailable();
    const mismatch =
      stored.size !== Number(row.size)
        ? 'size_mismatch'
        : cleanMime(stored.contentType) !== row.mime
          ? 'type_mismatch'
          : null;
    if (mismatch) {
      await bucket.remove([row.path]);
      await auth.client.from('item_files').delete().eq('id', row.id);
      return refused(mismatch, 409);
    }

    const { data, error } = await auth.client
      .from('item_files')
      .update({ ready: true })
      .eq('id', row.id)
      .select('id');
    if (error) return dbErrorResponse(error, 'app/items/files');
    if (!Array.isArray(data) || data.length === 0) return notFound();
    return NextResponse.json({ file }, { headers: NO_STORE });
  } catch (err) {
    return dbErrorResponse(err, 'app/items/files');
  }
}

/** GET …/files/:fileId: a short link to open the file with. */
export async function linkAppItemFile(req: Request, rawId: string, rawFileId: string): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const key = ids(rawId, rawFileId);
  if (!key) return notFound();
  try {
    const row = await readRow(auth.client, key.itemId, key.fileId);
    if (row instanceof Response) return row;
    if (!row.ready) return notFound();
    const url = await fileLink({ id: row.id, name: row.name, mime: row.mime }, auth.userId, auth.client);
    if (!url) return unavailable();
    return NextResponse.json({ url }, { headers: NO_STORE });
  } catch (err) {
    return dbErrorResponse(err, 'app/items/files');
  }
}

/** DELETE …/files/:fileId: bytes first, while the row grants them, then the row. */
export async function deleteAppItemFile(req: Request, rawId: string, rawFileId: string): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const key = ids(rawId, rawFileId);
  if (!key) return notFound();
  try {
    const row = await readRow(auth.client, key.itemId, key.fileId);
    if (row instanceof Response) return row;
    const done = await deleteItemFile({ id: row.id }, auth.userId, auth.client);
    if (!done) return unavailable();
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return dbErrorResponse(err, 'app/items/files');
  }
}
