import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
  LOCAL_STATE_OWNER_KEY,
  PERSISTED_USER_STORES,
  adoptLocalState,
  clearUserScopedLocalState,
  localStateOwner,
} from '@/lib/local-state';
import { useAISettingsStore } from '@/lib/ai-settings-store';
import { useAIConnectionStore } from '@/lib/ai-connection-store';
import { ASK_PENDING_KEY, clearKeptQuestionState, keepQuestion, readKept } from '@/lib/ask-pending';
import { useCommandUsageStore } from '@/lib/command-usage-store';
import { useConversationsStore } from '@/lib/conversations-store';
import { useRailStore } from '@/lib/rail-store';
import { useKeyboardShortcutsStore } from '@/lib/keyboard-shortcuts-store';
import { useMorningStore } from '@/lib/morning-store';
import { getSnapshotEpoch } from '@/lib/planner-snapshot';
import { getItemNotesEpoch, useItemNotesStore } from '@/lib/item-notes-store';
import { useAtlasUiStore } from '@/lib/atlas-ui-store';
import { ATLAS_LOCAL_KEY, readLocalPlaces, writeLocalPlaces } from '@/lib/atlas-positions';
import { cachedTouches, rememberTouches } from '@/lib/atlas-activity';
import { usePlannerStore } from '@/lib/planner-store';
import { useSidebarStore, SIDEBAR_DEFAULT_WIDTH } from '@/lib/sidebar-store';
import { recordReleased, releasedOn } from '@/lib/sweep-grace';
import { useViewStore } from '@/lib/view-store';
import { useLookStore } from '@/lib/look-store';
import { DEFAULT_LIGHT_LOOK, LOOK_STORAGE_KEYS } from '@/lib/theme-looks';
import { seededLocalStorage } from '../e2e/helpers/session';

/**
 * The clear registry: what a change of user drops, what it deliberately keeps,
 * and what survives a browser whose owner we merely cannot VOUCH for.
 *
 * Everything in lib/*-store.ts that persists does so under a BROWSER-GLOBAL
 * localStorage key, so on a shared browser the next person to sign in inherits
 * the last person's. The sharp end used to be `dsul-ai-settings.apiKey` — a
 * credential the inheriting user could read out of devtools; that key now lives
 * server-side, and what the blob still holds (custom instructions the user
 * wrote, who answers their chat) is disclosive rather than secret. It was never
 * the only end, and the drift scans at the bottom
 * of this file exist because a hand-kept list of eight stores is a list that
 * will be seven stores by next quarter.
 */

const USER_A = 'user-a';
const USER_B = 'user-b';

type AnyStore = { setState: (partial: Record<string, unknown>) => void };

/**
 * Registry key → the store behind it.
 *
 * Cross-checked against the registry below, so this map cannot quietly fall
 * behind it.
 */
const STORES: Record<string, AnyStore> = {
  'planner-storage': usePlannerStore as unknown as AnyStore,
  'dsul-view': useViewStore as unknown as AnyStore,
  'dsul-ai-settings': useAISettingsStore as unknown as AnyStore,
  'dsul-morning-store': useMorningStore as unknown as AnyStore,
  'dsul-sidebar-settings': useSidebarStore as unknown as AnyStore,
  'dsul-keyboard-shortcuts': useKeyboardShortcutsStore as unknown as AnyStore,
  'dsul-command-usage': useCommandUsageStore as unknown as AnyStore,
};

/** The `state` half of a zustand persist envelope. */
function persistedState(key: string): Record<string, unknown> {
  const raw = localStorage.getItem(key);
  if (!raw) throw new Error(`nothing persisted under ${key} — the store never wrote`);
  return (JSON.parse(raw) as { state: Record<string, unknown> }).state;
}

/**
 * A value that is recognisably not the default, whatever type the default is.
 *
 * Type-preserving on purpose: the point is to prove the field came BACK, so the
 * dirty value has to be something the field could plausibly hold.
 */
function dirtied(value: unknown): unknown {
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'number') return value + 7;
  if (typeof value === 'string') return `${value}-leak`;
  if (Array.isArray(value)) return ['leak'];
  if (value !== null && typeof value === 'object') return { ...(value as object), leak: true };
  return 'leak'; // null
}

/**
 * Drive the 'disclosive' scope through its only real entry point: an adopt on a
 * browser nothing has stamped, which is what every existing install presents on
 * its first load after this ships.
 */
function adoptUnstamped(userId: string) {
  localStorage.removeItem(LOCAL_STATE_OWNER_KEY);
  return adoptLocalState(userId);
}

beforeEach(() => {
  localStorage.clear();
  // Force every persist blob back onto disk from the store's own defaults, so
  // a test that reads one is never reading another test's leftovers.
  clearUserScopedLocalState();
});

/** Text user A wrote into the AI instructions field — the disclosive sentinel. */
const A_PROMPT = 'A private prompt about A';

