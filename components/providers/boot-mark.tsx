'use client';

import { useEffect } from 'react';

import { markBooted } from '@/lib/boot-recovery';

/** Says the app has started, which ends the watch in lib/boot-recovery.ts. */
export function BootMark() {
  useEffect(markBooted, []);
  return null;
}
