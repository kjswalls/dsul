'use client';

import { useEffect } from 'react';

import { PHONE_DENSITY_ATTR } from '@/lib/shell-prepaint';
import { useViewStore } from '@/lib/view-store';

/**
 * Keeps <html data-phone-density> in step with the phone's Rows setting
 * (view-store's `phoneDensity`), which re-points the phone's whole type ramp
 * (app/globals.css, "The phone's type ramp"). On <html>, not the mobile shell,
 * because the item and container pages, Settings, Search and every sheet's
 * portal sit outside the shell and must read the same sizes. Mounted once in
 * the root layout, so a deep link to a page follows the setting too; the boot
 * script in app/layout.tsx (lib/shell-prepaint.ts) stamps it before paint.
 */
export function PhoneDensityStamp() {
  const density = useViewStore((s) => s.phoneDensity);
  useEffect(() => {
    const root = document.documentElement;
    if (density === 'compact') root.setAttribute(PHONE_DENSITY_ATTR, 'compact');
    else root.removeAttribute(PHONE_DENSITY_ATTR);
  }, [density]);
  return null;
}