describe('the AI settings — dsul-ai-settings', () => {
  it('are gone from memory and from disk after the user changes', () => {
    useAISettingsStore.setState({
      chatTarget: 'openclaw',
      assistantName: "A's assistant",
      systemPrompt: A_PROMPT,
      legacyNotice: true,
    });
    expect(persistedState('dsul-ai-settings').systemPrompt).toBe(A_PROMPT);

    clearUserScopedLocalState();

    expect(useAISettingsStore.getState().systemPrompt).toBe('');
    expect(useAISettingsStore.getState().chatTarget).toBe('model');
    expect(persistedState('dsul-ai-settings')).toEqual({
      chatTarget: 'model',
      assistantName: 'Beacon',
      systemPrompt: '',
      legacyNotice: false,
    });
    // And nothing anywhere in localStorage still holds the string.
    expect(JSON.stringify(localStorage)).not.toContain(A_PROMPT);
  });

  it('hold no credential at all — the key lives server-side now', () => {
    expect(Object.keys(persistedState('dsul-ai-settings')).sort()).toEqual([
      'assistantName',
      'chatTarget',
      'legacyNotice',
      'systemPrompt',
    ]);
  });

  it('do not survive a DIFFERENT user signing in', () => {
    adoptLocalState(USER_A);
    useAISettingsStore.setState({ systemPrompt: A_PROMPT, chatTarget: 'openclaw' });

    expect(adoptLocalState(USER_B)).toBe(true);

    expect(useAISettingsStore.getState().systemPrompt).toBe('');
    expect(useAISettingsStore.getState().chatTarget).toBe('model');
    expect(localStateOwner()).toBe(USER_B);
  });

  it('DO survive the same user signing in again', () => {
    adoptLocalState(USER_A);
    useAISettingsStore.setState({ systemPrompt: A_PROMPT, chatTarget: 'openclaw' });

    // Supabase re-emits SIGNED_IN on every hidden→visible transition. A clear
    // on one of those would throw away what the user set this session.
    expect(adoptLocalState(USER_A)).toBe(false);

    expect(useAISettingsStore.getState().systemPrompt).toBe(A_PROMPT);
    expect(useAISettingsStore.getState().chatTarget).toBe('openclaw');
  });

  it('are cleared even on an UNSTAMPED browser — text the user wrote is disclosive', () => {
    useAISettingsStore.setState({ systemPrompt: A_PROMPT });

    expect(adoptUnstamped(USER_A)).toBe(true);

    expect(useAISettingsStore.getState().systemPrompt).toBe('');
  });
});

describe('chat conversations', () => {
  it('drops every conversation held in memory, the views and drafts over them, and the old transcripts on disk', () => {
    // In memory: a conversation, its History row, the view showing it and a
    // half-typed reply. Nothing of it is on disk any more.
    const id = 'c0ffee00-0000-4000-8000-000000000001';
    useConversationsStore.setState((s) => ({
      ownerId: USER_A,
      threads: {
        ...s.threads,
        [id]: {
          id,
          itemId: null,
          draftTitle: null,
          saved: true,
          messages: [],
          load: 'loaded',
          hasEarlier: false,
          streaming: false,
          typing: false,
          fetchedAt: 1,
        },
      },
      summaries: {
        ...s.summaries,
        [id]: {
          id,
          itemId: null,
          title: 'A private question',
          renamed: false,
          starred: false,
          answerer: 'model',
          openclawSeen: false,
          changes: { added: 0, steps: 0, moved: 0, changed: 0 },
          messageCount: 2,
          lastMessageAt: '2026-10-02T09:00:00.000Z',
          createdAt: '2026-10-02T09:00:00.000Z',
        },
      },
      itemIndex: { 'item-1': id },
    }));
    useRailStore.getState().push('desktop', { kind: 'conversation', id });
    useRailStore.getState().setDraft(`conv:${id}`, 'and another private thing');
    const generation = useConversationsStore.getState().generation;
    // On disk: the pre-2a transcripts a browser may still hold, the global one
    // and every item thread's, which the old store wrote verbatim.
    localStorage.setItem(
      'dsul-chat-history',
      JSON.stringify({ messages: [{ role: 'user', content: 'A private question' }], savedAt: Date.now() })
    );
    localStorage.setItem(
      'dsul-item-chat-item-1',
      JSON.stringify({ messages: [{ role: 'assistant', content: 'about item 1' }], savedAt: Date.now() })
    );
    localStorage.setItem(
      'dsul-item-chat-item-2',
      JSON.stringify({ messages: [{ role: 'user', content: 'about item 2' }], savedAt: Date.now() })
    );

    clearUserScopedLocalState();

    expect(localStorage.getItem('dsul-chat-history')).toBeNull();
    expect(localStorage.getItem('dsul-item-chat-item-1')).toBeNull();
    expect(localStorage.getItem('dsul-item-chat-item-2')).toBeNull();
    const after = useConversationsStore.getState();
    expect(after.threads).toEqual({});
    expect(after.summaries).toEqual({});
    expect(after.itemIndex).toEqual({});
    expect(after.ownerId).toBeNull();
    // A save still queued under the last account is dropped by this, not sent.
    expect(after.generation).toBe(generation + 1);
    expect(useRailStore.getState().stacks).toEqual({ desktop: [], phone: [] });
    expect(useRailStore.getState().drafts).toEqual({});
  });
});

describe('the sweep grace map', () => {
  it('drops the previous account row ids', () => {
    recordReleased(['item-of-user-a'], '2026-08-26');
    expect(releasedOn('item-of-user-a')).toBe('2026-08-26');

    clearUserScopedLocalState();

    expect(releasedOn('item-of-user-a')).toBeUndefined();
  });
});

