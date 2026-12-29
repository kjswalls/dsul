import * as React from 'react'

/**
 * Subscribe to a media query from JS. Use it only when a class can't do the
 * job — a breakpoint that has to drive an *attribute* (like `inert`) rather
 * than a style.
 *
 * useSyncExternalStore rather than useState+useEffect (the older useIsMobile
 * shape): matchMedia is an external store, and reading it this way keeps the
 * value consistent during concurrent renders instead of arriving one commit
 * late. The server snapshot is false, so the wider-viewport branch always
 * renders first and hydration can't mismatch.
 */
export function useMediaQuery(query: string) {
  const subscribe = React.useCallback((notify: () => void) => watch(query, notify), [query])

  return React.useSyncExternalStore(
    subscribe,
    () => watched.get(query)?.matches ?? window.matchMedia(query).matches,
    () => false,
  )
}

/**
 * One listener per query, whoever asks: every item row asks one (its
 * right-click menu), and a listener each was hundreds. Kept while anyone
 * listens, as hooks/use-mobile.ts keeps its answer.
 */
const watched = new Map<string, { matches: boolean; callers: Set<() => void>; stop: () => void }>()

function watch(query: string, notify: () => void) {
  let entry = watched.get(query)
  if (!entry) {
    const mql = window.matchMedia(query)
    const callers = new Set<() => void>()
    const onChange = () => {
      created.matches = window.matchMedia(query).matches
      for (const call of callers) call()
    }
    mql.addEventListener('change', onChange)
    const created = { matches: mql.matches, callers, stop: () => mql.removeEventListener('change', onChange) }
    entry = created
    watched.set(query, entry)
  }
  const { callers, stop } = entry
  callers.add(notify)
  return () => {
    callers.delete(notify)
    if (callers.size > 0) return
    stop()
    watched.delete(query)
  }
}
