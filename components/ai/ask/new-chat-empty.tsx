'use client';

import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { BLANK_CHIPS, OpenerChips } from '@/components/ai/opener-chips';
import { buildChatOpeners, NEW_CHAT_OPENERS, type ChatOpener } from '@/lib/ai-openers';
import { askNew, newChat } from '@/lib/open-chat';
import { bindingKey, useRailStore, type AskSurface, type ComposerBinding } from '@/lib/rail-store';
import { useOpenerContext } from '@/hooks/use-opener-context';

/**
 * The suggestions over a new chat's box: Ask home's two, then "Help me
 * start…" (lib/ai-openers.ts, `NEW_CHAT_OPENERS` and `includeStart`), under
 * the same blank page (ask-blank.tsx), so a new chat over a conversation and
 * Ask's home read as one place. A sending chip starts its conversation titled
 * with its label, not its long prompt (`askNew`); "Help me start…" (`mode:
 * 'prefill'`) fills this draft's box instead, ahead of anything typed there
 * already, and hands it the caret.
 *
 * A draft has no row until its first turn is saved, so a new chat left unsent
 * leaves nothing behind.
 */
export function NewChatChips({ binding, surface = 'desktop' }: { binding: ComposerBinding; surface?: AskSurface }) {
  const { ctx, minutesNow } = useOpenerContext();
  const openers = useMemo(
    () =>
      ctx && minutesNow !== null
        ? buildChatOpeners(ctx, { max: NEW_CHAT_OPENERS, minutesNow, includeStart: true })
        : [],
    [ctx, minutesNow]
  );

  const choose = (opener: ChatOpener) => {
    if (opener.mode === 'prefill') {
      // The chips sit beside a live box: words already typed there are kept,
      // after the sentence's start, never replaced by it.
      const rail = useRailStore.getState();
      const key = bindingKey(binding);
      const typed = rail.drafts[key] ?? '';
      if (!typed.trim()) rail.setDraft(key, opener.prompt);
      else if (!typed.startsWith(opener.prompt)) rail.setDraft(key, opener.prompt + typed.trimStart());
      rail.focusComposer(binding);
      return;
    }
    askNew(opener.prompt, { title: opener.label, isMobile: surface === 'phone' });
  };

  return <OpenerChips openers={openers} onPick={choose} className={BLANK_CHIPS} />;
}

/**
 * "+" in an Ask header: a new chat pushed over the view, its box focused. Back
 * from it hands focus back here (`data-ask-focus`).
 */
export function NewChatButton({
  surface = 'desktop',
  className,
  iconClassName,
}: {
  surface?: AskSurface;
  /** Replaces the header button's look (the phone's K5 key). */
  className?: string;
  iconClassName?: string;
}) {
  return (
    <button
      type="button"
      data-testid="ask-new-chat"
      data-ask-focus="new-chat"
      aria-label="New chat"
      title="New chat"
      onClick={() => newChat(surface === 'phone', { returnFocus: 'new-chat' })}
      className={
        className ??
        'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'
      }
    >
      <Plus className={iconClassName ?? 'size-4'} aria-hidden />
    </button>
  );
}
