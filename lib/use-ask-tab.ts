'use client';

import { useAICapabilities, useAIConnectionStore } from './ai-connection-store';
import type { AICapabilities } from './ai-registry';
import { askPending, askTabDrawn, chatOffered } from './mobile-nav-store';

/**
 * The phone's Ask tab, asked once: the gate (`caps`), whether its answer is
 * still on its way (`pending`), whether the chat tab is offered for real
 * (`offered`), whether the bar draws the tab (`drawn`), and whether a stored
 * `chat` may show as the chat tab (`reachable`: offered, or pending, where Ask
 * says it is still finding your AI, lib/ask-wait.ts). Every surface that draws the bar or reads the tab on
 * screen goes through here so the bar and the page never disagree.
 */
export function useAskTab(): {
  caps: AICapabilities;
  pending: boolean;
  offered: boolean;
  drawn: boolean;
  reachable: boolean;
} {
  const caps = useAICapabilities();
  const pending = useAIConnectionStore((s) => askPending(s.phase));
  const offered = chatOffered(caps);
  return { caps, pending, offered, drawn: askTabDrawn(caps, pending), reachable: offered || pending };
}
