import { leaveZen } from './open-chat';
import { useRailStore, type ContainerPanelRef } from './rail-store';
import { closeItemPanel, letGoHeldItem, useUIStore } from './ui-store';
import { isSheetHosted } from './mods/ui/open-panel';

/**
 * THE ONE DOOR that opens a project, routine, season or goal where the planner
 * shows things (Kirby, 2026-12-09: a container opens in the right rail the way
 * an item does, and Organize is the backup). The routine fold's name, the
 * container right-click menu's Open, the item menu's "Open <name>" rows and the
 * item panel's path line all come here.
 *
 * On the desktop: an open item closes first, through the one flushing close
 * (the panel would only open under it), then out of Zen, which replaces the
 * shell the rail lives in, then the rail's 'container' mode. `returnTo` names
 * the item it was opened from, whose panel the container's Back re-opens.
 *
 * On the phone (its shell hosts the mod sheet, the one signal that it is
 * mounted) the container's page opens for now, through `navigate` when the
 * caller has a router.
 */

export type ContainerKind = ContainerPanelRef['kind'];

export function containerHref(kind: ContainerKind, id: string): string {
  return `/${kind}/${id}`;
}

export function openContainer(ref: ContainerPanelRef, navigate?: (href: string) => void): void {
  letGoHeldItem();
  if (isSheetHosted()) {
    const href = containerHref(ref.kind, ref.id);
    if (navigate) navigate(href);
    else if (typeof window !== 'undefined') window.location.assign(href);
    return;
  }
  if (useUIStore.getState().activeDialog?.type === 'edit-item') closeItemPanel();
  leaveZen();
  useRailStore.getState().openContainerPanel(ref);
}