/**
 * The planner snapshot is IndexedDB, which jsdom does not have — so what this
 * file can see is the clear's SYNCHRONOUS half, the epoch bump that drops every
 * read, prefetch and write already in flight. That half is the one that has to
 * hold: the async IDB clear can be aborted by sign-out's hard navigation. The
 * disk half is pinned in planner-snapshot.test.ts.
 */
describe('the planner snapshot', () => {
  it('is in RAW_CLEARERS: a sign-out and an account switch both bump its epoch', () => {
    adoptLocalState(USER_A);

    let before = getSnapshotEpoch();
    clearUserScopedLocalState();
    expect(getSnapshotEpoch()).toBeGreaterThan(before);

    adoptLocalState(USER_A);
    before = getSnapshotEpoch();
    expect(adoptLocalState(USER_B)).toBe(true);
    expect(getSnapshotEpoch()).toBeGreaterThan(before);
  });

  it('is left alone when the same user signs in again', () => {
    adoptLocalState(USER_A);
    const before = getSnapshotEpoch();
    expect(adoptLocalState(USER_A)).toBe(false);
    expect(getSnapshotEpoch()).toBe(before);
  });

  it('is dropped on an unstamped browser — every title and note is disclosive', () => {
    const before = getSnapshotEpoch();
    adoptUnstamped(USER_A);
    expect(getSnapshotEpoch()).toBeGreaterThan(before);
  });
});

/**
 * Notes on an item's timeline (lib/item-notes-store.ts) are a memory-only
 * cache of the account's own writing; their clear empties it and bumps an
 * epoch that drops a read still on its way.
 */
describe('the item notes store', () => {
  it('is in RAW_CLEARERS: a sign-out and an account switch both bump its epoch', () => {
    adoptLocalState(USER_A);

    useItemNotesStore.setState({ available: true, byItem: { i1: { status: 'ready', notes: [] } } });
    let before = getItemNotesEpoch();
    clearUserScopedLocalState();
    expect(getItemNotesEpoch()).toBeGreaterThan(before);
    expect(useItemNotesStore.getState().byItem).toEqual({});

    adoptLocalState(USER_A);
    before = getItemNotesEpoch();
    expect(adoptLocalState(USER_B)).toBe(true);
    expect(getItemNotesEpoch()).toBeGreaterThan(before);
  });
});

/**
 * Atlas's memory-only UI state is keyed by container ids and remembers that the
 * map was fitted; the next account's first Atlas must fit to its own cards.
 */
describe('the Atlas UI store', () => {
  it('is in RAW_CLEARERS: a sign-out and an account switch both reset it', () => {
    adoptLocalState(USER_A);
    const dirty = () =>
      useAtlasUiStore.setState({ fitted: true, camera: { x: 40, y: 9, z: 0.5 }, seeded: { 'project:p1': { x: 0, y: 0 } } });

    dirty();
    clearUserScopedLocalState();
    expect(useAtlasUiStore.getState().fitted).toBe(false);
    expect(useAtlasUiStore.getState().seeded).toEqual({});

    adoptLocalState(USER_A);
    dirty();
    expect(adoptLocalState(USER_B)).toBe(true);
    expect(useAtlasUiStore.getState().fitted).toBe(false);
    expect(useAtlasUiStore.getState().camera).toEqual({ x: 0, y: 0, z: 1 });
  });
});

/**
 * Atlas's activity cache (PR2) holds the account's item ids and when each was
 * last touched: memory only, cleared with the account.
 */
describe('the Atlas activity cache', () => {
  it('is in RAW_CLEARERS: a sign-out and an account switch both forget it', () => {
    const value = { touches: new Map([['i1', '2026-03-01T10:00:00Z']]), eventsOk: true };
    adoptLocalState(USER_A);
    rememberTouches(['i1'], value);
    expect(cachedTouches(['i1'])).toBe(value);
    clearUserScopedLocalState();
    expect(cachedTouches(['i1'])).toBeNull();

    adoptLocalState(USER_A);
    rememberTouches(['i1'], value);
    expect(adoptLocalState(USER_B)).toBe(true);
    expect(cachedTouches(['i1'])).toBeNull();
  });

  it("resets Atlas's two filters with the other view prefs on sign-out", () => {
    useViewStore.setState({ atlasHideFinished: true, atlasHideResting: true });
    adoptLocalState(USER_A);
    clearUserScopedLocalState();
    expect(useViewStore.getState().atlasHideFinished).toBe(false);
    expect(useViewStore.getState().atlasHideResting).toBe(false);
  });
});

/**
 * Atlas's per-device places (the fallback until migration 087 is applied) are
 * keyed by the account's container ids: disclosive, so a raw clearer.
 */
describe('the Atlas per-device places', () => {
  it('is in RAW_CLEARERS: a sign-out and an account switch both remove the blob', () => {
    const place = { kind: 'project' as const, id: 'p1', x: 10, y: 20, band: null };
    adoptLocalState(USER_A);
    writeLocalPlaces(USER_A, [place]);
    expect(readLocalPlaces(USER_A)).toHaveLength(1);
    clearUserScopedLocalState();
    expect(localStorage.getItem(ATLAS_LOCAL_KEY)).toBeNull();

    adoptLocalState(USER_A);
    writeLocalPlaces(USER_A, [place]);
    expect(adoptLocalState(USER_B)).toBe(true);
    expect(localStorage.getItem(ATLAS_LOCAL_KEY)).toBeNull();
    expect(readLocalPlaces(USER_B)).toEqual([]);
  });
});

