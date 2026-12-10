'use client';

import { create } from 'zustand';
import type { ContainerPanelRef } from './rail-store';

/**
 * The phone's container sheet (components/mobile/container-sheet.tsx): which
 * project, routine, season or goal it shows, if any. The phone's answer to the
 * desktop rail's container panel (Kirby, 2026-12-09). Memory only, kept out of
 * ui-store's dialog union as the mod sheet is, so it never displaces an item.
 * Opened through lib/open-container.ts, never here.
 */
interface ContainerSheetStore {
  ref: Pick<ContainerPanelRef, 'kind' | 'id'> | null;
  /** A new container replaces the one showing. */
  show: (ref: Pick<ContainerPanelRef, 'kind' | 'id'>) => void;
  close: () => void;
}

export const useContainerSheet = create<ContainerSheetStore>((set) => ({
  ref: null,
  show: (ref) => set({ ref: { kind: ref.kind, id: ref.id } }),
  close: () => set({ ref: null }),
}));
