'use client';

import { useDetailId } from '@/lib/use-detail-id';
import { ContainerPage } from '@/components/planner/container-page';

/** A project's page — see components/planner/container-page.tsx. */
export default function ProjectPage() {
  return <ContainerPage kind="project" id={useDetailId()} />;
}
