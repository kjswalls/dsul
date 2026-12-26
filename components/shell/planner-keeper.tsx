'use client';

import { Activity, Component, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

import RouteError from '@/app/error';
import { AppShell } from '@/components/shell/app-shell';
import { PreviewCrashBoundary } from '@/components/shell/preview-crash-boundary';
import { useIsMobile } from '@/hooks/use-mobile';
import { isSignedOutPath } from '@/lib/signed-out-redirect';

/**
 * The planner, kept alive behind the other pages.
 *
 * AppShell used to be app/page.tsx's whole body, so leaving `/` for an item,
 * a routine or Settings unmounted it, and coming back built every view, row
 * and tooltip again: about 0.7s of main thread on a real week (Kirby,
 * 2026-12-11, "Trim, then keep it alive"). It now lives here, in the root
 * layout, and is mounted the first time `/` shows. On any other page it sits
 * in a hidden <Activity>: React keeps its state and DOM (display: none,
 * portals included) and tears down every effect and ref, so while hidden it
 * listens to no key, observes nothing, registers no Organize host and holds
 * no scroll lock, exactly as when it was unmounted. Going back re-runs those
 * effects over the DOM it already has instead of rendering it from nothing.
 *
 * It is never mounted by a page that was not reached through `/` (a deep link
 * straight to /item/<id> pays nothing for a planner it may never show), and a
 * signed-out page (/login, /auth/*) drops it, so a sign-out leaves no hidden
 * planner behind for the next account.
 *
 * On the phone Settings is a sheet over the planner (settings-sheet.tsx), so
 * there the kept planner stays showing under /settings, effects and all.
 *
 * app/page.tsx renders nothing now. This sits outside that segment's error
 * boundary, so it carries its own with the same page (app/error.tsx).
 */
export function PlannerKeeper() {
  const pathname = usePathname();
  const onPlanner = pathname === '/';
  const isMobile = useIsMobile();
  const underSheet = isMobile && /^\/settings(\/|$)/.test(pathname ?? '');
  const [kept, setKept] = useState(onPlanner);
  // Adjust during render, not in an effect: `/` must render the shell on its
  // first commit, which is what the server rendered there too.
  if (onPlanner && !kept) setKept(true);
  if (!onPlanner && kept && isSignedOutPath(pathname ?? '')) setKept(false);
  if (!kept) return null;
  return (
    <Activity mode={onPlanner || underSheet ? 'visible' : 'hidden'}>
      <PlannerErrorBoundary>
        {/* A cached planner that throws while rendering drops back to the skeleton
            instead of taking the page down (components/shell/preview-crash-boundary.tsx). */}
        <PreviewCrashBoundary>
          <AppShell />
        </PreviewCrashBoundary>
      </PlannerErrorBoundary>
    </Activity>
  );
}

interface ErrorState {
  failed: boolean;
  error: unknown;
}

/** app/error.tsx's page for the planner, which no longer sits under it. */
class PlannerErrorBoundary extends Component<{ children: ReactNode }, ErrorState> {
  state: ErrorState = { failed: false, error: null };

  static getDerivedStateFromError(error: unknown): ErrorState {
    return { failed: true, error };
  }

  reset = () => this.setState({ failed: false, error: null });

  render() {
    if (!this.state.failed) return this.props.children;
    const error =
      this.state.error instanceof Error ? this.state.error : new Error(String(this.state.error));
    return <RouteError error={error} reset={this.reset} />;
  }
}
