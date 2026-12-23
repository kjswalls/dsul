import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsOf, createShell, PAGE_ANSWER_MS, SHELL_CACHE_PREFIX } from '@/lib/sw/shell';

/** The page the service worker keeps for opening with no network (lib/sw/shell.ts). */

const ORIGIN = 'https://do.dsul.test';

function fakeCaches() {
  const all = new Map<string, Map<string, Response>>();
  const open = async (name: string) => {
    const box = all.get(name) ?? new Map<string, Response>();
    all.set(name, box);
    return {
      match: async (key: string) => box.get(key)?.clone(),
      put: async (key: string, res: Response) => void box.set(key, res),
    };
  };
  return {
    all,
    caches: { open, keys: async () => [...all.keys()], delete: async (n: string) => all.delete(n) } as unknown as CacheStorage,
  };
}

const page = (script: string) =>
  new Response(`<html><script src="/_next/static/chunks/${script}"></script></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
const nav = (path: string) => ({ url: `${ORIGIN}${path}` }) as Request;

let box: ReturnType<typeof fakeCaches>;
const net = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
const make = (assets = ['/_next/static/chunks/a.js']) =>
  createShell({ origin: ORIGIN, assets, detailKinds: ['item', 'goal'], detailId: '_', caches: box.caches, fetch: net as typeof fetch });

beforeEach(() => {
  box = fakeCaches();
  net.mockReset();
  net.mockImplementation(async () => page('a.js'));
});

describe('keeping', () => {
  it('keeps the planner and one page per kind, and asks once', async () => {
    const shell = make();
    await shell.keep();
    expect([...(box.all.get(shell.cacheName)?.keys() ?? [])].sort()).toEqual(['/', '/goal/_', '/item/_']);
    net.mockClear();
    await shell.keep();
    expect(net).not.toHaveBeenCalled();
  });

  it('never keeps a page of another build, a failure, or something that is not a page', async () => {
    const shell = make();
    net.mockImplementation(async (input) =>
      input === '/' ? page('newer.js') : input === '/item/_' ? new Response('no', { status: 500 }) : new Response('{}')
    );
    await shell.keep();
    expect(box.all.get(shell.cacheName)?.size ?? 0).toBe(0);
  });

  it('drops what another build kept, and only that', async () => {
    await box.caches.open(`${SHELL_CACHE_PREFIX}old`);
    await box.caches.open('serwist-precache');
    const shell = make();
    await shell.keep();
    await shell.tidy();
    expect([...box.all.keys()].sort()).toEqual([shell.cacheName, 'serwist-precache'].sort());
    await shell.tidy(true);
    expect([...box.all.keys()]).toEqual(['serwist-precache']);
  });

  it('reads the scripts a page names, with a deployment id on them or not', () => {
    expect(assetsOf('<script src="/_next/static/chunks/a.js?dpl=1"></script><link href="/_next/static/css/b.css">')).toEqual([
      '/_next/static/chunks/a.js',
      '/_next/static/css/b.css',
    ]);
  });
});

describe('answering', () => {
  it('goes to the network first, and to the kept page when there is none or it fails', async () => {
    const shell = make();
    await shell.keep();
    const live = new Response('live');
    net.mockResolvedValue(live);
    expect(await shell.answer(nav('/'))).toBe(live);
    net.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await (await shell.answer(nav('/item/abc'))).text()).toContain('a.js');
    net.mockResolvedValue(new Response('bad gateway', { status: 502 }));
    expect((await shell.answer(nav('/'))).status).toBe(200);
  });

  it('gives a slow network its time, then opens the kept page', async () => {
    const shell = make();
    await shell.keep();
    vi.useFakeTimers();
    net.mockReturnValue(new Promise(() => {}));
    let got: Response | null = null;
    void shell.answer(nav('/')).then((r) => (got = r));
    await vi.advanceTimersByTimeAsync(PAGE_ANSWER_MS - 50);
    expect(got).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(got).not.toBeNull();
    vi.useRealTimers();
  });

  it('opens the planner for a page it does not keep, and fails like the network with nothing kept', async () => {
    const shell = make();
    net.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(shell.answer(nav('/settings'))).rejects.toThrow();
    await expect(shell.answer(nav('/'))).rejects.toThrow();
    net.mockImplementation(async () => page('a.js'));
    await shell.keep();
    net.mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await shell.answer(nav('/settings/account'))).headers.get('location')).toBe(`${ORIGIN}/`);
  });

  it('leaves sign-in, the API and other sites alone', () => {
    const shell = make();
    const handles = (path: string) => shell.handles(new URL(path, ORIGIN));
    expect(['/', '/item/abc', '/settings'].map(handles)).toEqual([true, true, true]);
    expect(
      ['/login', '/auth/callback?code=1', '/api/chat', '/oauth/authorize', '/?code=1', '/welcome', '/item/a/b', 'https://x.test/'].map(handles)
    ).toEqual(Array(8).fill(false));
  });
});
