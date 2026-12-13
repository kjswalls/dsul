import { create } from 'zustand';
import { toast } from 'sonner';
import {
  atlasPlaceKey,
  clearAtlasLocalState,
  deleteAtlasPlace,
  fetchAtlasPlaces,
  readLocalPlaces,
  upsertAtlasPlaces,
  writeLocalPlaces,
  type AtlasBand,
  type AtlasFields,
  type AtlasPlace,
} from './atlas-positions';
import { ATLAS_COPY } from './atlas-copy';
import type { AtlasCardSize } from '@/lib/atlas-seed';
import type { AtlasKind } from './atlas-model';

/**
 * Where each Atlas card sits, and Momentum's pins (design D4, PR1b).
 *
 * Positions are not item edits: no planner history, no undo, no
 * syncContainers. So this store is kept apart from planner-store (the
 * away-store pattern), and it is NOT `persist()`ed: the per-device fallback is
 * a raw blob in lib/atlas-positions.ts, cleared with the account through
 * lib/local-state.ts's RAW_CLEARERS, and this memory is reset on SIGNED_OUT by
 * the provider.
 *
 * `mode` says where places live:
 *   - 'unknown': nothing has answered yet (or the first read threw);
 *   - 'account': 087 is applied, places are rows in `atlas_positions`;
 *   - 'device': 087 is missing (42P01 / PGRST205), places are this device's
 *     blob. Latched for the session: a retry would only 404 again, and the
 *     next page load asks again.
 *
 * The rules (design 1.3, map-db §4):
 *   - `load` runs on the first Atlas mount, never at sign-in, and is memoised
 *     per account (one promise in flight), so two mounts never both run the
 *     one-time upload of device places.
 *   - In account mode the first load uploads the device's places the server
 *     lacks, once, then clears the blob: the "087 landed" hand-over.
 *   - A load that THROWS keeps the places and the mode and sets `failed`; it
 *     never drops to device mode on a blip, which would fork the layout.
 *     AtlasView retries on window focus only then.
 *   - A write answering 'unavailable' in account mode latches device mode and
 *     writes the blob (mods-store's writeFailed pattern).
 *   - Every await re-checks that the account (and the store's generation) is
 *     the one it started for.
 *   - No debounce: a drag calls `place` once, on pointerup. Writes go out in
 *     order on one chain (the one-time upload too), so two quick drags of one
 *     card land in order and a drag never races the upload. A queued write
 *     re-checks the account before it starts, so nothing queued for one
 *     account is sent under the next one's session.
 *   - Seeds and the upload are insert-only: they fill places the server lacks
 *     and never land over a place another tab or device has put since.
 *   - Device-mode writes are read-modify-write by key against the blob, never a
 *     replace from this tab's memory, so a second tab (or a write after a
 *     first read that threw, when memory holds none of the blob) never wipes
 *     places.
 */

export type AtlasMode = 'unknown' | 'account' | 'device';

interface AtlasStore {
  userId: string | null;
  /** By card key, `${kind}:${id}`. */
  places: Record<string, AtlasPlace>;
  mode: AtlasMode;
  /** The first load has answered (true even when it threw). */
  loaded: boolean;
  /** The last load threw. Places are kept; AtlasView retries on focus. */
  failed: boolean;
  load: (userId: string) => Promise<void>;
  /** A card dropped on Your map: optimistic, one write. */
  place: (kind: AtlasKind, id: string, x: number, y: number) => void;
  /** Seeding: the cards Atlas sees for the first time, in one write. */
  placeMany: (places: readonly AtlasPlace[]) => void;
  /**
   * Momentum's pin (PR2). Null on a card with no place forgets the row.
   * `at` is where the card is drawn on Your map: a row with no stored place
   * takes it with the pin, so a band-only row never sits with null xy that
   * seeding (insert-only) can't fill.
   */
  pin: (kind: AtlasKind, id: string, band: AtlasBand | null, at?: { x: number; y: number }) => void;
  /**
   * The size a card is drawn at on Your map (migration 092); medium and null
   * are one (stored as null). `at` works as it does for `pin`.
   */
  setSize: (kind: AtlasKind, id: string, size: AtlasCardSize | null, at?: { x: number; y: number }) => void;
  reset: () => void;
}

