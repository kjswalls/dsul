'use client';

import type { ReactNode } from 'react';
import { AskGreeting } from '@/components/ai/ask/ask-greeting';
import { SurfaceHeader } from '@/components/primitives/surface-header';

/**
 * The chat tab while the AI gate's answer is still on its way: the bar draws
 * Ask from the first frame (lib/mobile-nav-store.ts, `askTabDrawn`), so a tap
 * before the answer lands here. Ask's own header and greeting, and nothing
 * that sends: Ask mounts in its place once something answers, and the shell
 * moves to Today if nothing does.
 */
export function AskPendingTab({ headerAccessory }: { headerAccessory?: ReactNode }) {
  return (
    <div data-testid="ask-pending-tab" className="flex h-full min-h-0 flex-col gap-2">
      <SurfaceHeader title="Ask" className="mx-[10px]">
        {headerAccessory}
      </SurfaceHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 pt-1 pb-5">
        <AskGreeting variant="home" />
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Checking your AI connection…
        </p>
      </div>
    </div>
  );
}
