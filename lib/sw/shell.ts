/**
 * The app's own page, kept by the service worker, so dsul opens with no network
 * (memory/plans/offline.md, step 2). `app/sw.ts` wires it; everything it needs
 * comes in through `ShellDeps`, so a unit test drives the same code.
 *
 * - **What is kept:** the planner's page and one page per detail kind. Each is
 *   prerendered and holds nothing of anyone's (lib/detail-routes.mjs), so what
 *   is kept says nothing about who used this browser.
 * - **Never a page of another build.** One is kept only if every script and
 *   stylesheet it names is in this worker's precache, and the cache is named
 *   for that precache. A page kept beside chunks it does not match opens blank.
 * - **The network always goes first.** The kept page answers when there is no
 *   network, when the server fails, or after `PAGE_ANSWER_MS`.
 * - **A page load it is asked for always asks the server.** Chromium reopens a
 *   page from its own cache unasked (`cache: 'force-cache'`), and
 *   `fetch(request)` honours that: after a deploy, a page naming files that are
 *   gone. So a load is sent `no-cache`. WebKit reopens one without asking this
 *   worker at all; there the page saves itself (lib/boot-recovery.ts).
 * - **A move inside the app is kept too.** Next asks for the next page's payload
 *   and, when that fails, loads the whole app again, so with no network every tap
 *   was a cold start. The payload is as public as the page and answers after
 *   `MOVE_ANSWER_MS`: whoever tapped is looking at the screen.
 * - **Nothing here may hold a page up.** The browser waits on this worker before
 *   it draws anything, so a wait with no end is a white page (Kirby's phone on
 *   weak WiFi, 2026-12-23). The network's answer never waits on the cache, every
 *   fetch and cache read is given up on, and with nothing kept a page that never
 *   comes is answered with one that says so.
 */
export const SHELL_CACHE_PREFIX = 'dsul-shell-';

/** How long a page load waits for the network once there is a kept page to open instead. */
export const PAGE_ANSWER_MS = 4_000;

/** The same for a move inside the app. A healthy connection answers well inside it. */
export const MOVE_ANSWER_MS = 400;

/** How long a page load waits with nothing kept to open instead, before it is told so. */
export const PAGE_GIVE_UP_MS = 25_000;

/** How long keeping one page may take. An install waits on it. */
export const KEEP_ONE_MS = 15_000;