describe("the last account's user themes", () => {
  it('drop a device pick naming one, and keep a built-in pick', () => {
    useLookStore.setState({ light: 'u-aaaaaaaa', dark: 'terminal' });
    localStorage.setItem(LOOK_STORAGE_KEYS.light, 'u-aaaaaaaa');
    localStorage.setItem(LOOK_STORAGE_KEYS.dark, 'terminal');

    clearUserScopedLocalState();

    expect(useLookStore.getState().light).toBe(DEFAULT_LIGHT_LOOK);
    expect(localStorage.getItem(LOOK_STORAGE_KEYS.light)).toBeNull();
    expect(useLookStore.getState().dark).toBe('terminal');
    expect(localStorage.getItem(LOOK_STORAGE_KEYS.dark)).toBe('terminal');
  });
});

describe('the ownership stamp', () => {
  it('never outlives a session', () => {
    adoptLocalState(USER_A);
    expect(localStateOwner()).toBe(USER_A);

    clearUserScopedLocalState();

    expect(localStateOwner()).toBeNull();
  });

  it('reads as unowned when storage throws, so the fail direction is clearing', () => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('private mode');
    };
    try {
      expect(localStateOwner()).toBeNull();
    } finally {
      Storage.prototype.getItem = getItem;
    }
  });
});

describe('hostile storage cannot take the clear — or the boot — down with it', () => {
  it('runs every clearer even when persisting throws, and does not rethrow', () => {
    useAISettingsStore.setState({ systemPrompt: A_PROMPT });
    useViewStore.setState({
      canvasFilters: { ...useViewStore.getState().canvasFilters, containers: ['project:A Private'] },
    });
    useCommandUsageStore.setState({ usage: { 'create.task': { count: 4, lastUsed: 1 } } });

    // zustand's persist calls storage.setItem UNWRAPPED, so this throw comes
    // straight back out of the first store's set(). In a bare loop it would
    // abort the seven stores after it, every raw clearer and the stamp write.
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    try {
      expect(() => clearUserScopedLocalState()).not.toThrow();
    } finally {
      Storage.prototype.setItem = setItem;
    }

    // In-memory state is the part that still can be fixed, and every store past
    // the first one got its turn.
    expect(useAISettingsStore.getState().systemPrompt).toBe('');
    expect(useViewStore.getState().canvasFilters.containers).toEqual([]);
    expect(useCommandUsageStore.getState().usage).toEqual({});
  });
});

/** A question kept from `?` as `uid` (the gate's account, which is whom keepQuestion asks). */
function keepAs(uid: string, text: string) {
  const before = useAIConnectionStore.getState().hydratedUserId;
  useAIConnectionStore.setState({ hydratedUserId: uid });
  try {
    expect(keepQuestion(text)).toBe(true);
  } finally {
    useAIConnectionStore.setState({ hydratedUserId: before });
  }
  expect(readKept(uid)?.text).toBe(text);
}

describe('another tab adopting a new user (case 5)', () => {
  afterEach(() => clearKeptQuestionState());

  /** What the browser delivers to every tab EXCEPT the one that wrote. */
  function siblingTabStamped(userId: string | null) {
    localStorage.setItem(LOCAL_STATE_OWNER_KEY, userId ?? '');
    window.dispatchEvent(
      new StorageEvent('storage', { key: LOCAL_STATE_OWNER_KEY, newValue: userId })
    );
  }

  it('clears this tab, which the stamp comparison alone can never do', () => {
    adoptLocalState(USER_A);
    useAISettingsStore.setState({ systemPrompt: A_PROMPT });
    keepAs(USER_A, 'A private question');

    siblingTabStamped(USER_B);

    // A's kept question, in sessionStorage and in the memory mirror alike.
    expect(sessionStorage.getItem(ASK_PENDING_KEY)).toBeNull();
    expect(readKept(USER_A)).toBeNull();

    // The whole hazard: this tab's own adopt now returns false, because the
    // stamp already says USER_B. If the listener had not cleared, the next
    // set() anywhere would write A's blob back under B's stamp — permanently,
    // since adopt would never fire again.
    expect(useAISettingsStore.getState().systemPrompt).toBe('');
    expect(adoptLocalState(USER_B)).toBe(false);
    useAISettingsStore.setState({ chatTarget: 'openclaw' });
    expect(persistedState('dsul-ai-settings').systemPrompt).toBe('');
  });

  it('ignores storage events for every other key', () => {
    adoptLocalState(USER_A);
    useAISettingsStore.setState({ systemPrompt: A_PROMPT });

    window.dispatchEvent(
      new StorageEvent('storage', { key: 'dsul-view', newValue: '{"state":{}}' })
    );

    expect(useAISettingsStore.getState().systemPrompt).toBe(A_PROMPT);
  });
});

