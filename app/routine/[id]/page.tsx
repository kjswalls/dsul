'use client';

import { useDetailId } from '@/lib/use-detail-id';
import { ContainerPage } from '@/components/planner/container-page';

/** A routine's page — see components/planner/container-page.tsx. */
export default function RoutinePage() {
  return <ContainerPage kind="routine" id={useDetailId()} />;
}
