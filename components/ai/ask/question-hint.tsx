'use client';

import { useContext, useEffect } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { AskMark } from '@/components/ai/ask-mark';
import { ComposerAwakeContext } from '@/components/ai/bound-composer';
import { NeedsYouInbox, useNeedsYouCount } from '@/components/ai/needs-you/needs-you-badge';
import { usePrepQuestions } from '@/components/ai/needs-you/prep-asker-card';
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { useNeedsYouStore } from '@/lib/needs-you-store';

/**
 * What waits on the user, on Ask's blank page: one line tucked behind the
 * box's top edge, the undo notice's own size (globals.css `.ask-hint`), there
 * only while something waits (Kirby, 2026-12-31; the cards used to sit on the
 * page itself). A press opens the questions: a floating sheet on the phone, a
 * card over the box on the desktop. Both are the inbox the Ask key's count
 * opens (lib/needs-you-store.ts), so a grid block's question lands here too
 * while Ask is up.
 */
function useHint() {
  const { open, groups, prep } = useNeedsYouCount();
  const prepFirst = usePrepQuestions()[0];
  const pending = useNeedsYouStore((s) => s.pending);
  const inbox = useNeedsYouStore((s) => s.inbox.open);
  const awake = useContext(ComposerAwakeContext);
  const hostInbox = useNeedsYouStore((s) => s.hostInbox);
  const any = prep > 0 || groups.length > 0;

  // The anchor for the inbox while it is on screen; the inbox shuts with it,
  // unless another anchor took over in the same breath.
  const hosting = awake && any;
  useEffect(() => {
    if (!hosting) return;
    const release = hostInbox();
    return () => {
      release();
      queueMicrotask(() => {
        const s = useNeedsYouStore.getState();
        if (s.hosts === 0 && s.inbox.open) s.closeInbox();
      });
    };
  }, [hosting, hostInbox]);

  const title =
    prep > 0 ? prepFirst?.title : groups.flatMap((g) => g.items).find((item) => !pending[item.id])?.title;
  return {
    // Still drawn under an open inbox whose last answer can yet be undone.
    shown: any && (open > 0 || inbox),
    inbox: inbox && awake,
    words: open === 1 && title ? `A question about “${title}”` : open === 0 ? 'Answered' : `${open} questions for you`,
  };
}

function HintLine({ words, expanded }: { words: string; expanded: boolean }) {
  return (
    <button
      type="button"
      data-testid="question-hint"
      data-ask-focus="needs-you"
      aria-haspopup="dialog"
      aria-expanded={expanded}
      // The box keeps its caret, and on the phone its keyboard, under a press.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const s = useNeedsYouStore.getState();
        if (s.inbox.open) s.closeInbox();
        else s.openInbox();
      }}
      className="ask-hint"
    >
      <AskMark className="size-3" />
      <span className="min-w-0 flex-1 truncate">{words}</span>
      <ChevronRight aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
    </button>
  );
}

const onOpenChange = (next: boolean) => {
  const s = useNeedsYouStore.getState();
  if (next) s.openInbox();
  else s.closeInbox();
};

/** The rail's: around the box, so the card stands over both at their width. */
export function QuestionHintRail({ children }: { children: React.ReactNode }) {
  const hint = useHint();
  return (
    <Popover open={hint.shown && hint.inbox} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <div className="flex flex-col">
          {hint.shown && <HintLine words={hint.words} expanded={hint.inbox} />}
          {children}
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        align="center"
        sideOffset={8}
        data-testid="needs-you-inbox"
        aria-label="Questions for you"
        style={{ width: 'var(--radix-popover-trigger-width)' }}
        className="q-ground flex max-h-[min(70vh,640px)] flex-col overflow-y-auto rounded-[18px] p-0 shadow-[var(--shadow-elev-lg)]"
        // The line toggles the card itself; a press there is not a click away.
        onInteractOutside={(e) => {
          if ((e.target as Element | null)?.closest?.('[data-testid="question-hint"]')) e.preventDefault();
        }}
      >
        <NeedsYouInbox />
      </PopoverContent>
    </Popover>
  );
}

/** The phone's: in the dock, behind the field, opening a floating sheet. */
export function QuestionHintDock() {
  const hint = useHint();
  return (
    <>
      {hint.shown && <HintLine words={hint.words} expanded={hint.inbox} />}
      <Drawer open={hint.shown && hint.inbox} onOpenChange={onOpenChange}>
        <DrawerContent grouped hug data-testid="needs-you-inbox" aria-describedby={undefined}>
          <DrawerTitle className="sr-only">Questions for you</DrawerTitle>
          {/* Level with the asker's line, 16px from the corner like every sheet's. */}
          <div className="absolute top-3 right-4 z-[12]">
            <DrawerClose aria-label="Close" className="m-sheet-key size-11">
              <X className="size-3.5" strokeWidth={2.3} aria-hidden />
            </DrawerClose>
          </div>
          <div className="-mt-5 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-[max(4px,env(safe-area-inset-bottom))]">
            <NeedsYouInbox />
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
