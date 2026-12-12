import { OFFICIAL_EXTENSIONS } from '@/lib/extension-registry';

/**
 * Every /settings address that is built ahead of time, as catch-all segments.
 *
 * Settings used to be the one page in the app that rendered on a server for
 * every open: `[[...pane]]` with no generateStaticParams builds as a dynamic
 * (ƒ) route, so the first open after a quiet spell waited on a serverless cold
 * start, and a mounted <Link> had nothing to prefetch (no static payload, no
 * loading state). Kirby, 2026-12-12: "why does settings take a bit to load the
 * first time you open it?". The page reads nothing from the server, so each
 * pane is prerendered once at build and served from the CDN like the detail
 * shells (lib/detail-routes.mjs), with no rewrite: a rewrite onto the optional
 * catch-all made the page's own router.replace reload the whole document.
 *
 * Plain data and the extensions catalog only, never lib/settings/manifest.ts:
 * this is read by a server layout at build time, and the manifest pulls in
 * every client store. tests/unit/settings-static-panes.test.ts holds this list
 * to the manifest's ALL_PANES and PANE_ALIASES, so a new pane cannot be missed.
 * A path not listed still renders (dynamicParams stays on), it just isn't
 * prebuilt.
 */
export const ROOT_PANE_PATHS = [
  'day',
  'look',
  'rituals',
  'notifications',
  'beacon',
  'connections',
  'keyboard',
  'extensions',
  'make',
  'dsul',
  // Aliases the app links by (PANE_ALIASES): /settings/ai, /settings/account.
  'ai',
  'account',
] as const;

/** One entry per prebuilt address; `[]` is the bare /settings. */
export function settingsStaticPaths(): string[][] {
  return [
    [],
    ...ROOT_PANE_PATHS.map((p) => [p]),
    ...OFFICIAL_EXTENSIONS.map((e) => ['extensions', e.slug]),
  ];
}
