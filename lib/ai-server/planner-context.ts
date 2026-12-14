/**
 * The planner context for a chat turn the server builds itself: the iPhone
 * app's (mobile overhaul R2-4, /mnt/project-files/handoffs/iphone-chat.md).
 *
 * Server-only, and reached only from app/api/chat. A browser builds this in
 * the page (lib/conversations-store.ts `plannerContext`) from the store it
 * already holds; the phone would otherwise need a Swift port of
 * lib/ai-context.ts and every type's context section, which would drift. So
 * for a Bearer caller the route ignores any `context` in the body and builds
 * it here, with the web's own builder over the same reads the web's planner
 * load makes.
 *
 * EVERY READ GOES THROUGH THE CALLER'S CLIENT (the anon key plus their JWT),
 * so RLS holds it to their own rows. Nothing here uses the service role.
 *
 * Mirrors plannerContext: the focused item only while it is one of theirs,
 * the items the message names with @, goals only while the Goals extension
 * is on, trips, and the user's own type nouns. Not mirrored: the agent
 * exchange a browser remembers for a held item (device-local); the item's
 * last agent report stands in for it, as on the web when nothing is
 * remembered.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { buildDsulContextParts } from '@/lib/ai-context';
import { pauseZone } from '@/lib/app-http';
import { assigneeLabel } from '@/lib/chat-utils';
import { mentionedItemIds } from '@/lib/chat-mentions';
import {
  fetchAwayPeriods,
  fetchGoals,
  fetchItems,
  fetchItemTypes,
  fetchProjects,
  fetchRoutines,
  fetchSeasons,
  fetchUserExtensions,
} from '@/lib/db';
import { EXT_GOALS, resolveEnabled } from '@/lib/extension-registry';
import type { Item } from '@/lib/planner-types';

export interface ServerContext {
  context: string;
  contextBeyond: string;
  typeNouns: string[];
}

/** As lib/conversations-store.ts agentLinesFor, when nothing is remembered. */
function agentReportLines(item: Item | undefined): string[] | undefined {
  const held = item as { assignee?: string; aiResult?: string } | undefined;
  if (!held?.assignee) return undefined;
  const last = held.aiResult?.trim();
  return last ? [`- ${assigneeLabel(held.assignee)} reported: ${last.slice(0, 1200)}`] : undefined;
}

/**
 * Throws when a read that the context cannot do without (items, projects,
 * the zone) fails; the route answers that as its connection-read failure.
 * The optional collections answer null on a missing table and are then left
 * out, as the web's loader leaves them out.
 */
export async function buildServerChatContext(
  userId: string,
  db: SupabaseClient,
  opts: { focusItemId: string | null; message: string; deviceTimeZone: string | undefined }
): Promise<ServerContext> {
  const [items, projects, routines, seasons, goals, itemTypes, away, extensions, userTimezone] = await Promise.all([
    fetchItems(userId, undefined, db),
    fetchProjects(userId, db),
    fetchRoutines(userId, db),
    fetchSeasons(userId, db),
    fetchGoals(userId, db),
    fetchItemTypes(userId, db),
    fetchAwayPeriods(userId, db),
    // A failed extensions read is the manifest's defaults (Goals off), as the
    // phone's planner load reads it: the AI then hears less, never more.
    fetchUserExtensions(userId, db).catch(() => null),
    pauseZone(db, userId, opts.deviceTimeZone),
  ]);

  const focus = opts.focusItemId ? items.find((i) => i.id === opts.focusItemId) : undefined;
  const { today, beyond } = buildDsulContextParts({
    items,
    projects,
    routines: routines ?? [],
    seasons: seasons ?? [],
    away: away ?? [],
    goals: resolveEnabled(extensions ?? {}, EXT_GOALS) ? (goals ?? []) : [],
    focusItemId: focus?.id,
    userTimezone: userTimezone,
    mentionedItemIds: mentionedItemIds(opts.message, items),
    focusAgentLines: focus ? agentReportLines(focus) : undefined,
  });
  return {
    context: today,
    contextBeyond: beyond,
    typeNouns: (itemTypes ?? []).map((t) => t.labelPlural.toLowerCase()),
  };
}