const INITIAL = {
  userId: null,
  places: {},
  mode: 'unknown',
  loaded: false,
  failed: false,
} satisfies Partial<AtlasStore>;

/** Medium is the default and is never stored. */
const storedSize = (size: AtlasCardSize | null | undefined): AtlasCardSize | null =>
  size === 's' || size === 'l' ? size : null;

/** A place with its size, carried only when it has one (medium is never stored). */
const sized = (place: AtlasPlace, size: AtlasCardSize | null | undefined): AtlasPlace => {
  const keep = storedSize(size);
  if (keep) return { ...place, size: keep };
  const { size: _drop, ...rest } = place;
  void _drop;
  return rest;
};

const index = (list: readonly AtlasPlace[]): Record<string, AtlasPlace> => {
  const out: Record<string, AtlasPlace> = {};
  for (const p of list) out[atlasPlaceKey(p.kind, p.id)] = p;
  return out;
};

/** The entries of `from` whose keys are in `keys`. */
const pick = (from: Record<string, AtlasPlace>, keys: Record<string, unknown>): Record<string, AtlasPlace> => {
  const out: Record<string, AtlasPlace> = {};
  for (const k of Object.keys(keys)) if (from[k]) out[k] = from[k];
  return out;
};

const finite = (n: number) => typeof n === 'number' && Number.isFinite(n);

/** Bumped by reset(), so an answer for a store that was reset is dropped. */
let generation = 0;
let inflight: { userId: string; generation: number; promise: Promise<void> } | null = null;
let chain: Promise<void> = Promise.resolve();
let fullToastShown = false;

let pending = 0;

/**
 * One write after another. With nothing in flight the request leaves at once;
 * otherwise it waits for the one ahead, so two quick drags of a card land in
 * order. There is no pagehide flush (design 1.3 asked for one): a write queued
 * behind one in flight, or a fetch the browser cancels on unload, is lost if
 * the tab closes at that moment, and the card shows at its last saved place.
 * That is the accepted cost (pr1b-notes.md, Review outcome).
 */
const enqueue = (job: () => Promise<void>): Promise<void> => {
  pending += 1;
  const start = (): Promise<void> => {
    try {
      return job();
    } catch (err) {
      return Promise.reject(err);
    }
  };
  const run = (pending === 1 ? start() : chain.then(start))
    .catch((err) => console.error('atlas: write failed', err))
    .finally(() => {
      pending -= 1;
    });
  chain = run;
  return run;
};

/** Resolves when every write sent so far has answered (tests). */
export function atlasWritesSettled(): Promise<void> {
  return chain;
}

function sayFull() {
  if (fullToastShown) return;
  fullToastShown = true;
  toast(ATLAS_COPY.placesFull);
}

