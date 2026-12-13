// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Items and containers open as pages on the phone (mobile overhaul phase 4,
 * lib/phone-pages.ts): openEditFor pushes /item/<id> and openContainer pushes
 * /<kind>/<id> through the registered router, while the phone's Ask tab keeps
 * its own push (rail-store's interceptor) and the desktop keeps its slot and
 * its rail.
 */

import {
  __resetPhonePagesForTests,
  hasPageBehind,
  notePageForward,
  notePagePop,
  openPhonePage,
  registerPhoneNavigator,
  startPageCount,
} from '@/lib/phone-pages';
import { openEditFor, useUIStore } from '@/lib/ui-store';
import { openContainer } from '@/lib/open-container';
import { useRailStore } from '@/lib/rail-store';
import { useModSheet } from '@/lib/mods/ui/sheet-store';
import type { Task } from '@/lib/planner-types';

const task = { id: 't1', title: 'Lunch with Priya', status: 'pending', isScheduled: false, order: 0 } as unknown as Task;

function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: px });
}

let push: ReturnType<typeof vi.fn<(href: string) => void>>;

beforeEach(() => {
  __resetPhonePagesForTests();
  push = vi.fn<(href: string) => void>();
  useUIStore.setState({ activeDialog: null });
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  setWidth(1024);
  useRailStore.getState().reset();
  useModSheet.getState().close();
  __resetPhonePagesForTests();
});

describe('openPhonePage', () => {
  it('declines with no router, or on a desktop-sized window', () => {
    setWidth(390);
    expect(openPhonePage('/item/t1')).toBe(false);
    registerPhoneNavigator(push);
    setWidth(1024);
    expect(openPhonePage('/item/t1')).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it('pushes on a phone, and takes the page already on screen without a push', () => {
    registerPhoneNavigator(push);
    setWidth(390);
    expect(openPhonePage('/item/t1')).toBe(true);
    expect(push).toHaveBeenCalledWith('/item/t1');
    window.history.replaceState(null, '', '/item/t1');
    expect(openPhonePage('/item/t1')).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('an unregister only clears its own router', () => {
    const off = registerPhoneNavigator(push);
    const other = vi.fn();
    registerPhoneNavigator(other);
    off();
    setWidth(390);
    expect(openPhonePage('/item/t1')).toBe(true);
    expect(other).toHaveBeenCalledWith('/item/t1');
  });
});

describe('the back key’s count', () => {
  afterEach(() => {
    delete (window as unknown as { navigation?: unknown }).navigation;
  });

  it('walks back and forward through the pages it saw', () => {
    startPageCount('/');
    expect(hasPageBehind()).toBe(false);
    notePageForward('/routine/r1');
    notePageForward('/item/h1');
    notePagePop('/routine/r1'); // Back
    expect(hasPageBehind()).toBe(true);
    notePagePop('/item/h1'); // Forward, not another Back
    expect(hasPageBehind()).toBe(true);
    notePagePop('/routine/r1');
    notePagePop('/');
    expect(hasPageBehind()).toBe(false);
  });

  it('a push after going back drops what was ahead', () => {
    startPageCount('/');
    notePageForward('/routine/r1');
    notePagePop('/');
    notePageForward('/goal/g1');
    notePagePop('/');
    expect(hasPageBehind()).toBe(false);
  });

  it('starts again from a page it never saw', () => {
    startPageCount('/item/x');
    notePagePop('/somewhere');
    expect(hasPageBehind()).toBe(false);
  });

  it('asks the Navigation API first, where there is one', () => {
    const nav = { currentEntry: { index: 3 } };
    (window as unknown as { navigation?: unknown }).navigation = nav;
    startPageCount('/item/x');
    expect(hasPageBehind()).toBe(false);
    nav.currentEntry.index = 4;
    expect(hasPageBehind()).toBe(true);
    nav.currentEntry.index = 2; // an earlier document's entry
    expect(hasPageBehind()).toBe(false);
  });
});

describe('openEditFor on the phone', () => {
  it('opens the item as its page, leaving the slot empty', () => {
    registerPhoneNavigator(push);
    setWidth(390);
    openEditFor(task, 'task');
    expect(push).toHaveBeenCalledWith('/item/t1');
    expect(useUIStore.getState().activeDialog).toBeNull();
  });

  it('pushes over the Ask tab instead while it is hosted', () => {
    registerPhoneNavigator(push);
    setWidth(390);
    const release = useRailStore.getState().hostPhoneAsk();
    try {
      openEditFor(task, 'task');
      expect(push).not.toHaveBeenCalled();
      expect(useRailStore.getState().stacks.phone.at(-1)).toMatchObject({ kind: 'item', itemId: 't1' });
    } finally {
      release();
    }
    // Released, the page door is back.
    openEditFor(task, 'task');
    expect(push).toHaveBeenCalledWith('/item/t1');
  });

  it('fills the slot on the desktop', () => {
    registerPhoneNavigator(push);
    openEditFor(task, 'task');
    expect(push).not.toHaveBeenCalled();
    expect(useUIStore.getState().activeDialog).toMatchObject({ type: 'edit-item' });
  });
});

describe('openContainer on the phone', () => {
  it('opens the container as its page and lets a mod sheet go', () => {
    registerPhoneNavigator(push);
    setWidth(390);
    useModSheet.getState().show({ modId: 'm1', panelId: 'p1' });
    openContainer({ kind: 'routine', id: 'r1' });
    expect(push).toHaveBeenCalledWith('/routine/r1');
    expect(useRailStore.getState().containerPanel).toBeNull();
    expect(useModSheet.getState().ref).toBeNull();
  });

  it('opens the rail on the desktop', () => {
    registerPhoneNavigator(push);
    openContainer({ kind: 'goal', id: 'g1' });
    expect(push).not.toHaveBeenCalled();
    expect(useRailStore.getState().containerPanel).toMatchObject({ kind: 'goal', id: 'g1' });
  });
});
