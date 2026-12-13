import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import {
  HOMESCREEN_HINT_FROM_VISIT,
  NUDGE_PHONE_HOMESCREEN,
  VISITS_KEY,
  VISIT_COUNTED_KEY,
  countVisit,
  homeScreenHintShown,
  readVisits,
  safariBarUnder,
} from '@/lib/phone-web';
import { isIosBrowserTab, isIosBrowserTabHere, isStandaloneHere } from '@/lib/reminders/reach';

/**
 * Phone web in a Safari tab (mobile overhaul phase 7): the visit counter, the
 * standalone check, the home-screen hint's gate, and how far Safari's bar
 * lifts bar D and the foot keys.
 */

function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  } as Storage;
}

describe('visit counter', () => {
  it('counts once per browser session, device-locally', () => {
    const local = mem();
    let session = mem();
    expect(readVisits(local)).toBe(0);
    expect(countVisit(local, session)).toBe(1);
    // A reload in the same tab is the same visit.
    expect(countVisit(local, session)).toBe(1);
    session = mem();
    expect(countVisit(local, session)).toBe(2);
    session = mem();
    expect(countVisit(local, session)).toBe(3);
    expect(local.getItem(VISITS_KEY)).toBe('3');
    expect(session.getItem(VISIT_COUNTED_KEY)).toBe('1');
  });

  it('reads junk as zero and survives storage that throws', () => {
    const local = mem();
    local.setItem(VISITS_KEY, 'nope');
    expect(readVisits(local)).toBe(0);
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readVisits(throwing)).toBe(0);
    expect(countVisit(throwing, throwing)).toBe(0);
    expect(countVisit(null, null)).toBe(0);
    const full = mem();
    full.setItem(VISITS_KEY, '2');
    const quota = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
    expect(countVisit(full, quota)).toBe(2);
  });
});

describe('home-screen hint gate', () => {
  const yes = { iosTab: true, visits: HOMESCREEN_HINT_FROM_VISIT, tourDone: true, nudgeActive: true };

  it('shows from the third visit in an iPhone tab after the tour', () => {
    expect(HOMESCREEN_HINT_FROM_VISIT).toBe(3);
    expect(homeScreenHintShown(yes)).toBe(true);
    expect(homeScreenHintShown({ ...yes, visits: 7 })).toBe(true);
  });

  it('never before the third visit, before the tour, installed, or once dismissed', () => {
    expect(homeScreenHintShown({ ...yes, visits: 2 })).toBe(false);
    expect(homeScreenHintShown({ ...yes, tourDone: false })).toBe(false);
    expect(homeScreenHintShown({ ...yes, iosTab: false })).toBe(false);
    expect(homeScreenHintShown({ ...yes, nudgeActive: false })).toBe(false);
  });

  it('keeps its permanent dismissed-set key', () => {
    expect(NUDGE_PHONE_HOMESCREEN).toBe('phone.hint.homescreen');
  });
});

describe('standalone detection', () => {
  const realMatch = window.matchMedia;
  afterEach(() => {
    window.matchMedia = realMatch;
    delete (navigator as Navigator & { standalone?: boolean }).standalone;
    vi.restoreAllMocks();
  });

  function media(matching: string[]) {
    window.matchMedia = ((q: string) => ({ matches: matching.includes(q) }) as MediaQueryList) as typeof window.matchMedia;
  }

  it('reads the display-mode query, fullscreen too, and navigator.standalone', () => {
    media([]);
    expect(isStandaloneHere()).toBe(false);
    media(['(display-mode: standalone)']);
    expect(isStandaloneHere()).toBe(true);
    media(['(display-mode: fullscreen)']);
    expect(isStandaloneHere()).toBe(true);
    media([]);
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    expect(isStandaloneHere()).toBe(true);
  });

  it('an iPhone tab is iOS and not standalone', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15';
    expect(isIosBrowserTab(iphone, 5, false)).toBe(true);
    expect(isIosBrowserTab(iphone, 5, true)).toBe(false);
    expect(isIosBrowserTab('Mozilla/5.0 (Linux; Android 15)', 5, false)).toBe(false);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone);
    media([]);
    expect(isIosBrowserTabHere()).toBe(true);
    media(['(display-mode: standalone)']);
    expect(isIosBrowserTabHere()).toBe(false);
  });
});

describe('Safari bar lift', () => {
  const at = (surfaceBottom: number, viewportHeight: number, extra: Partial<{ viewportTop: number; scale: number }> = {}) =>
    safariBarUnder({ surfaceBottom, viewportHeight, viewportTop: 0, scale: 1, ...extra });

  it('is how much of the surface the visible area leaves out', () => {
    expect(at(874, 874)).toBe(0);
    expect(at(874, 800)).toBe(74);
    expect(at(874, 799.6)).toBe(74);
    expect(at(874, 820, { viewportTop: 10 })).toBe(44);
  });

  it('is zero for a keyboard, a pinch, or a surface that ends above the bar', () => {
    expect(at(874, 500)).toBe(0);
    expect(at(874, 700, { scale: 1.4 })).toBe(0);
    expect(at(780, 874)).toBe(0);
  });
});

describe('no haptics on the web', () => {
  it('never calls navigator.vibrate', () => {
    const root = path.resolve(__dirname, '../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'generated') continue;
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name) && /\bvibrate\s*\(/.test(readFileSync(full, 'utf8'))) hits.push(full);
      }
    };
    for (const d of ['app', 'components', 'hooks', 'lib']) walk(path.join(root, d));
    expect(hits).toEqual([]);
  });
});
