'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

import type { ItemDialogState } from '@/components/planner/item-dialog';
import { ItemFoot } from '@/components/mobile/item-foot';
import { PhonePage } from '@/components/mobile/phone-page';
import { PickDaySheet } from '@/components/mobile/pick-day-sheet';
import { hasPageBehind } from '@/lib/phone-pages';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { CategoryIcon } from '@/lib/category-icons';
import { useStepDayParam } from '@/lib/step-day';
import type { Item } from '@/lib/planner-types';

/* The editor is the app's largest component; its own chunk, as on the
   desktop page (app/item/[id]/page.tsx). */
const ItemDialog = dynamic(
  () => import('@/components/planner/item-dialog').then((m) => m.ItemDialog),
  { ssr: false }
);

/**
 * An item as a page on the phone (mobile overhaul phase 4; the open page A,
 * Kirby 2026-12-30): the desktop item panel's own body laid into the phone
 * frame (`presentation="inline"` with `phonePage`), editing in place with the
 * panel's autosave: the serif title with its box, the property chips, notes
 * once there are some, subtasks at Today's row size, attachments. Its type
 * switch is the top line's first word and its ⋯ menu the key at the end; the
 * title joins that line once it has scrolled under it.
 *
 * The foot is the main page's field, asking about this item, over the row's
 * sorting moves drawn as the tab row (components/mobile/item-foot.tsx). What
 * is said lands at the end of the page (`conversation="transcript"`).
 *
 * The page's caller has already waited for the planner to settle and found
 * the item (the editor autosaves, so it never mounts on a cached row).
 */
export function PhoneItemPage({ item }: { item: Item }) {
  const router = useRouter();
  const [moreHost, setMoreHost] = useState<HTMLDivElement | null>(null);
  const [typeHost, setTypeHost] = useState<HTMLSpanElement | null>(null);

  // The planner day it was opened from: whose steps a habit shows.
  const stepDay = useStepDayParam();

  /* Keyed on the id (and that day) alone, as the desktop page keys its own: a fresh payload
     per write would read as a retarget and re-seed the draft mid-edit. */
  const itemKey = item.id;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const editState = useMemo<ItemDialogState>(() => ({ mode: 'edit', item, stepDay }), [itemKey, stepDay]);
  const phonePage = useMemo(() => ({ moreHost, typeHost }), [moreHost, typeHost]);
  // The top line (P1): the type's own glyph and word, then the title.
  const typeName = itemTypeName(item);
  const typeConfig = getItemTypeConfig(typeName);

  return (
    <PhonePage
      testId="phone-item-page"
      kind={
        // The editor's type switch, or the plain word until its chunk is here.
        <>
          <span ref={setTypeHost} className="peer flex empty:hidden" />
          <span className="peer-[:not(:empty)]:hidden">{typeConfig.label}</span>
        </>
      }
      icon={<CategoryIcon glyph={typeConfig.glyph} name={typeName} className="text-foreground" />}
      title={item.title}
      titleInBody
      moreRef={setMoreHost}
      foot={<ItemFoot item={item} />}
    >
      <div data-testid="item-page-editor">
        <ItemDialog
          presentation="inline"
          state={editState}
          conversation="transcript"
          phonePage={phonePage}
          onOpenChange={(open) => {
            // Only when the item is gone (deleted from ⋯ or elsewhere): a page
            // about nothing goes back where it came from.
            if (open) return;
            if (hasPageBehind()) router.back();
            else router.push('/');
          }}
        />
      </div>
      <PickDaySheet />
    </PhonePage>
  );
}