/** The page for a load the network never answered: no script, nothing to fetch. */
const SLOW_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>dsul</title><style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:20px;padding:24px;box-sizing:border-box;text-align:center;font:16px/1.5 system-ui,sans-serif;background:light-dark(#fafaf9,#18181b);color:light-dark(#27272a,#e4e4e7)}
p{margin:0;max-width:300px}
a{padding:10px 18px;border:1px solid light-dark(#d4d4d8,#3f3f46);border-radius:10px;color:inherit;text-decoration:none}
</style></head><body><p>dsul couldn’t load. The connection may be weak.</p><a href="">Try again</a></body></html>`;

export interface ShellDeps {
  origin: string;
  /** This build's precached URLs. */
  assets: readonly string[];
  /** The kinds with a page per id, and the id that names their prerendered page. */
  detailKinds: readonly string[];
  detailId: string;
  /** Other prerendered pages of the app that a move may go to. */
  movePages?: readonly string[];
  caches: CacheStorage;
  fetch: typeof fetch;
}

/** Pages of the app with no kept page of their own: with no network, the planner opens instead. */
const APP_PAGES = ['settings', 'ledger', 'extensions', 'organize', 'program'];

const pathOf = (url: string, origin: string): string => new URL(url, origin).pathname;

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Every script and stylesheet a page or its payload names, as a path. A payload leaves `/_next/` off most. */
export function assetsOf(text: string): string[] {
  return [
    ...new Set([...text.matchAll(/(?:\/_next\/|["'])(static\/[^"'\\\s?)]+\.(?:js|css))/g)].map((m) => `/_next/${m[1]}`)),
  ];
}

/** What Next reads off a payload besides its body. */
const PAYLOAD_HEADERS = ['content-type', 'x-nextjs-prerender', 'x-nextjs-stale-time'];

/** A payload's key beside its page's. */
const payloadKey = (page: string): string => `${page}?payload`;

export function createShell(deps: ShellDeps) {
  const known = new Set(deps.assets.map((url) => pathOf(url, deps.origin)));
  const cacheName = `${SHELL_CACHE_PREFIX}${hash([...known].sort().join('\n'))}`;
  const pages = ['/', ...deps.detailKinds.map((kind) => `/${kind}/${deps.detailId}`)];

  /** The kept page a path opens as, `null` for one the worker leaves alone. */
  const pageFor = (pathname: string): string | null => {
    if (pathname === '/') return '/';
    const [, kind, id, more] = pathname.split('/');
    if (id && !more && deps.detailKinds.includes(kind)) return `/${kind}/${deps.detailId}`;
    return null;
  };

  const moves = [...pages, ...(deps.movePages ?? [])];

  /** Whether a page, or its payload, is kept now. */
  const keepOne = async (cache: Cache, page: string, payload = false): Promise<boolean> => {
    const key = payload ? payloadKey(page) : page;
    if (await cache.match(key)) return true;
    // From the worker this reads as a fetch inside the app, which proxy.ts
    // lets through without a session: the page is the same for everyone.
    const res = await deps.fetch(page, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      headers: payload ? { RSC: '1' } : undefined,
      signal: AbortSignal.timeout(KEEP_ONE_MS),
    });
    const type = payload ? 'text/x-component' : 'text/html';
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes(type)) return false;
    const text = await res.text();
    const assets = assetsOf(text);
    if (assets.length === 0 || !assets.every((asset) => known.has(decodeURI(asset)) || known.has(asset))) return false;
    const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
    if (payload) for (const name of PAYLOAD_HEADERS) if (res.headers.has(name)) headers.set(name, res.headers.get(name)!);
    await cache.put(key, new Response(text, { headers }));
    return true;
  };

  /** Keep every page not kept yet. Never rejects: a worker that only does push is still wanted. */
  let keeping: Promise<void> | null = null;
  const keep = (): Promise<void> => {
    keeping ??= (async () => {
      const cache = await deps.caches.open(cacheName);
      // The planner first: when it cannot be kept (a newer build is live, a dead
      // connection), neither can the rest, and asking for each would be waste.
      if (!(await keepOne(cache, '/'))) return;
      await Promise.all([
        ...pages.map((page) => keepOne(cache, page).catch(() => {})),
        ...moves.map((page) => keepOne(cache, page, true).catch(() => {})),
      ]);
    })()
      .catch(() => {})
      .finally(() => {
        keeping = null;
      });
    return keeping;
  };

  /** Drop what other builds kept, or everything when switched off. */
  const tidy = async (off = false): Promise<void> => {
    const names = await deps.caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && (off || name !== cacheName))
        .map((name) => deps.caches.delete(name))
    );
  };

  const kept = async (page: string): Promise<Response | undefined> => {
    try {
      return await (await deps.caches.open(cacheName)).match(page);
    } catch {
      return undefined;
    }
  };

  /** Whether this page load is the worker's to answer. */
  const handles = (url: URL): boolean => {
    if (url.origin !== deps.origin) return false;
    // An auth code or an error coming back from a sign-in is the server's to read.
    if (url.searchParams.has('code') || url.searchParams.has('error')) return false;
    return pageFor(url.pathname) !== null || APP_PAGES.includes(url.pathname.split('/')[1]);
  };

  /** The page whose payload answers this request, `null` for one the worker leaves alone. */
  const moveOf = (request: Request): string | null => {
    if (request.method !== 'GET' || request.headers.get('RSC') !== '1') return null;
    // A prefetch asks for a piece of a page, and going without one costs nothing.
    if (request.headers.has('Next-Router-Prefetch') || request.headers.has('Next-Router-Segment-Prefetch')) return null;
    const url = new URL(request.url);
    if (url.origin !== deps.origin) return null;
    return pageFor(url.pathname) ?? (moves.includes(url.pathname) ? url.pathname : null);
  };

  /** The kept payload, said to be for this address: the server names the page it rewrote a detail address to. */
  const keptPayload = async (page: string, request: Request): Promise<Response | undefined> => {
    const res = await kept(payloadKey(page));
    if (!res || new URL(request.url).pathname === page) return res;
    const headers = new Headers(res.headers);
    headers.set('x-nextjs-rewritten-path', page);
    headers.set('x-nextjs-rewritten-query', '');
    return new Response(res.body, { headers });
  };

  /**
   * The network's answer, or `copy` once it failed, answered 5xx, or took longer
   * than `wait`. `copy` is looked for beside the network, never ahead of it, so
   * the caller passes the promise already running.
   */
  const race = async (
    request: Request,
    copy: Promise<Response | undefined>,
    opts: { wait?: number; cache?: RequestCache; giveUp: () => Response; answered?: (res: Response) => void }
  ): Promise<Response> => {
    const stop = new AbortController();
    const timers: ReturnType<typeof setTimeout>[] = [];
    const after = (ms: number) => new Promise<void>((resolve) => timers.push(setTimeout(resolve, ms)));
    let answered = false;
    const live = deps.fetch(request, { signal: stop.signal, ...(opts.cache && { cache: opts.cache }) }).then(
      async (res) => {
        answered = true;
        opts.answered?.(res);
        return res.status < 500 || opts.wait === undefined ? res : ((await copy) ?? res);
      },
      async (err: unknown) => {
        const mine = await copy;
        if (mine) return mine;
        throw err;
      }
    );
    const never = new Promise<never>(() => {});
    try {
      const res = await Promise.race([
        live,
        opts.wait === undefined ? never : after(opts.wait).then(async () => (await copy) ?? never),
        after(PAGE_GIVE_UP_MS).then(opts.giveUp),
      ]);
      return res;
    } finally {
      // Something else was opened: a request left hanging would hold a connection the next load needs.
      if (!answered) stop.abort();
      timers.forEach(clearTimeout);
      // Its failure after the copy went out is nobody's to handle.
      live.catch(() => {});
    }
  };

  /**
   * A page load. `later` takes the work to do once the network has answered: with
   * one that has not, more requests only stand in the way of the next load.
   */
  const answer = (request: Request, later?: (work: Promise<void>) => void): Promise<Response> => {
    const page = pageFor(new URL(request.url).pathname);
    // A page that is not kept opens the planner, and only when there is no network at all.
    const copy = page
      ? kept(page)
      : kept('/').then((res) => res && Response.redirect(new URL('/', deps.origin).href, 302));
    return race(request, copy, {
      wait: page ? PAGE_ANSWER_MS : undefined,
      cache: 'no-cache',
      giveUp: () => new Response(SLOW_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
      answered: (res) => {
        if (res.status < 500) later?.(keep());
      },
    });
  };

  /** A move inside the app. With nothing kept it fails in the end, and Next loads the page instead. */
  const answerMove = (request: Request, page: string): Promise<Response> =>
    race(request, keptPayload(page, request), { wait: MOVE_ANSWER_MS, giveUp: () => Response.error() });

  return { cacheName, keep, tidy, handles, answer, moveOf, answerMove };
}