describe('what a user change deliberately keeps', () => {
  it('keeps the sidebar width and chrome — a property of the monitor, not the account', () => {
    useSidebarStore.setState({
      leftSidebarWidth: 640,
      leftSidebarOpen: false,
      askOpen: false,
      leftSidebarHoverEnabled: true,
    });

    clearUserScopedLocalState();

    const sidebar = useSidebarStore.getState();
    expect(sidebar.leftSidebarWidth).toBe(640);
    expect(sidebar.leftSidebarOpen).toBe(false);
    // Whether Ask rests open is chrome too: a closed rail stays closed.
    expect(sidebar.askOpen).toBe(false);
    // The one field that IS an account preference (it round-trips through
    // saveSettings) goes back to its default on a known change of user.
    expect(sidebar.leftSidebarHoverEnabled).toBe(false);
    expect(sidebar.leftSidebarWidth).not.toBe(SIDEBAR_DEFAULT_WIDTH);
  });

  it("keeps view-store's adoptedLegacy — a marker about this browser, not a preference", () => {
    useViewStore.setState({ adoptedLegacy: true, scope: 'week' });

    clearUserScopedLocalState();

    // Resetting it would re-run adoptLegacyViewPrefs against a store that has
    // just been cleared, and would invalidate the e2e fixture whose entire job
    // is to hold this flag true.
    expect(useViewStore.getState().adoptedLegacy).toBe(true);
    expect(useViewStore.getState().scope).toBe('day');
  });
});

describe("morning-store's sweep stamps are pruned, not kept and not dropped", () => {
  it('keeps the incoming account and evicts the roster of everyone else', () => {
    useMorningStore.getState().setAutoAgeLastRunDate(USER_A, '2026-08-26');
    useMorningStore.getState().setAutoAgeLastRunDate(USER_B, '2026-08-26');
    useMorningStore.getState().setAutoAgeLastRunDate('3f7c1b2e-old-account', '2026-08-26');

    adoptLocalState(USER_B);

    const map = useMorningStore.getState().morningAutoAgeLastRunByUser;
    // The stated benefit survives: sign back in the same day, no re-sweep.
    expect(map).toEqual({ [USER_B]: '2026-08-26' });
    // The values were never the problem. The KEYS are Supabase user ids, and
    // unpruned they accumulate a roster of everyone who has used this machine.
    expect(JSON.stringify(localStorage)).not.toContain('3f7c1b2e-old-account');
    expect(JSON.stringify(localStorage)).not.toContain(USER_A);
  });

  it('empties the map entirely on a sign-out, which has no incoming account', () => {
    useMorningStore.getState().setAutoAgeLastRunDate(USER_A, '2026-08-26');

    clearUserScopedLocalState();

    expect(useMorningStore.getState().morningAutoAgeLastRunByUser).toEqual({});
  });

  it('drops the receipts, which carry row titles however they are keyed', () => {
    useMorningStore.getState().setAutoAgeReceipt(USER_A, {
      date: '2026-08-26',
      items: [{ id: 'i1', title: "A's private task title", isScheduled: true }],
    });

    adoptLocalState(USER_B);

    expect(useMorningStore.getState().morningAutoAgeReceiptByUser).toEqual({});
    expect(JSON.stringify(localStorage)).not.toContain("A's private task title");
  });
});

describe('an unstamped browser drops the disclosive and spares the inert', () => {
  it('takes the AI instructions, the filters, the transcripts and the ranking', () => {
    useAISettingsStore.setState({ chatTarget: 'openclaw', systemPrompt: 'A wrote this' });
    useViewStore.setState({
      canvasFilters: { ...useViewStore.getState().canvasFilters, containers: ['project:A Private'] },
    });
    useCommandUsageStore.setState({ usage: { 'create.task': { count: 9, lastUsed: 1 } } });
    useMorningStore.setState({ morningCheckTime: '05:15' });
    localStorage.setItem('dsul-eod-store', JSON.stringify({ state: { lastEodReviewDate: '2026-08-25' }, version: 0 }));
    localStorage.setItem(
      'dsul-chat-history',
      JSON.stringify({ messages: [{ role: 'user', content: 'private' }], savedAt: Date.now() })
    );
    recordReleased(['item-of-user-a'], '2026-08-26');

    adoptUnstamped(USER_B);

    expect(useAISettingsStore.getState().chatTarget).toBe('model');
    expect(useAISettingsStore.getState().systemPrompt).toBe('');
    expect(useViewStore.getState().canvasFilters.containers).toEqual([]);
    expect(useCommandUsageStore.getState().usage).toEqual({});
    expect(useMorningStore.getState().morningCheckTime).toBe('08:00');
    // The retired review's blob, left by an older build, goes too.
    expect(localStorage.getItem('dsul-eod-store')).toBeNull();
    expect(localStorage.getItem('dsul-chat-history')).toBeNull();
    expect(releasedOn('item-of-user-a')).toBeUndefined();
  });

  it('spares what could not describe anyone — and has no server copy to restore it', () => {
    // Neither dsul-view nor dsul-keyboard-shortcuts calls saveSettings, so
    // a blanket clear here is permanent loss for every existing install, on the
    // one load where all we know is that nobody has stamped this browser yet.
    useViewStore.setState({
      layout: 'schedule',
      bucketStyle: 'tray',
      typeMode: 'serif',
      collapsedBuckets: ['morning'],
      weekDaysVisible: 5,
    });
    useKeyboardShortcutsStore.setState({ overrides: { 'nav.today': ['ctrl', 'j'] } });
    usePlannerStore.setState({ compactMode: true, timeFormat: '24h', showPausedOnGrid: true });
    useSidebarStore.setState({ leftSidebarHoverEnabled: true });

    adoptUnstamped(USER_B);

    const view = useViewStore.getState();
    expect(view.layout).toBe('schedule');
    expect(view.bucketStyle).toBe('tray');
    expect(view.typeMode).toBe('serif');
    expect(view.collapsedBuckets).toEqual(['morning']);
    expect(view.weekDaysVisible).toBe(5);
    expect(useKeyboardShortcutsStore.getState().overrides).toEqual({ 'nav.today': ['ctrl', 'j'] });
    expect(usePlannerStore.getState().compactMode).toBe(true);
    expect(usePlannerStore.getState().timeFormat).toBe('24h');
    expect(usePlannerStore.getState().showPausedOnGrid).toBe(true);
    expect(useSidebarStore.getState().leftSidebarHoverEnabled).toBe(true);
  });

  it('takes the inert too once we KNOW the user changed', () => {
    adoptLocalState(USER_A);
    useViewStore.setState({ layout: 'schedule', bucketStyle: 'tray' });
    useKeyboardShortcutsStore.setState({ overrides: { 'nav.today': ['ctrl', 'j'] } });
    usePlannerStore.setState({ compactMode: true });

    adoptLocalState(USER_B);

    expect(useViewStore.getState().layout).toBe('buckets');
    expect(useViewStore.getState().bucketStyle).toBe('spine');
    expect(useKeyboardShortcutsStore.getState().overrides).toEqual({});
    expect(usePlannerStore.getState().compactMode).toBe(false);
  });
});

