import { NextResponse } from 'next/server';
import { authenticateAppRequest, dbErrorResponse } from './app-auth';
import { UUID } from './app-http';
import type { ItemEvent } from './db';
import { buildHistory, type HistoryIcon } from './item-history';
import type { TimelineActor } from './item-timeline';

/**
 * GET /api/app/items/:id/history: an item's History for the iPhone app, the
 * same rows the web's History chip lists (components/planner/item-history.tsx,
 * Kirby's pick M2, 2026-12-19), built by the same `buildHistory` so the words,
 * the icons, who did it and "what happened" vs your own small edits never
 * drift between the two.
 *
 * The answer is FLAT, newest first, each row with its instant: the phone
 * groups by its own local day and draws the two-week strip itself (DsulCore
 * ItemHistory.swift), since a server's day is UTC and the phone's is not. The
 * row words are zone-free (a "moved to" day is a calendar day, lib/item-timeline.ts
 * `dayWords`), so nothing here depends on the server's clock but `now`, which
 * only labels days, and those are dropped.
 *
 * Read on the caller's own client, so RLS is the tenant guard: another user's
 * item, or no such item, is simply no rows. The newest 50 events, as the web's
 * `fetchItemEvents`. A database without item_events (an old local stack)
 * answers no rows rather than an error, as the web's chip hides. Never cached.
 */

export interface AppHistoryRow {
  key: string;
  /** The instant, ISO 8601 with milliseconds, UTC. */
  at: string;
  icon: HistoryIcon;
  /** "Moved to Tue, Nov 3", capitalised and without its "it". */
  text: string;
  /** Who did it when it was not you: "AI", "OpenClaw", "A recipe"; else null. */
  by: string | null;
  actor: TimelineActor;
  /** False for your own small edits, which wait behind "Show all edits". */
  happened: boolean;
}

export interface AppHistoryResponse {
  rows: AppHistoryRow[];
}

/** The rows, newest first, from events in any order. */
export function appHistoryRows(events: readonly ItemEvent[], now: Date): AppHistoryRow[] {
  return buildHistory(events, now).flatMap((day) =>
    day.rows.map((r) => ({
      key: r.key,
      at: new Date(r.at).toISOString(),
      icon: r.icon,
      text: r.text,
      by: r.by,
      actor: r.actor,
      happened: r.happened,
    }))
  );
}

export async function getItemHistory(req: Request, rawId: string): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  if (!UUID.test(rawId)) return NextResponse.json({ error: 'bad_id' }, { status: 400 });
  const { data, error } = await auth.client
    .from('item_events')
    .select('id, item_id, item_type, action, payload, created_at')
    .eq('item_id', rawId.toLowerCase())
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return NextResponse.json({ rows: [] } satisfies AppHistoryResponse, { headers: { 'Cache-Control': 'no-store' } });
    }
    return dbErrorResponse(error, 'app/items/history');
  }
  const events: ItemEvent[] = ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    itemId: row.item_id as string,
    itemType: row.item_type as string,
    action: row.action as string,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    createdAt: row.created_at as string,
  }));
  const body: AppHistoryResponse = { rows: appHistoryRows(events, new Date()) };
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
