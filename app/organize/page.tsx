'use client';

import { Suspense } from 'react';

import { PhoneOrganizePage } from '@/components/mobile/phone-organize-page';

/**
 * Organize as a page on the phone (components/mobile/phone-organize-page.tsx).
 * A desktop-sized window hands over to the console on the planner. Under a
 * Suspense boundary because the page reads its query (useSearchParams), which
 * a prerendered page only knows on the client.
 */
export default function OrganizePage() {
  return (
    <Suspense fallback={null}>
      <PhoneOrganizePage />
    </Suspense>
  );
}
