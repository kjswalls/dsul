import { useSyncExternalStore } from 'react'

const subscribe = () => () => {}

/**
 * False while React renders on the server or hydrates the server's HTML, true
 * on every client render after that (and on a client-only mount, which never
 * hydrates). For the few places that must draw something width-neutral until
 * the client can measure: a prerendered page has no idea how wide the screen
 * is, and hooks/use-mobile.ts answers "desktop" until hydration is done.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
}
