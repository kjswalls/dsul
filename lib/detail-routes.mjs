/**
 * The deep-linkable detail pages (/routine/<id>, /item/<id>, …) are served
 * from ONE prerendered shell per kind, never rendered per request.
 *
 * Each of these pages is a client component that reads the planner store and
 * nothing from the server, yet a `[id]` segment with no generateStaticParams
 * builds as a dynamic (ƒ) route: every open was a serverless render (a cold
 * start after any quiet spell), and a dynamic route has nothing for <Link> to
 * prefetch and no loading state, so a click on "open the routine page" sat
 * doing nothing until a function answered. Kirby, 2026-12-10: "opening a
 * routine page seems to take a long time".
 *
 * So each kind prerenders exactly one page, `/<kind>/_` (the `[id]` layout's
 * generateStaticParams, with dynamicParams off), and next.config.mjs rewrites
 * every `/<kind>/:id` to it BEFORE the filesystem routes match. The address bar
 * keeps the real id, the proxy still gates the request (it runs before
 * rewrites), and the page reads its id from the PATH (lib/use-detail-id.ts),
 * because useParams() would answer the shell's `_`.
 *
 * Plain .mjs so next.config.mjs can import it; tests/unit/detail-routes.test.ts
 * checks every name here has its layout and every `[id]` page is named here.
 */
export const DETAIL_SHELL_ID = '_';

export const DETAIL_ROUTES = ['routine', 'season', 'project', 'goal', 'item', 'chat'];

/** next.config.mjs `rewrites().beforeFiles`. */
export function detailRewrites() {
  return DETAIL_ROUTES.map((kind) => ({
    source: `/${kind}/:id`,
    destination: `/${kind}/${DETAIL_SHELL_ID}`,
  }));
}
