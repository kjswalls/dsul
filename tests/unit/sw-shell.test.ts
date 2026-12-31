import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsOf, createShell, KEEP_ONE_MS, MOVE_ANSWER_MS, PAGE_ANSWER_MS, PAGE_GIVE_UP_MS, SHELL_CACHE_PREFIX } from '@/lib/sw/shell';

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
/** What Next answers a move with: most scripts are named without `/_next/`. */
const payload = (script: string) =>
  new Response(`1:I[1,["1","static/chunks/${script}"],"x"]`, {
    headers: { 'Content-Type': 'text/x-component', 'x-nextjs-stale-time': '300', Vary: 'rsc', 'x-other': '1' },
  });
const isMove = (init?: RequestInit) => new Headers(init?.headers).get('RSC') === '1';
const move = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`${ORIGIN}${path}`, { method, headers: { RSC: '1', ...headers } });
const nav = (path: string) => ({ url: `${ORIGIN}${path}` }) as Request;

let box: ReturnType<typeof fakeCaches>;
const net = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
const make = (assets = ['/_next/static/chunks/a.js']) =>
  createShell({ origin: ORIGIN, assets, detailKinds: ['item', 'goal'], detailId: '_', movePages: ['/settings'], caches: box.caches, fetch: net as typeof fetch });

beforeEach(() => {
  box = fakeCaches();
  net.mockReset();
  net.mockImplementation(async (_, init) => (isMove(init) ? payload('a.js') : page('a.js')));
});

