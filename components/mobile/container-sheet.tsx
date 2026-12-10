'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { ContainerViewBody, useContainerView } from '@/components/ai/rail/container-rail';
import { useContainerSheet } from '@/lib/container-sheet-store';
import { containerHref } from '@/lib/open-container';
import { usePlannerSettled } from '@/lib/planner-ready';
import { useRailStore } from '@/lib/rail-store';
import { openEditFor, useUIStore } from '@/lib/ui-store';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import type { Item, Task } from '@/lib/planner-types';

const close = () => useContainerSheet.getState().close();
const itemOpen = () =>
  useUIStore.getState().activeDialog?.type === 'edit-item' || useRailStore.getState().stacks.phone.at(-1)?.kind === 'item';

/**
 * The phone's container panel (Kirby, 2026-12-09): a vaul sheet over whatever
 * tab is showing, holding what the desktop's rail shows (ContainerViewBody):
 * the name, a line of what it is, then the members. Its kind and a way to the
 * container's page sit on the title row.
 *
 * An item opened from it closes it first, as the mod sheet does, so two
 * drawers never stack: on Today and Braindump the item takes the drawer, and
 * on the Ask tab it is pushed over Ask. A container that is gone (deleted, or
 * its kind switched off) closes it once the planner has settled.
 */
export function ContainerSheet() {
  const ref = useContainerSheet((s) => s.ref);
  // Nothing left to show it: a container kept would spring open on the next mount.
  useEffect(() => () => close(), []);
  return (
    <Drawer open={!!ref} onOpenChange={(o) => !o && close()}>
      <DrawerContent
        data-testid="container-sheet"
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // An item that took the sheet's place keeps focus; Radix would hand it
        // back to the opener behind the item once the sheet finished closing.
        onCloseAutoFocus={(e) => {
          if (itemOpen()) e.preventDefault();
        }}
      >
        {ref ? <SheetBody kind={ref.kind} id={ref.id} /> : <DrawerTitle className="sr-only">Container</DrawerTitle>}
      </DrawerContent>
    </Drawer>
  );
}

function SheetBody({ kind, id }: { kind: 'project' | 'routine' | 'season' | 'goal'; id: string }) {
  const { card, routine, todayStr, milestoneIds, kindShown } = useContainerView({ kind, id });
  const settled = usePlannerSettled();

  useEffect(() => {
    if (settled && (!card || !kindShown)) close();
  }, [settled, card, kindShown]);

  // An item opened from anywhere while the sheet is up takes its place: the
  // drawer (ui-store's slot) or a push over the Ask tab.
  useEffect(() => {
    const offUi = useUIStore.subscribe((s, prev) => {
      if (s.activeDialog?.type === 'edit-item' && prev.activeDialog?.type !== 'edit-item') close();
    });
    const offRail = useRailStore.subscribe((s, prev) => {
      // The top, not the length: an item pushed over an item replaces it.
      const top = s.stacks.phone.at(-1);
      if (top?.kind === 'item' && top !== prev.stacks.phone.at(-1)) close();
    });
    return () => {
      offUi();
      offRail();
    };
  }, []);

  const openItem = (item: Item) => {
    close();
    openEditFor(item as unknown as Task, item.type === 'habit' ? 'habit' : 'task');
  };

  return (
    <>
      <div className="flex items-center gap-2 px-5 pt-2">
        {card && (
          <span
            data-testid="container-sheet-kind"
            className="rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground"
          >
            {card.kindLabel}
          </span>
        )}
        <DrawerTitle className="sr-only">{card ? `${card.kindLabel}: ${card.name}` : 'Container'}</DrawerTitle>
        <Link
          href={containerHref(kind, id)}
          onClick={close}
          data-testid="container-sheet-page"
          className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {ATLAS_COPY.open}
          <ExternalLink className="size-3" aria-hidden />
        </Link>
      </div>
      {card && (
        <div
          data-testid="container-sheet-body"
          className="flex max-h-[70dvh] min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-2 pb-6"
        >
          <ContainerViewBody
            card={card}
            routine={routine}
            todayStr={todayStr}
            milestoneIds={milestoneIds}
            onOpenItem={openItem}
          />
        </div>
      )}
    </>
  );
}