export const useAtlasStore = create<AtlasStore>()((set, get) => {
  const current = (userId: string, gen: number) => get().userId === userId && generation === gen;

  /**
   * Into device mode for the rest of the session. The blob is merged under
   * memory, never replaced by it: after a first read that threw, memory holds
   * none of the blob, and a replace would keep only what was placed since.
   */
  const latchDevice = (userId: string) => {
    const merged = { ...index(readLocalPlaces(userId)), ...get().places };
    set({ mode: 'device', places: merged });
    writeLocalPlaces(userId, Object.values(merged));
  };

  /**
   * One device-mode write, by key against what the blob holds now (another tab
   * may have written since this one read). `insertOnly` keeps a key the blob
   * already has, and memory takes the blob's value for it.
   */
  const writeDevice = (
    userId: string,
    changed: readonly AtlasPlace[],
    opts: { insertOnly?: boolean; drop?: string } = {}
  ) => {
    const stored = index(readLocalPlaces(userId));
    const mine = index(changed);
    const merged = opts.insertOnly ? { ...mine, ...stored } : { ...stored, ...mine };
    if (opts.drop) delete merged[opts.drop];
    writeLocalPlaces(userId, Object.values(merged));
    if (opts.insertOnly) {
      const kept = pick(stored, mine);
      if (Object.keys(kept).length > 0) set((s) => ({ places: { ...s.places, ...kept } }));
    }
  };

  /** Send what changed to wherever places live now. */
  const send = (changed: readonly AtlasPlace[], fields: AtlasFields, opts: { insertOnly?: boolean } = {}) => {
    const { userId, mode } = get();
    // No account (signed out, a test): the places live in memory only.
    if (!userId || changed.length === 0) return;
    if (mode === 'device') {
      writeDevice(userId, changed, opts);
      return;
    }
    const gen = generation;
    void enqueue(async () => {
      if (!current(userId, gen)) return;
      const res = await upsertAtlasPlaces(changed, undefined, fields, opts);
      if (!current(userId, gen)) return;
      if (res === 'unavailable') latchDevice(userId);
      else if (res === 'full') sayFull();
      else if (res === 'failed') console.error('atlas: saving a place failed');
    });
  };

  const forget = (kind: AtlasKind, id: string) => {
    const { userId, mode } = get();
    if (!userId) return;
    if (mode === 'device') {
      writeDevice(userId, [], { drop: atlasPlaceKey(kind, id) });
      return;
    }
    const gen = generation;
    void enqueue(async () => {
      if (!current(userId, gen)) return;
      const res = await deleteAtlasPlace(kind, id);
      if (!current(userId, gen)) return;
      if (res === 'unavailable') latchDevice(userId);
      else if (res === 'failed') console.error('atlas: forgetting a place failed');
    });
  };

  const run = async (userId: string, gen: number): Promise<void> => {
    let rows: AtlasPlace[] | 'unavailable';
    try {
      rows = await fetchAtlasPlaces();
    } catch (err) {
      if (!current(userId, gen)) return;
      console.error('atlas: loading places failed', err);
      set({ failed: true, loaded: true });
      return;
    }
    if (!current(userId, gen)) return;

    const local = readLocalPlaces(userId);
    if (rows === 'unavailable') {
      // 087 is not applied: this device's blob, with anything placed in
      // memory before the answer on top.
      const memory = get().places;
      set({ mode: 'device', loaded: true, failed: false, places: { ...index(local), ...memory } });
      if (Object.keys(memory).length > 0) writeLocalPlaces(userId, Object.values(get().places));
      return;
    }

    const server = index(rows);
    const upload = local.filter((p) => !server[atlasPlaceKey(p.kind, p.id)]);
    // The server is the truth; a device place it lacks is still this
    // person's layout, so it shows while it goes up.
    set({
      mode: 'account',
      loaded: true,
      failed: false,
      places: { ...index(upload), ...get().places, ...server },
    });
    if (local.length === 0) return;
    if (upload.length === 0) {
      clearAtlasLocalState();
      return;
    }
    // On the write chain, so a drag made while it is in flight queues behind
    // it; insert-only, so it never lands over a place the server already has
    // (another tab's upload and a drag made after it, say).
    await enqueue(async () => {
      if (!current(userId, gen)) return;
      const res = await upsertAtlasPlaces(upload, undefined, 'all', { insertOnly: true });
      if (!current(userId, gen)) return;
      if (res === 'ok') clearAtlasLocalState();
      else if (res === 'unavailable') latchDevice(userId);
      else if (res === 'full') sayFull();
      // 'failed': the blob stays, and the next page load uploads it again.
    });
  };

  return {
    ...INITIAL,

    load: (userId) => {
      if (inflight && inflight.userId === userId && inflight.generation === generation) return inflight.promise;
      const s = get();
      if (s.userId === userId && s.loaded && !s.failed) return Promise.resolve();
      if (s.mode === 'device' && s.userId === userId) return Promise.resolve();
      if (s.userId !== userId) {
        // Another account's places never show for this one.
        generation += 1;
        set({ ...INITIAL, userId });
      }
      const gen = generation;
      const promise = run(userId, gen).finally(() => {
        if (inflight?.promise === promise) inflight = null;
      });
      inflight = { userId, generation: gen, promise };
      return promise;
    },

    place: (kind, id, x, y) => {
      if (!finite(x) || !finite(y)) return;
      const key = atlasPlaceKey(kind, id);
      const prev = get().places[key];
      const next: AtlasPlace = sized({ kind, id, x, y, band: prev?.band ?? null }, prev?.size);
      set((s) => ({ places: { ...s.places, [key]: next } }));
      send([next], 'xy');
    },

    placeMany: (list) => {
      const changed: AtlasPlace[] = [];
      const places = { ...get().places };
      for (const p of list) {
        if (p.x === null || p.y === null || !finite(p.x) || !finite(p.y)) continue;
        const key = atlasPlaceKey(p.kind, p.id);
        const next: AtlasPlace = sized(
          { kind: p.kind, id: p.id, x: p.x, y: p.y, band: places[key]?.band ?? null },
          places[key]?.size
        );
        places[key] = next;
        changed.push(next);
      }
      if (changed.length === 0) return;
      set({ places });
      // Insert-only: a seed fills a place the server lacks and never replaces
      // one another tab or device put since this tab read.
      send(changed, 'xy', { insertOnly: true });
    },

    pin: (kind, id, band, at) => {
      const key = atlasPlaceKey(kind, id);
      const prev = get().places[key];
      const placeless = prev?.x == null || prev?.y == null;
      if (band !== null && placeless && at && finite(at.x) && finite(at.y)) {
        const next: AtlasPlace = sized({ kind, id, x: at.x, y: at.y, band }, prev?.size);
        set((s) => ({ places: { ...s.places, [key]: next } }));
        send([next], 'all');
        return;
      }
      if (band === null && (prev?.x == null || prev?.y == null) && !storedSize(prev?.size)) {
        // Nothing left in the row: forget it rather than keep an empty one.
        if (!prev) return;
        set((s) => {
          const places = { ...s.places };
          delete places[key];
          return { places };
        });
        forget(kind, id);
        return;
      }
      const next: AtlasPlace = sized({ kind, id, x: prev?.x ?? null, y: prev?.y ?? null, band }, prev?.size);
      set((s) => ({ places: { ...s.places, [key]: next } }));
      send([next], 'band');
    },

    setSize: (kind, id, size, at) => {
      const key = atlasPlaceKey(kind, id);
      const prev = get().places[key];
      const nextSize = storedSize(size);
      if (storedSize(prev?.size) === nextSize) return;
      const placeless = prev?.x == null || prev?.y == null;
      if (nextSize !== null && placeless && at && finite(at.x) && finite(at.y)) {
        const next: AtlasPlace = sized({ kind, id, x: at.x, y: at.y, band: prev?.band ?? null }, nextSize);
        set((s) => ({ places: { ...s.places, [key]: next } }));
        send([next], 'all');
        return;
      }
      if (nextSize === null && placeless && !prev?.band) {
        // Nothing left in the row: forget it rather than keep an empty one.
        if (!prev) return;
        set((s) => {
          const places = { ...s.places };
          delete places[key];
          return { places };
        });
        forget(kind, id);
        return;
      }
      const next: AtlasPlace = { kind, id, x: prev?.x ?? null, y: prev?.y ?? null, band: prev?.band ?? null, size: nextSize };
      set((s) => ({ places: { ...s.places, [key]: next } }));
      send([next], 'size');
    },

    reset: () => {
      generation += 1;
      inflight = null;
      fullToastShown = false;
      set({ ...INITIAL });
    },
  };
});
