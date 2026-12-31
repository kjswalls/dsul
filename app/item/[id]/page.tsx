'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useDetailId } from '@/lib/use-detail-id';
import { useStepDayParam } from '@/lib/step-day';
import type { Item } from '@/lib/planner-types';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ItemDialogState } from '@/components/planner/item-dialog';
import { ItemDetailSections } from '@/components/planner/item-detail-sections';
import { ItemConversation } from '@/components/ai/item-conversation';
import { BandSquare } from '@/components/planner/item-bands';
import { usePlannerStore } from '@/lib/planner-store';
import { selectPlannerSettled } from '@/lib/planner-ready';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useIsMobile } from '@/hooks/use-mobile';
import { PhoneOrDesktopFrame } from '@/components/mobile/phone-page';
import { DetailPageLoading } from '@/components/primitives/detail-page-loading';
import { PhoneItemPage } from '@/components/mobile/phone-item-page';

/**
 * The item page — stage 3 of the surface (dialog → panel → page,
 * memory/plans/item-surface-growth.md). A deep-linkable route for when the
 * item IS the work: its fields, subtasks on the left, the thread on the right
 * (when something can answer in it; otherwise one column).
 *
 * THE FIELDS EDIT IN PLACE (Kirby, 2026-09-27). The page used to read the
 * properties out as static bands with an Edit button that opened the panel
 * beside them; now it lays the panel's own body into the page
 * (`presentation="inline"`), so the title, notes and every property chip are
 * the controls — the same autosave, the same clears — with nothing to open or
 * close. Subtasks and the thread stay the page's own (withDetailSections off,
 * so the editor does not mount a second live copy).
 *
 * Auth follows the app's client-side model: the root layout's
 * SupabaseProvider hydrates the store when a session exists. With none stored
 * it sends the page to /login, keeping this item as ?redirect=; a stored one it
 * cannot use leaves the page with no items, on the not-found state with a
 * sign-in link.
 */

/* ItemDialog is the app's largest component and drags react-day-picker in
   behind it, so it stays its own chunk: the page's frame paints first and the
   editor arrives with it. `ssr: false` because the page has no session
   server-side to render an item from anyway. */
const ItemDialog = dynamic(
  () => import('@/components/planner/item-dialog').then((m) => m.ItemDialog),
  { ssr: false }
);

/** The sections, on the planner day the page was opened from (`?day=`). Its own part: it draws only once the item has, never in the prerendered shell. */
function PageSections({ item, canChat }: { item: Item; canChat: boolean }) {
  const stepDay = useStepDayParam();
  return <ItemDetailSections item={item} stepDay={stepDay} conversationElsewhere={canChat} agentStatusElsewhere />;
}

export default function ItemPage() {
  const id = useDetailId();
  const router = useRouter();
  /* Field selectors, not the whole store — `usePlannerStore()` bare
     re-renders on every set() anywhere. Selecting the item itself narrows it
     further: `find` returns the same object until that one row changes.
     Only once SETTLED: the look-only preview (reached by client navigation
     from `/`) holds cached rows, and the inline editor below autosaves. Until
     then the page reads as loading. */
  const item = usePlannerStore((s) =>
    selectPlannerSettled(s) ? s.items.find((i) => i.id === id) : undefined
  );
  const userId = usePlannerStore((s) => s.userId);
  const isLoading = usePlannerStore((s) => s.isLoading);
  // Opened from this browser's copy (planner-store): the server's answer
  // replaces what the editor was seeded from, so it is seeded again.
  const isOffline = usePlannerStore((s) => s.isOffline);
  // The thread column exists only while something can answer in it.
  const { canChat } = useAICapabilities();
  // The phone opens the item in its own frame (mobile overhaul phase 4).
  const isMobile = useIsMobile();

  /* Keyed on the id alone. The editor re-reads the live item from the store on
     every render; a fresh payload per write would read as a RETARGET and
     re-seed the draft under the cursor mid-edit. */
  const itemKey = item?.id;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const editState = useMemo<ItemDialogState | null>(() => (item ? { mode: 'edit', item } : null), [itemKey, isOffline]);

  if (!item || !editState) {
    // initializeStore stamps userId BEFORE the items fetch resolves, so
    // "signed in" alone doesn't mean "loaded" — without the isLoading check a
    // valid deep link flashes the not-found copy for the whole fetch.
    const settled = !!userId && !isLoading;
    if (!settled) {
      return (
        <DetailPageLoading
          shape="item"
          entity={{ kind: 'item', id }}
          userId={userId}
          signInHref={`/login?redirect=${encodeURIComponent(`/item/${id ?? ''}`)}`}
          testId="phone-item-page-missing"
        />
      );
    }
    const message = (
      <main className="mx-auto flex max-w-lg flex-col items-start gap-4 px-6 py-16">
        <h1 className="text-foreground text-lg font-semibold">Item not found</h1>
        <p className="text-muted-foreground text-sm">
          {isOffline
            ? 'It isn’t on this device yet. It will open when you’re back online.'
            : 'It may have been deleted, or the link is from another account.'}
        </p>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/">Open dsul</Link>
          </Button>
          {!userId && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/login?redirect=${encodeURIComponent(`/item/${id ?? ''}`)}`}>
                Sign in
              </Link>
            </Button>
          )}
        </div>
      </main>
    );
    return <PhoneOrDesktopFrame testId="phone-item-page-missing">{message}</PhoneOrDesktopFrame>;
  }

  if (isMobile) return <PhoneItemPage key={String(isOffline)} item={item} />;

  const config = getItemTypeConfig(itemTypeName(item));

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-8 pt-[max(2rem,env(titlebar-area-height,0px))]">
      <nav className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Link
          href="/"
          className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
        >
          <ChevronLeft className="size-3.5" />
          dsul
        </Link>
        <span>/</span>
        <span className="text-foreground inline-flex items-center gap-1.5 font-medium">
          <BandSquare color={config.accent} />
          {config.label}
        </span>
      </nav>

      {/* The heading is the editor's title field; this keeps one for the outline. */}
      <h1 className="sr-only">{item.title}</h1>

      <div className="max-w-prose" data-testid="item-page-editor">
        {/* The panel's body, in the page's flow. onOpenChange(false) only
            fires here when the item is gone — deleted from its own ⋯ or from
            anywhere else — and a page about nothing goes home. */}
        <ItemDialog
          key={String(isOffline)}
          presentation="inline"
          state={editState}
          withDetailSections={false}
          onOpenChange={(open) => {
            if (!open) router.push('/');
          }}
        />
      </div>

      {/* Two columns only with a thread to fill the second: an empty 340px
          rail beside the subtasks would be a column for a feature that is off.
          The second column is the item's timeline and conversation, one stream. */}
      <div
        className={
          canChat
            ? 'grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]'
            : 'grid items-start gap-8'
        }
      >
        <PageSections item={item} canChat={canChat} />
        {canChat && <ItemConversation item={item} mode="inline" tall className="lg:border-border lg:border-l lg:pl-6" />}
      </div>
    </main>
  );
}
