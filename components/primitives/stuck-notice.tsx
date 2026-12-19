'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, ButtonKey } from '@/components/ui/button';

/** Long enough that a normal load never reaches it, short enough to be an
 *  answer rather than an abandonment. */
export const STUCK_AFTER_MS = 5000;

/**
 * The way out of a loading screen that has been up long enough to count as
 * stuck: nothing for five seconds, then one card row (title and line on the
 * left, keys on the right) with Back to planner, Sign in when no account is
 * known, and Reload. Enter reloads once it is up, so the ↵ printed on Reload
 * is true without focusing the key (a focused key wears a ring that reads as a
 * lit rim, which is AI's alone). A focused link or button keeps its own Enter.
 *
 * It replaced "Loading…" over "If nothing loads, you may need to sign in",
 * which read as an auth check every single time on routes the proxy had
 * already refused to serve to a signed-out visitor. The escape hatch that copy
 * existed for is this, shown only when it is needed: a stored session the
 * browser could not refresh, a cookie the proxy could not decode, or a slow
 * database (each page's read is asked once per load, so a reload is the real
 * retry).
 *
 * The live region is always mounted so the message is announced when it
 * appears. Settings and every detail page (item, routine, season, project,
 * goal, chat) draw it under their own skeleton.
 */
export function StuckNotice({
  userId,
  line,
  signInHref,
  testId,
}: {
  /** Whether an account is known; without one the line and keys offer Sign in. */
  userId: string | null;
  /** What has not come through, said for a signed-in user. */
  line: string;
  /** Sign in's link, returning to the page (`/login?redirect=…`). */
  signInHref: string;
  testId?: string;
}) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setStuck(true), STUCK_AFTER_MS);
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!stuck) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== document.body && t.closest('a,button,input,textarea,select,[contenteditable]')) return;
      e.preventDefault();
      window.location.reload();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stuck]);

  return (
    <div role="status" aria-live="polite" data-testid={testId}>
      {stuck && (
        <div className="stuck-notice bg-card border-border flex flex-col gap-3 rounded-[calc(var(--radius)*0.75)] border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="min-w-0">
            <p className="text-foreground text-sm">Taking longer than usual</p>
            <p className="text-muted-foreground mt-[3px] text-xs">
              {userId
                ? `${line} Reloading usually fixes it.`
                : "dsul can't confirm you're signed in. Sign in again, or reload to retry."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href="/">Back to planner</Link>
            </Button>
            {!userId && (
              <Button asChild variant="outline">
                <Link href={signInHref}>Sign in</Link>
              </Button>
            )}
            <Button onClick={() => window.location.reload()}>
              Reload
              <ButtonKey />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
