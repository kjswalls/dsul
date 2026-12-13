'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';

import { notePageBack, notePageForward, registerPhoneNavigator } from '@/lib/phone-pages';

/**
 * The router behind the phone's page doors (lib/phone-pages.ts): ui-store's
 * openEditFor and lib/open-container.ts push /item/<id> and /<kind>/<id> as
 * real pages on the phone, and they have no router of their own. Mounted once
 * in the root layout, beside the planner keeper, so it answers on `/` and on
 * every detail page alike (a page opened from a page stacks).
 *
 * It also counts what is behind the page on screen, for the K5 back key: a
 * pathname change after a browser Back (popstate) is one step back, any other
 * is one forward. Renders nothing.
 */
export function PhonePageNavigator() {
  const router = useRouter();
  const pathname = usePathname();
  const previous = useRef(pathname);
  const popped = useRef(false);

  useEffect(() => registerPhoneNavigator((href) => router.push(href)), [router]);

  useEffect(() => {
    const onPop = () => {
      popped.current = true;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    if (popped.current) notePageBack();
    else notePageForward();
    popped.current = false;
  }, [pathname]);

  return null;
}
