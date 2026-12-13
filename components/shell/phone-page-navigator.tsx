'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';

import { notePageForward, notePagePop, registerPhoneNavigator, startPageCount } from '@/lib/phone-pages';

/**
 * The router behind the phone's page doors (lib/phone-pages.ts): ui-store's
 * openEditFor and lib/open-container.ts push /item/<id> and /<kind>/<id> as
 * real pages on the phone, and they have no router of their own. Mounted once
 * in the root layout, beside the planner keeper, so it answers on `/` and on
 * every detail page alike (a page opened from a page stacks).
 *
 * It also feeds the K5 back key's count of what is behind the page on screen
 * (the fallback where the Navigation API does not answer): a pathname change
 * that a popstate announced is a step back or forward, any other is a push.
 * The popstate is matched by the path it landed on, so one that changed no
 * path (a hash) cannot latch and miscount the next push. Renders nothing.
 */
export function PhonePageNavigator() {
  const router = useRouter();
  const pathname = usePathname();
  const previous = useRef<string | null>(null);
  const poppedTo = useRef<string | null>(null);

  useEffect(() => registerPhoneNavigator((href) => router.push(href)), [router]);

  useEffect(() => {
    const onPop = () => {
      poppedTo.current = window.location.pathname;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const path = pathname ?? '/';
    const popped = poppedTo.current === path;
    poppedTo.current = null;
    if (previous.current === null) {
      previous.current = path;
      startPageCount(path);
      return;
    }
    if (previous.current === path) return;
    previous.current = path;
    if (popped) notePagePop(path);
    else notePageForward(path);
  }, [pathname]);

  return null;
}
