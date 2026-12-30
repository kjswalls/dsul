'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ArrowRight, Ban, CalendarDays, Inbox } from 'lucide-react';

import type { ItemDialogState } from '@/components/planner/item-dialog';
import { PhoneFootKeys, PhonePage, type FootKey } from '@/components/mobile/phone-page';
import { PickDaySheet } from '@/components/mobile/pick-day-sheet';
import { ITEM_VERBS } from '@/lib/item-verbs';
import { usePickDayStore } from '@/lib/peek-store';
import { canBraindump, canPickDay, canTomorrow, moveToTomorrow, phoneVerbContext } from '@/lib/phone-moves';
import { hasPageBehind } from '@/lib/phone-pages';
import { usePlannerStore } from '@/lib/planner-store';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { CategoryIcon } from '@/lib/category-icons';
import type { Item } from '@/lib/planner-types';

/* The editor is the app's largest component; its own chunk, as on the
   desktop page (app/item/[id]/page.tsx). */
const ItemDialog = dynamic(
  () => import('@/components/planner/item-dialog').then((m) => m.ItemDialog),
  { ssr: false }
);

/**
 * An item as a page on the phone (mobile overhaul phase 4, mock #d-r19 "An
 * item as a page", foot moves bare on frost, F2): the desktop item panel's own body laid
 * into the phone frame (`presentation="inline"` with `phonePage`): the kind
 * chip, the serif title with its box, the property chips, notes, subtasks and
 * attachments, editing in place with the panel's autosave. Its ⋯ menu is the
 * top-right K5 key.
 *
 * The foot keys are the row's sorting moves (lib/phone-moves.ts, the same
 * item verbs the swipes and the peek run): Braindump, Tomorrow, Pick a day,
 * Skip. A move the item cannot take is a dimmed key, so the row of four never
 * shifts under the thumb.
 *
 * The page's caller has already waited for the planner to settle and found
 * the item (the editor autosaves, so it never mounts on a cached row).
 */
export function PhoneItemPage({ item }: { item: Item }) {
  const router = useRouter();
  const [moreHost, setMoreHost] = useState<HTMLDivElement | null>(null);

  /* Keyed on the id alone, as the desktop page keys its own: a fresh payload
     per write would read as a retarget and re-seed the draft mid-edit. */
  const itemKey = item.id;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const editState = useMemo<ItemDialogState>(() => ({ mode: 'edit', item }), [itemKey]);
  const phonePage = useMemo(() => ({ moreHost }), [moreHost]);
  // The top line (P1): the type's own glyph and word, then the title.
  const typeName = itemTypeName(item);
  const typeConfig = getItemTypeConfig(typeName);

  return (
    <PhonePage
      testId="phone-item-page"
      kind={typeConfig.label}
      icon={<CategoryIcon glyph={typeConfig.glyph} name={typeName} className="text-foreground" />}
      title={item.title}
      moreRef={setMoreHost}
      foot={<ItemFootKeys item={item} />}
    >
      <div data-testid="item-page-editor">
        <ItemDialog
          presentation="inline"
          state={editState}
          conversation="none"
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

const ICON = 'size-[19px]';

function ItemFootKeys({ item }: { item: Item }) {
  // Re-read at the press, and re-gated there (the verbs' contract): the render
  // may be a frame behind the store, or behind midnight.
  const live = () => usePlannerStore.getState().items.find((i) => i.id === item.id);
  const ctx = phoneVerbContext(item, null);
  const keys: FootKey[] = [
    {
      id: 'braindump',
      label: 'Braindump',
      icon: <Inbox className={ICON} strokeWidth={1.75} aria-hidden />,
      disabled: !canBraindump(item, ctx),
      onPress: () => {
        const it = live();
        if (!it) return;
        const c = phoneVerbContext(it, null);
        if (canBraindump(it, c)) ITEM_VERBS.braindump.run(it, c);
      },
    },
    {
      id: 'tomorrow',
      label: 'Tomorrow',
      icon: <ArrowRight className={ICON} strokeWidth={1.75} aria-hidden />,
      disabled: !canTomorrow(item, ctx),
      onPress: () => {
        const it = live();
        if (!it) return;
        const c = phoneVerbContext(it, null);
        if (canTomorrow(it, c)) moveToTomorrow(it, c);
      },
    },
    {
      id: 'pick',
      label: 'Pick a day',
      icon: <CalendarDays className={ICON} strokeWidth={1.75} aria-hidden />,
      disabled: !canPickDay(item, ctx),
      onPress: () => usePickDayStore.getState().open(item.id, null),
    },
    {
      id: 'skip',
      label: 'Skip',
      icon: <Ban className={ICON} strokeWidth={1.75} aria-hidden />,
      disabled: !ITEM_VERBS.skip.eligible(item, ctx),
      onPress: () => {
        const it = live();
        if (!it) return;
        const c = phoneVerbContext(it, null);
        if (ITEM_VERBS.skip.eligible(it, c)) ITEM_VERBS.skip.run(it, c);
      },
    },
  ];
  return <PhoneFootKeys keys={keys} label="Moves" />;
}
