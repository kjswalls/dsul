// Apart from static-panes.ts because the service worker (app/sw.ts) reads it, and
// that file brings the extension registry, icons and React along.

/** The panes that are not extension pages. Why each is prebuilt: static-panes.ts. */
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
  // Aliases the app links by (PANE_ALIASES): /settings/ai, /settings/account, /settings/help.
  'ai',
  'account',
  'help',
] as const;