describe('the account-owned slice of every registered store', () => {
  it.each(PERSISTED_USER_STORES.map((s) => [s.key, s] as const))(
    '%s — each persisted field is cleared, kept or spared exactly as declared',
    (key, entry) => {
      const store = STORES[key];
      expect(store, `no store mapped for registry key ${key}`).toBeDefined();

      const defaults = persistedState(key);
      const fields = Object.keys(defaults);
      expect(fields.length, `${key} persists nothing`).toBeGreaterThan(0);

      const dirt: Record<string, unknown> = {};
      for (const field of fields) dirt[field] = dirtied(defaults[field]);

      const dirty = () => {
        store.setState(dirt);
        // Sanity: the dirtying actually reached disk, so a green result below
        // cannot mean "nothing ever changed".
        expect(persistedState(key)).not.toEqual(defaults);
      };

      // ── scope 'disclosive': an unstamped browser ────────────────────────
      dirty();
      adoptUnstamped(USER_B);
      let after = persistedState(key);
      for (const field of fields) {
        const spared = entry.keeps.includes(field) || entry.inert.includes(field);
        expect(
          after[field],
          spared
            ? `${key}.${field} is declared keep/inert but an unstamped adopt cleared it`
            : `${key}.${field} is disclosive but survived an unstamped adopt`
        ).toEqual(spared ? dirt[field] : defaults[field]);
      }

      // ── scope 'all': a known change of user ─────────────────────────────
      dirty();
      clearUserScopedLocalState();
      after = persistedState(key);
      for (const field of fields) {
        expect(
          after[field],
          entry.keeps.includes(field)
            ? `${key}.${field} is declared a keep but was cleared`
            : `${key}.${field} survived a change of user`
        ).toEqual(entry.keeps.includes(field) ? dirt[field] : defaults[field]);
      }
    }
  );
});

/**
 * The e2e fixture, checked against the real thing without running Playwright.
 *
 * tests/e2e/global-setup.ts hands every spec a browser that is signed in AND
 * carries seeded view prefs. Until the stamp was added to that list the two
 * halves disagreed: the cookie said "this account", the prefs said nothing at
 * all, and `adoptLocalState` correctly read an unattributed browser and cleared
 * what it could before the first assertion ran.
 *
 * The invariant is not "the stamp key is present" but "the fixture provokes NO
 * clear", so that is what this asserts — by replaying the fixture into jsdom and
 * driving the real adopt. A future edit that seeds prefs without the stamp, or
 * stamps the wrong id, fails here in three seconds instead of in a 1.4-hour
 * Playwright run.
 */
describe('the e2e fixture arrives owned, not orphaned', () => {
  const FIXTURE_USER = '00000000-0000-4000-8000-000000000001';

  /** Replay the fixture's localStorage the way a browser context would. */
  function applyFixture() {
    localStorage.clear();
    for (const { name, value } of seededLocalStorage(FIXTURE_USER)) {
      localStorage.setItem(name, value);
    }
  }

  it('carries the stamp under the key lib/local-state actually reads', () => {
    const stamp = seededLocalStorage(FIXTURE_USER).find(
      (e) => e.name === LOCAL_STATE_OWNER_KEY
    );
    expect(stamp?.value).toBe(FIXTURE_USER);
  });

  it('provokes no clear when the seeded account signs in', () => {
    applyFixture();
    // The fixture's own view seed, as global-setup writes it.
    const seededView = JSON.parse(localStorage.getItem('dsul-view')!);

    expect(adoptLocalState(FIXTURE_USER)).toBe(false);

    // Byte-identical: not merely "the fields survived", but "nothing ran".
    expect(JSON.parse(localStorage.getItem('dsul-view')!)).toEqual(seededView);
    expect(seededView.state.adoptedLegacy).toBe(true);
  });

  it('still clears for a DIFFERENT account, which is the point of stamping it', () => {
    applyFixture();

    expect(adoptLocalState(USER_B)).toBe(true);
    expect(localStateOwner()).toBe(USER_B);
  });
});

