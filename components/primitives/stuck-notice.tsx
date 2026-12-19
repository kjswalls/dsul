'use client';

import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Button, ButtonKey } from '@/components/ui/button';

/** Long enough that a normal load never reaches it, short enough to be an
 *  answer rather than an abandonment. */
export const STUCK_AFTER_MS = 5000;

/**
 * The way out of a loading screen that has been up long enough to count as
 * stuck: nothing for five seconds, then a small card floating over the page
 * with a pixel critter peeking over its top edge (Kirby's pick D in the
 * first-load round 2, 2026-12-19, his words for the copy).
 *
 * Signed in: "Still waiting for this to load…", Reload as the raised key
 * (Enter presses it) and Back to planner in words. With no account known it
 * says so instead, and Sign in becomes the key: a stored session the browser
 * could not refresh, or a cookie the proxy could not decode (proxy.ts sends a
 * visitor with NO session to /login before this page ever draws).
 *
 * It replaced "Loading…" over "If nothing loads, you may need to sign in",
 * which read as an auth check every single time. Reload is the real retry:
 * each page's reads are asked once per load.
 *
 * Accent rule: the critter and the key's skirt are lime, so nothing here
 * fades. The card arrives on a transform alone, and the critter's bob is a
 * transform too; both stop under reduced motion (globals.css, "Stuck card").
 * The live region is always mounted so the words are announced when they
 * appear. Settings and every detail page (item, routine, season, project,
 * goal, chat) draw it over their own skeleton.
 */
export function StuckNotice({
  userId,
  signInHref,
  testId,
  afterMs = STUCK_AFTER_MS,
}: {
  /** Whether an account is known; without one the card offers Sign in. */
  userId: string | null;
  /** Sign in's link, returning to the page (`/login?redirect=…`). */
  signInHref: string;
  testId?: string;
  /** How long before it counts as stuck. */
  afterMs?: number;
}) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setStuck(true), afterMs);
    return () => window.clearTimeout(t);
  }, [afterMs]);

  const signedOut = !userId;
  // Enter presses the key, so the ↵ printed on it is true without focusing it
  // (a focused key wears a ring that reads as a lit rim, which is AI's alone).
  // A focused link or button keeps its own Enter.
  useEffect(() => {
    if (!stuck) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== document.body && t.closest?.('a,button,input,textarea,select,[contenteditable]')) return;
      e.preventDefault();
      if (signedOut) window.location.assign(signInHref);
      else window.location.reload();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stuck, signedOut, signInHref]);

  const titleId = useId();
  const title = signedOut ? "Can't confirm it's you" : 'Still waiting for this to load…';
  // The card goes to <body>: a page's skeleton can sit under an ancestor that
  // clips it or stacks it (the planner canvas's overflow and its eased hold),
  // and a fixed card there would be cut off or drawn under the columns. The
  // live region stays where the notice was mounted, so the words are still
  // announced the moment they appear.
  return (
    <div role="status" aria-live="polite" data-testid={testId}>
      {stuck && <span className="sr-only">{title}</span>}
      {stuck &&
        createPortal(
          <div
            data-stuck-card=""
            role="dialog"
            aria-labelledby={titleId}
            className="bg-background/60 fixed inset-0 z-40 grid place-items-center p-6 backdrop-blur-[2px]"
          >
            <div className="stuck-card-rise flex flex-col items-center">
              <Critter />
              <div className="bg-card border-border flex w-full max-w-[340px] flex-col items-center gap-3 rounded-2xl border px-6 pt-6 pb-5 text-center shadow-[var(--shadow-elev-panel)]">
                <p id={titleId} className="text-foreground text-[17px] leading-snug font-medium">
                  {title}
                </p>
                <p className="text-muted-foreground max-w-[260px] text-xs leading-relaxed">
                  {signedOut
                    ? "Your sign-in may have lapsed. Sign in again and you'll land right back here."
                    : 'Try reloading? That usually fixes things.'}
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  {signedOut ? (
                    <>
                      <Button asChild variant="key">
                        <Link href={signInHref}>
                          Sign in
                          <ButtonKey />
                        </Link>
                      </Button>
                      <Button variant="words" onClick={() => window.location.reload()}>
                        Reload
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="key" onClick={() => window.location.reload()}>
                        Reload
                        <ButtonKey />
                      </Button>
                      <Button asChild variant="words">
                        <Link href="/">Back to planner</Link>
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** A little lime creature peeking over the card's top edge: a stand-in until
 *  the mascot round picks one (memory: pixel-mascot). Its feet are hidden
 *  behind the card, which is what makes it peek. */
const CRITTER = ['..LLLL..', '.LLLLLL.', 'LLELLELL', 'LLLLLLLL', 'LLLLLLLL'];

function Critter() {
  return (
    <svg
      aria-hidden
      data-stuck-critter=""
      viewBox="0 0 8 5"
      width={48}
      height={30}
      shapeRendering="crispEdges"
      className="stuck-critter -mb-[8px] relative z-[-1]"
    >
      {CRITTER.flatMap((row, y) =>
        [...row].map((c, x) =>
          c === '.' ? null : (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width={1}
              height={1}
              fill={c === 'E' ? 'var(--lime-ink)' : 'var(--lime-solid)'}
            />
          ),
        ),
      )}
    </svg>
  );
}