describe('keeping', () => {
  it('keeps the planner, one page per kind and what a move to each needs, and asks once', async () => {
    const shell = make();
    await shell.keep();
    expect([...(box.all.get(shell.cacheName)?.keys() ?? [])].sort()).toEqual([
      '/',
      '/?payload',
      '/goal/_',
      '/goal/_?payload',
      '/item/_',
      '/item/_?payload',
      '/settings?payload',
    ]);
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

  it('asks for nothing more once the planner turns out to be another build’s', async () => {
    net.mockImplementation(async () => page('newer.js'));
    await make().keep();
    expect(net).toHaveBeenCalledTimes(1);
  });

  it('never keeps a payload of another build, or a page sent in its place', async () => {
    const shell = make();
    net.mockImplementation(async (input, init) =>
      isMove(init) && input !== '/goal/_' ? payload('newer.js') : page('a.js')
    );
    await shell.keep();
    expect([...(box.all.get(shell.cacheName)?.keys() ?? [])].sort()).toEqual(['/', '/goal/_', '/item/_']);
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

  it('asks the server for every page load, never the browser’s own cache', async () => {
    await make().answer(nav('/'));
    await make().answer(nav('/settings'));
    expect(net.mock.calls.filter(([input]) => typeof input !== 'string').map(([, init]) => init?.cache)).toEqual(['no-cache', 'no-cache']);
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
    net.mockImplementation(async (_, init) => (isMove(init) ? payload('a.js') : page('a.js')));
    await shell.keep();
    net.mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await shell.answer(nav('/settings/account'))).headers.get('location')).toBe(`${ORIGIN}/`);
  });

  describe('never holds a page up', () => {
    const never = () => new Promise<never>(() => {});
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('gives the network’s answer while the cache says nothing', async () => {
      box.caches.open = never;
      const live = new Response('live');
      net.mockResolvedValue(live);
      expect(await make().answer(nav('/'))).toBe(live);
    });

    it.each(['/', '/item/abc', '/settings'])('says so when nothing comes for %s and nothing is kept', async (path) => {
      net.mockImplementation(never);
      let got: Response | null = null;
      void make().answer(nav(path)).then((r) => (got = r));
      await vi.advanceTimersByTimeAsync(PAGE_GIVE_UP_MS - 50);
      expect(got).toBeNull();
      await vi.advanceTimersByTimeAsync(100);
      expect(got!.status).toBe(503);
      const html = await got!.text();
      expect(html).toContain('Try again');
      expect(html).not.toMatch(/<script|src=/);
    });

    it('says so when the network failed and the cache never answers', async () => {
      box.caches.open = never;
      net.mockRejectedValue(new TypeError('Failed to fetch'));
      let got: Response | null = null;
      void make().answer(nav('/')).then((r) => (got = r));
      await vi.advanceTimersByTimeAsync(PAGE_GIVE_UP_MS + 50);
      expect(got!.status).toBe(503);
    });

    it('drops the request it stopped waiting for, and asks for nothing more', async () => {
      const shell = make();
      await shell.keep();
      net.mockClear();
      net.mockImplementation(never);
      const later = vi.fn();
      const got = shell.answer(nav('/'), later);
      await vi.advanceTimersByTimeAsync(PAGE_ANSWER_MS + 50);
      expect((await got).status).toBe(200);
      expect(net).toHaveBeenCalledTimes(1);
      expect(net.mock.calls[0][1]!.signal!.aborted).toBe(true);
      expect(later).not.toHaveBeenCalled();
    });

    it('leaves an answered request alone, and keeps the pages after it', async () => {
      net.mockResolvedValue(new Response('live'));
      const later = vi.fn();
      await make().answer(nav('/'), later);
      expect(net.mock.calls[0][1]!.signal!.aborted).toBe(false);
      expect(later).toHaveBeenCalledTimes(1);
    });

    it('gives up on keeping a page that never comes', async () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      await make().keep();
      expect(timeout).toHaveBeenCalledWith(KEEP_ONE_MS);
      expect(net.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true);
    });
  });

  describe('a move inside the app', () => {
    const go = (shell: ReturnType<typeof make>, path: string) => {
      const request = move(path);
      return shell.answerMove(request, shell.moveOf(request)!);
    };

    it('is answered with the page of its address, moves only, never a prefetch', () => {
      const shell = make();
      expect(['/', '/?_rsc=1', '/item/abc?_rsc=1', '/settings'].map((path) => shell.moveOf(move(path)))).toEqual([
        '/',
        '/',
        '/item/_',
        '/settings',
      ]);
      expect(['/login', '/api/chat', '/settings/unkept', '/item/a/b'].map((path) => shell.moveOf(move(path)))).toEqual(
        Array(4).fill(null)
      );
      expect(shell.moveOf(move('/', { 'Next-Router-Prefetch': '1' }))).toBeNull();
      expect(shell.moveOf(move('/', { 'Next-Router-Segment-Prefetch': '/_tree' }))).toBeNull();
      expect(shell.moveOf(move('/', {}, 'POST'))).toBeNull();
      expect(shell.moveOf(new Request(`${ORIGIN}/`))).toBeNull();
      expect(shell.moveOf(new Request('https://x.test/', { headers: { RSC: '1' } }))).toBeNull();
    });

    it('takes the network’s answer, and the kept payload with none or a failing one', async () => {
      const shell = make();
      await shell.keep();
      const live = payload('newer.js');
      net.mockResolvedValue(live);
      expect(await go(shell, '/item/abc')).toBe(live);
      net.mockResolvedValue(new Response('', { status: 502 }));
      expect((await go(shell, '/')).status).toBe(200);
      net.mockRejectedValue(new TypeError('Failed to fetch'));
      const res = await go(shell, '/item/abc?_rsc=1');
      expect(await res.text()).toContain('a.js');
      // As the server says it: Next reads the page's real address off these.
      expect(Object.fromEntries(res.headers)).toEqual({
        'content-type': 'text/x-component',
        'x-nextjs-stale-time': '300',
        'x-nextjs-rewritten-path': '/item/_',
        'x-nextjs-rewritten-query': '',
      });
      expect((await go(shell, '/settings')).headers.has('x-nextjs-rewritten-path')).toBe(false);
    });

    it('waits a moment for a slow network, then drops it', async () => {
      const shell = make();
      await shell.keep();
      vi.useFakeTimers();
      net.mockClear();
      net.mockImplementation(() => new Promise(() => {}));
      let got: Response | null = null;
      void go(shell, '/item/abc').then((r) => (got = r));
      await vi.advanceTimersByTimeAsync(MOVE_ANSWER_MS - 50);
      expect(got).toBeNull();
      await vi.advanceTimersByTimeAsync(100);
      expect(got!.status).toBe(200);
      expect(net.mock.calls[0][1]!.signal!.aborted).toBe(true);
      vi.useRealTimers();
    });

    it('fails as it would without a worker when nothing is kept', async () => {
      const shell = make();
      net.mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(go(shell, '/')).rejects.toThrow();
    });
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
