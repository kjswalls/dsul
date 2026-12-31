import { getAICapabilities } from '@/lib/ai-connection-store';
import { useNeedsYouStore } from '@/lib/needs-you-store';
import { leaveZen } from '@/lib/open-chat';
import { railModeNow, useRailStore } from '@/lib/rail-store';
import { closeItemPanel } from '@/lib/ui-store';

/**
 * Show what waits on the user, turned to `itemId` where there is a card for
 * it (a grid block's short card, components/ai/needs-you/block-ask.tsx).
 *
 * The inbox opens from whichever anchor is drawn: the Ask key's count, or,
 * with no Ask, the header pill, or, while Ask's blank page is up, the line over
 * its box. With none on screen (Ask shows something else, Zen, or a header row
 * with no room for the key), Ask's home comes up with them open.
 */
export function openNeedsYou(itemId: string | null = null): void {
  const store = useNeedsYouStore.getState();
  if (store.hosts > 0 || !getAICapabilities().canChat) {
    store.openInbox(itemId);
    return;
  }
  if (railModeNow() === 'item') closeItemPanel();
  leaveZen();
  useRailStore.getState().summon({ home: true });
  store.openInbox(itemId);
}
