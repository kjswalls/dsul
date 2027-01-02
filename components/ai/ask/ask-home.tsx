'use client';

import { useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ProposalCard } from '@/components/ai/proposal-card';
import { BoundComposer, ComposerAwakeContext } from '@/components/ai/bound-composer';
import { BLANK_CHIPS, OpenerChips } from '@/components/ai/opener-chips';
import { AskBlank } from '@/components/ai/ask/ask-blank';
import { AskGlow } from '@/components/ai/ask/ask-glow';
import { QuestionHintRail } from '@/components/ai/ask/question-hint';
import { AskFlowNote, ItWorksCard, useItWorksShown } from '@/components/ai/ask/it-works-card';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { buildChatOpeners, HOME_OPENERS, type ChatOpener } from '@/lib/ai-openers';
import { askNew, useChatCardSurface, useChatHostCard } from '@/lib/open-chat';
import { useAgentFreshness } from '@/hooks/use-agent-freshness';
import { useOpenerContext } from '@/hooks/use-opener-context';
import type { ComposerBinding } from '@/lib/rail-store';
import { cn } from '@/lib/utils';

/** Ask home's box: a send starts a new conversation and pushes it (lib/open-chat.ts). */
const HOME: ComposerBinding = { kind: 'home' };

/**
 * Whether the box scrolls with more of it out of sight below: its content
 * taller than it, and not scrolled to the end. Re-read on a scroll, and on any
 * change of size, the box's own or a section's inside it (a card answered,
 * "Show N more"), so it never goes stale while the content moves under it.
 */
function useScrollsBeneath(ref: RefObject<HTMLElement | null>): boolean {
  const [beneath, setBeneath] = useState(false);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setBeneath(box.scrollHeight - box.scrollTop - box.clientHeight > 1);
    measure();
    box.addEventListener('scroll', measure, { passive: true });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sizes?.observe(box);
    for (const el of Array.from(box.children)) sizes?.observe(el);
    // Sections come and go with what they have to say.
    const sections = new MutationObserver((records) => {
      for (const r of records) {
        r.addedNodes.forEach((n) => n instanceof Element && sizes?.observe(n));
        r.removedNodes.forEach((n) => n instanceof Element && sizes?.unobserve(n));
      }
      measure();
    });
    sections.observe(box, { childList: true });
    return () => {
      box.removeEventListener('scroll', measure);
      sizes?.disconnect();
      sections.disconnect();
    };
  }, [ref]);
  return beneath;
}

/**
 * Ask home, the rail's resting view: a blank new chat (Kirby's pick,
 * 2026-12-31: it was busy, with a load line, the questions and a list of AI
 * activity on it). The tiles and the greeting (ask-blank.tsx), then at the
 * foot today's two suggestions, the one line about what waits on you
 * (question-hint.tsx, only while something does) and the box.
 *
 * Three things still speak here, in the greeting's place, which closes up
 * under them: the catch-up card (its surface is 'chat', and this is its one
 * home whenever it is on screen; the docks' catch-up hosts yield to it,
 * lib/open-chat.ts useChatCardHomeShown), "It works." right after a connection
 * lands in this tab, with three of today's openers as live rows
 * (it-works-card.tsx; the foot's chips stand down until it is spent), and why
 * an OpenRouter sign-in came home saved but unanswered (AskFlowNote).
 *
 * The clock is the minute clock (lib/use-now-minutes.ts, through
 * hooks/use-opener-context.ts, which a new chat's chips read too), so the
 * chips turn on the minute. Until it is known (hydration only; Ask mounts
 * behind the AI gate, after it) none show.
 *
 * Fresh without realtime: while Ask is on screen (ComposerAwakeContext is
 * "the rail is visible") the agent columns and the conversation list are
 * re-read on mount and on focus, throttled (hooks/use-agent-freshness.ts).
 *
 * A chip starts a FRESH conversation titled with its label, not its long
 * prompt (`askNew`), and pushes it; the box does the same with what was typed.
 *
 * The foot stays put while a card above it scrolls, and draws a hairline
 * along its top only while some of it is out of sight beneath. A rule, never a
 * mask or an opacity fade: either would dim a lime mark scrolling under it
 * (CLAUDE.md, the lime accent).
 *
 * `variant="mobile"` is the phone's Ask tab: the same home, pushing on the
 * phone's stack, with no box of its own (the dock's bar is the tab's box,
 * "Ask about your day", whose + attaches pictures, and it carries the line
 * about what waits).
 */
export function AskHome({ variant = 'rail' }: { variant?: 'rail' | 'mobile' }) {
  const phone = variant === 'mobile';
  // The phone shows this home while the gate still owes an answer
  // (lib/ask-wait.ts): the page draws, but nothing that asks does.
  const { canChat } = useAICapabilities();
  const asks = !phone || canChat;
  const awake = useContext(ComposerAwakeContext);
  useAgentFreshness(awake);

  const { ctx, minutesNow } = useOpenerContext();

  const openers = useMemo(
    () => (ctx && minutesNow !== null ? buildChatOpeners(ctx, { max: HOME_OPENERS, minutesNow }) : []),
    [ctx, minutesNow]
  );

  const scrollerRef = useRef<HTMLDivElement>(null);
  const beneath = useScrollsBeneath(scrollerRef);
  const itWorks = useItWorksShown();
  // Only the card this page draws: a conversation's plan is the dock's here.
  const hosted = useChatHostCard();
  const card = useChatCardSurface() === 'chat' && hosted && asks;
  const compact = card || itWorks;
  const pick = (opener: ChatOpener) => askNew(opener.prompt, { title: opener.label, isMobile: phone });

  return (
    <div data-ask-home="" className="relative flex min-h-0 flex-1 flex-col">
      {!compact && <AskGlow phone={phone} />}
      <div
        ref={scrollerRef}
        data-ask-scroller=""
        // The phone's Ask line floats over it (ask-tab.tsx); off the phone, nothing.
        data-m-under-head=""
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-1 pb-1"
      >
        {/* data-m-bounce-fill: on the phone the home bounces however short it
            is, as a native scroll view does (globals.css; Kirby, 2026-12-24). */}
        <div data-m-bounce-fill="" className="flex flex-col gap-5">
          {/* While nothing answers yet the dock hosts the card (useAskHomeShown). */}
          {asks && <ProposalCard surface="chat" />}
          <AskBlank phone={phone} compact={compact} />
          <ItWorksCard ctx={ctx} minutesNow={minutesNow} onPick={pick} />
          <AskFlowNote />
        </div>
      </div>
      <div
        data-ask-foot=""
        data-scrolls-beneath={beneath ? 'true' : undefined}
        className={cn(
          // The rule's 1px is always there, transparent at rest, so it never
          // moves the chips as it comes and goes.
          'flex shrink-0 flex-col gap-2 border-t px-3 pt-2 pb-3 transition-colors max-md:px-[var(--m-inset)] max-md:pb-1 duration-150',
          beneath ? 'border-border' : 'border-transparent'
        )}
      >
        {/* The words start on the hint's left edge, whether or not it is there. */}
        {asks && !itWorks && <OpenerChips openers={openers} onPick={pick} className={BLANK_CHIPS} />}
        {!phone && (
          <QuestionHintRail>
            <BoundComposer binding={HOME} />
          </QuestionHintRail>
        )}
      </div>
    </div>
  );
}
