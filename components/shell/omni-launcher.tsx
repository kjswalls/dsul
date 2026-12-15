'use client';

import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { ChevronLeft } from 'lucide-react';
import { PhoneTabs } from '@/components/mobile/mobile-bottom-dock';
import { Omnibar, launcherDescription } from '@/components/sidebar/omnibar';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useUIStore } from '@/lib/ui-store';

/**
 * The visual viewport's height while a soft keyboard covers the page, else
 * null: the phone's Search page ends above the keyboard, so its field (at the
 * foot) stays in sight. The mobile shell's rule (components/shell/
 * mobile-shell.tsx useKeyboardSafeHeight): a 120px floor tells a keyboard from
 * Safari's bars, and pinch-zoom is measured out.
 */
function useKeyboardSafeHeight(on: boolean): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return;
    const sync = () => setHeight(window.innerHeight - vv.height * vv.scale > 120 ? vv.height : null);
    sync();
    vv.addEventListener('resize', sync);
    return () => vv.removeEventListener('resize', sync);
  }, [on]);
  return on ? height : null;
}

/**
 * The ⌘K launcher shell: a summoned, centered command + search modal. It hosts
 * the very same <Omnibar> the sidebar dock renders, in variant="launcher" — one
 * core, two shells (see components/sidebar/omnibar.tsx).
 *
 * Opened via the `launcher` ActiveDialog variant (⌘K → the registry's
 * `workspace.focusOmnibar` command on desktop); closed by Escape, the scrim, or
 * — once wired — running an action. The content is deliberately transparent and
 * unpadded so the omnibar's own card is the visible surface rather than a
 * box-in-a-box; DialogContent supplies only the centered position, the scrim,
 * and the focus trap.
 */
export function OmniLauncher() {
  const isOpen = useUIStore((s) => s.activeDialog?.type === 'launcher');
  // Seed for a pre-scoped summon (the `/` binding opens it in command mode).
  const initialQuery = useUIStore((s) =>
    s.activeDialog?.type === 'launcher' ? s.activeDialog.query : undefined,
  );
  const initialCommandId = useUIStore((s) =>
    s.activeDialog?.type === 'launcher' ? s.activeDialog.commandId : undefined,
  );
  const closeDialog = useUIStore((s) => s.closeDialog);
  // The screen-reader line says what the omnibar's placeholder says, so it can
  // only offer to ask when something will answer.
  const { canChat, answererName } = useAICapabilities();
  const isMobile = useIsMobile();
  const keyboardHeight = useKeyboardSafeHeight(isMobile && isOpen);

  if (isMobile) {
    return (
      <Dialog open={isOpen} onOpenChange={(next) => !next && closeDialog()}>
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            const active = document.activeElement;
            if (active && active !== document.body) e.preventDefault();
          }}
          // Search on the phone is a page (mobile overhaul phase 5): the
          // results fill it under a "Search" title and the field sits at its
          // foot, where bar D's field is on every other tab. No entrance fade:
          // the field's glow carries lime, which never fades through a parent.
          style={{ animation: 'none', ...(keyboardHeight ? { height: `${keyboardHeight}px` } : {}) }}
          className="mobile-ground inset-0 top-0 left-0 flex h-dvh max-h-none w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-background p-0 shadow-none sm:max-w-none"
          data-testid="omni-launcher"
          data-launcher-page=""
        >
          <DialogDescription className="sr-only">
            {`${launcherDescription(canChat, answererName)}.`}
          </DialogDescription>
          <div className="grid shrink-0 grid-cols-[42px_1fr_42px] items-center px-[var(--m-inset,14px)] pt-[var(--m-keys-top,10px)] pb-2">
            <button
              type="button"
              aria-label="Close search"
              data-testid="omni-launcher-close"
              onClick={closeDialog}
              className="flex size-[42px] items-center justify-center rounded-[12px] bg-[var(--paper-3)] text-foreground shadow-[0_1px_2px_rgb(0_0_0/6%)]"
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <DialogTitle className="text-center text-[17px] font-semibold">Search</DialogTitle>
          </div>
          {isOpen && (
            <div className="min-h-0 flex-1">
              <Omnibar
                variant="launcher"
                page
                pageTabsBelow
                initialQuery={initialQuery}
                initialCommandId={initialCommandId}
              />
            </div>
          )}
          {/* Bar D's tabs under the field, as on every other tab (Kirby,
              2026-12-15): Search is a tab, so the others stay one tap away. */}
          <div data-testid="search-page-tabs" className="shrink-0 px-[var(--m-inset,14px)] pb-[var(--m-bar-bottom)]">
            <PhoneTabs />
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && closeDialog()}>
      <DialogContent
        showCloseButton={false}
        // Escape is staged by the omnibar (clear the argument chip → clear a
        // typed query → close). Radix's DismissableLayer runs its Escape handler
        // in the document CAPTURE phase, before the omnibar input's bubble-phase
        // onKeyDown, and would otherwise dismiss on the FIRST press. preventDefault
        // here makes DismissableLayer skip its onDismiss (it guards on
        // !defaultPrevented), handing Escape to the omnibar, which closes via
        // ui-store when there's nothing left to clear.
        onEscapeKeyDown={(e) => e.preventDefault()}
        // A command that moved focus on purpose (Walk Atlas onto its Next,
        // an editor onto its field) keeps it: Radix would otherwise hand focus
        // back to whatever held it before the summon, a beat later, when the
        // content unmounts. Only a close that left focus on <body> restores.
        onCloseAutoFocus={(e) => {
          const active = document.activeElement;
          if (active && active !== document.body) e.preventDefault();
        }}
        // Anchor the bar's top a little above centre so the whole bar + panel
        // ASSEMBLY reads balanced — the panel drops below and its optical centre
        // lands ~mid-viewport (overrides DialogContent's own centering). The
        // omnibar supplies the card surface, so the content stays transparent.
        className="top-[22%] translate-y-0 gap-0 border-0 bg-transparent p-0 shadow-none sm:max-w-xl"
        data-testid="omni-launcher"
      >
        {/* Radix requires a labelled title + description for the dialog; the
            omnibar is the real UI, so both are screen-reader-only. */}
        <DialogTitle className="sr-only">Command launcher</DialogTitle>
        <DialogDescription className="sr-only">
          {`${launcherDescription(canChat, answererName)}.`}
        </DialogDescription>
        {/* Render the omnibar only while open so it MOUNTS FRESH each summon —
            its focus + resting-panel effect keys off mount, and this guarantees
            a fresh mount independent of Radix's content mount/unmount timing. */}
        {isOpen && (
          <Omnibar variant="launcher" initialQuery={initialQuery} initialCommandId={initialCommandId} />
        )}
      </DialogContent>
    </Dialog>
  );
}
