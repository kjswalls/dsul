'use client';

import { usePathname } from 'next/navigation';
import { DETAIL_SHELL_ID } from '@/lib/detail-routes.mjs';

/**
 * The id a detail page (/routine/<id>, /item/<id>, …) was opened for, read from
 * the address. Never useParams(): every such page is served from one
 * prerendered shell whose param is `_` (lib/detail-routes.mjs), so the params
 * name the shell, not the thing. The shell's own address answers undefined,
 * which every page already renders as "not found".
 */
export function detailIdFromPath(pathname: string | null | undefined): string | undefined {
  if (!pathname) return undefined;
  const seg = pathname.split('/').filter(Boolean)[1];
  if (!seg || seg === DETAIL_SHELL_ID) return undefined;
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export function useDetailId(): string | undefined {
  return detailIdFromPath(usePathname());
}