/**
 * The two scans below are the reason this fix is one place rather than eight.
 *
 * The registry is a hand-kept list, and a hand-kept list of stores goes stale
 * the first time someone adds a ninth. These read the source off disk and fail
 * on a persisted store or a browser-storage writer that nothing has been told
 * about, which is the only way to catch the store that has not been written
 * yet.
 *
 * They walk `lib/`, `hooks/`, `components/` and `app/`, and they collect `.tsx`
 * as well as `.ts` — an earlier version looked only at `lib/**\/*.ts` and could
 * be walked straight past by putting a store in a component file.
 */
describe('nothing persists per-user state outside the registry', () => {
  const roots = ['lib', 'hooks', 'components', 'app'].map((d) =>
    path.resolve(__dirname, '../..', d)
  );

  /** [repo-relative path, source] for every .ts/.tsx file under the roots. */
  function sources(): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    const walk = (dir: string, prefix: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = `${prefix}/${entry.name}`;
        if (entry.isDirectory()) walk(full, rel);
        else if (/\.tsx?$/.test(entry.name)) out.push([rel, readFileSync(full, 'utf8')]);
      }
    };
    for (const root of roots) walk(root, path.basename(root));
    return out;
  }

  /**
   * Lines that are prose, not code.
   *
   * Four stores explain in their own docstrings why they are "Not persist()ed",
   * so a pattern that cannot tell a comment from a call counts them and the
   * scan asserts nothing. Skipping comment lines lets the pattern itself stay
   * loose enough to catch `create<X>()(persist(` on a single line.
   */
  const isComment = (line: string) => /^\s*(\/\/|\/\*|\*)/.test(line);

  function filesMatching(pattern: RegExp): string[] {
    return sources()
      .filter(([, src]) => src.split('\n').some((l) => !isComment(l) && pattern.test(l)))
      .map(([file]) => file)
      .sort();
  }

  /** Every file that calls zustand's persist(), and the registry key it owns. */
  const PERSISTED_STORE_FILES: Record<string, string> = {
    'lib/ai-settings-store.ts': 'dsul-ai-settings',
    'lib/command-usage-store.ts': 'dsul-command-usage',
    'lib/keyboard-shortcuts-store.ts': 'dsul-keyboard-shortcuts',
    'lib/morning-store.ts': 'dsul-morning-store',
    'lib/planner-store.ts': 'planner-storage',
    'lib/sidebar-store.ts': 'dsul-sidebar-settings',
    'lib/view-store.ts': 'dsul-view',
  };

  it('every persist() in the app belongs to a registered store', () => {
    expect(filesMatching(/\bpersist\(/)).toEqual(Object.keys(PERSISTED_STORE_FILES).sort());
    expect(Object.values(PERSISTED_STORE_FILES).sort()).toEqual(
      PERSISTED_USER_STORES.map((s) => s.key).sort()
    );
    expect(Object.keys(STORES).sort()).toEqual(PERSISTED_USER_STORES.map((s) => s.key).sort());
  });

  it('and so does every file that so much as imports the middleware', () => {
    // The call-site pattern above is blind to `import { persist as keep }`.
    // The IMPORT is not: nothing can reach zustand's persist without naming the
    // module it comes from, whatever it calls the binding afterwards. Same
    // expected set, arrived at by a route an alias cannot leave.
    expect(filesMatching(/from '"?zustand\/middleware/)).toEqual(
      Object.keys(PERSISTED_STORE_FILES).sort()
    );
  });

  it('every browser-storage writer in the app is accounted for', () => {
    // `\bsetItem\(` rather than `localStorage.setItem(`: it also catches an
    // aliased handle (`const store = window.localStorage; store.setItem(…)`)
    // and sessionStorage, which the narrower pattern walked straight past.
    //
    // An eleventh entry here means per-user state with nothing clearing it.
    expect(filesMatching(/\bsetItem\(/)).toEqual([
      // The ownership stamp itself.
      'lib/local-state.ts',
      // Per-user, disclosive, cleared by clearReleased. A bare map, likewise
      // unwalkable by the audit. Own test in this file.
      'lib/sweep-grace.ts',
      // The pre-paint script's one-shot ?reset-theme flag (sessionStorage) —
      // consumed by supabase-provider on the very next hydrate, and it says
      // nothing about anyone.
      'app/layout.tsx',
      // `dsul-settings-advanced:<pane>`, sessionStorage: whether one settings
      // pane's advanced disclosure is folded open. Scoped to the tab and dies
      // with it, a boolean per pane, and inert by the classification in
      // lib/local-state.ts — so it is not in the registry, deliberately.
      'components/settings/settings-shell.tsx',
      // `dsul-settings-extensions-off-open`: whether the rail's list of
      // extensions shows the ones that are off. One boolean, per device on
      // purpose, and says nothing about anyone — which extensions are on is
      // server state, not this.
      'components/settings/extension-rail-list.tsx',
      // The palette mirror the pre-paint script reads. Presentation, explicitly
      // out of scope — see the theme/palette note in lib/local-state.ts.
      'components/providers/supabase-provider.tsx',
      // `dsul.wordmark.nextFlavor`: which hover flavor the logo shows next.
      // One small integer, per device on purpose, and says nothing about anyone.
      'lib/wordmark-flavors.ts',
      // `dsul-no-session-bounce`, sessionStorage: when this tab last left a
      // page with no session for /login, and a random id for the page load
      // that did it. The loop guard's whole state; it dies with the tab and is
      // written only when nobody is signed in, so there is no one to clear it for.
      'lib/signed-out-redirect.ts',
      // `dsul-boot-retry`, sessionStorage: when this tab last reloaded a page that
      // could not start. A time and nothing else; it dies with the tab.
      'lib/boot-recovery.ts',
      // `dsul-account-deleted`, sessionStorage: a deletion's outcome (Apple's
      // revocation word and a boolean) for /login to say once. Written only once
      // the account is gone, read and removed by /login, and it dies with the
      // tab, so there is no account left to clear it for.
      'lib/account-client.ts',
      // the per-tab crash marker (sessionStorage, '1'): tab-scoped and says nothing about anyone
      'lib/planner-snapshot.ts',
      // `dsul.backgroundPrep.v1.<userId>`: background prep's daily count and,
      // per item id, a hash of what it was last asked about as. Keyed by the
      // account, so nobody else reads it, and it holds no word anyone wrote.
      'hooks/use-background-prep.ts',
      // `dsul-user-themes`: the account's own themes, printed, for the pre-paint
      // script. Per user, so clearUserThemeCache is in RAW_CLEARERS.
      'lib/user-themes/store.ts',
      // Two writers. `dsul-ask-pending`, sessionStorage: a question kept from
      // `?` while nothing answered, text the user wrote, so
      // clearKeptQuestionState is in RAW_CLEARERS (the other-tab block above
      // checks it). `dsul-ask-claimed`, localStorage: at most eight random ids
      // of questions already asked or cleared, so a duplicated tab never asks
      // one again. Nothing about anyone, so nothing clears it.
      'lib/ask-pending.ts',
      // `dsul-device-id`: this browser's id in the device registry (migration
      // 065), made once and never cleared. A property of the browser, like the
      // sidebar width: it says nothing about who is signed in, and the
      // registry's token rule, not this id, decides whose device it is.
      'lib/devices/web-client.ts',
      // `dsul.sounds.volume`: the Sounds extension's level on this device, one
      // number from 0 to 100. Per device on purpose (the pack and switches are
      // the account's), and it says nothing about anyone.
      'lib/sounds/volume.ts',
      // `dsul-day-done-played`: the last date this browser played the day done
      // aurora, so it plays once a day. One date, nothing about anyone; the
      // next account's first finished day simply plays (a new date) or, on the
      // same date, shows only the chip.
      'lib/day-done-moment.ts',
      // `dsul-atlas-places`: Atlas's per-device places, `{userId, places}`, the
      // fallback until migration 087 is applied. Keyed by the account's
      // container ids, so clearAtlasLocalState is in RAW_CLEARERS (own test
      // above), and another owner's blob reads as empty.
      'lib/atlas-positions.ts',
      // `dsul-away-kept` and `dsul-settings-kept`: the trips and the settings
      // row as last read, `{userId, …}`, for opening with no network. Both are
      // in RAW_CLEARERS, and another owner's reads as nothing.
      'lib/away-store.ts',
      'lib/settings-kept.ts',
      // `dsul.phone.visits` (localStorage) and `dsul.phone.visit-counted`
      // (sessionStorage): how many browser sessions this device has opened the
      // phone layout in, for the home-screen hint's third visit. One count per
      // device on purpose, and it says nothing about anyone.
      'lib/phone-web.ts',
      // `dsul-offline-reloaded` (sessionStorage): when this tab last reloaded
      // itself after another took its sign-in lock. One time, nothing about anyone.
      'hooks/use-back-online.ts',
      // `dsul-item-move-names`: how many item pages this phone has opened with
      // the moves' names showing (it stops at three). One small integer, per
      // device on purpose, and says nothing about anyone.
      'components/mobile/item-foot.tsx',
      // `dsul.kbtrace` ('1'): whether this browser shows the phone keyboard
      // trace (Kirby, 2026-12-31, finding Ask's tap shake). A switch, per
      // device on purpose, nothing about anyone; temporary, it goes with the
      // trace.
      'components/mobile/kb-trace.tsx',
      // `dsul.kbtry` ('1'..'4'): which attribute trial this browser's Ask box
      // wears (Kirby, 2026-12-31, the tap shake). A switch, per device on
      // purpose, nothing about anyone; temporary.
      'lib/kb-try.ts',
    ].sort());
  });

  it('every IndexedDB database in the app is accounted for', () => {
    // IndexedDB is invisible to every scan above. The planner snapshot is
    // wholly disclosive and the OpenClaw chat pairing is a credential; both are
    // cleared through RAW_CLEARERS. The unsaved changes are keyed by account and
    // read for no other: a session that ends by itself must NOT clear them (they
    // are the only copy), a sign-out on purpose asks and then does
    // (lib/sign-out.ts). Another entry here is per-user state that nothing has
    // been told to clear.
    expect(filesMatching(/\bindexedDB\.(open|deleteDatabase)\(/)).toEqual([
      'lib/openclaw-browser/device-store.ts',
      'lib/planner-snapshot.ts',
      'lib/unsaved-disk.ts',
    ]);
  });
});
