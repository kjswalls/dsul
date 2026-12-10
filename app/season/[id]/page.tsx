'use client';

import { useDetailId } from '@/lib/use-detail-id';
import { ContainerPage } from '@/components/planner/container-page';

/** A season's page — see components/planner/container-page.tsx. */
export default function SeasonPage() {
  return <ContainerPage kind="season" id={useDetailId()} />;
}
