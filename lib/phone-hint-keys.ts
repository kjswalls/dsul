/**
 * The phone's one-time hint keys (lib/phone-hints.ts has the why), apart from
 * the hook so a Node reader (tests/e2e/global-setup.ts, which marks every hint
 * seen for the shared e2e user) can import them without a React store.
 *
 * Each is a value in user_settings.dismissed_nudges, so it is permanent: add,
 * never rename. A new phone hint adds its key here and to PHONE_HINTS.
 */
export const PHONE_HINT_PREFIX = 'phone.hint.';

export function phoneHintKey(name: string): string {
  return `${PHONE_HINT_PREFIX}${name}`;
}

/** Tick the box: the first thing added that lands on today. */
export const PHONE_HINT_TICK = phoneHintKey('tick');
/** Swipe a row: the first time two rows that swipe are on screen. */
export const PHONE_HINT_SWIPE = phoneHintKey('swipe');
/** The drawer: the first thing added with no day. */
export const PHONE_HINT_DRAWER = phoneHintKey('drawer');

/** Add to the home screen: the quiet line at the top of Today in an iPhone Safari tab (phase 7). */
export const PHONE_HINT_HOMESCREEN = phoneHintKey('homescreen');

/** Every phone hint, for a reader that must mark them all seen. */
export const PHONE_HINTS: readonly string[] = [PHONE_HINT_TICK, PHONE_HINT_SWIPE, PHONE_HINT_DRAWER, PHONE_HINT_HOMESCREEN];
