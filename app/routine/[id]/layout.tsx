import type { ReactNode } from 'react';
import { DETAIL_SHELL_ID } from '@/lib/detail-routes.mjs';

// One prerendered shell for every id; next.config.mjs rewrites each
// /<kind>/<id> here and the page reads its id from the path. See
// lib/detail-routes.mjs.
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: DETAIL_SHELL_ID }];
}

export default function DetailShellLayout({ children }: { children: ReactNode }) {
  return children;
}
