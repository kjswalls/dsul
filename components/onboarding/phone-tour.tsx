'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Plus } from 'lucide-react';

import { RelayField } from '@/components/primitives/relay-field';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { openSetup } from '@/lib/open-chat';
import {
  PHONE_TOUR_NEXT,
  PHONE_TOUR_PROVIDERS,
  PHONE_TOUR_SET_UP_AI,
  PHONE_TOUR_SKIP,
  PHONE_TOUR_START,
  phoneTourAI,
  phoneTourCards,
  type PhoneTourAI,
  type PhoneTourCard,
} from '@/lib/phone-tour';
import { usePlannerStore } from '@/lib/planner-store';
import { RELAY } from '@/lib/relay-config';
import { setOnboardingComplete } from '@/lib/user-profile';
import { cn } from '@/lib/utils';

/**
 * The phone's first-run tour, F2 (lib/phone-tour.ts has the why and the
 * words). A full screen over the shell: the relay field across its top under
 * frost (bg 64%, blur 13, app/globals.css `.m-tour-glow`), the dsul name, the
 * card's sample on frosted glass, and at the foot the card's dots, title,
 * words, Next and Skip. It ends on the empty Today, the braindump drawer shut.
 *
 * Every way out writes the same onboarding flag the desktop tour does, so a
 * finished tour on the phone is finished on the computer too, and Replay tour
 * in Settings brings it back.
 *
 * The lime is the Next key's skirt only (the one make action). Nothing here
 * fades through an opacity: a card change slides its words in, and under
 * reduced motion (the OS or dsul's own switch) nothing moves and the field
 * holds still.
 */
export function PhoneTour({ userId, onComplete }: { userId: string; onComplete: () => void }) {
  const caps = useAICapabilities();
  const answer = phoneTourAI(caps);
  // The third card keeps the answer it arrived with while the gate re-reads
  // for a moment, so a flap neither swaps the card nor drops it.
  const [held, setHeld] = useState<PhoneTourAI>(null);
  if (answer !== null && answer !== held) setHeld(answer);
  const ai: PhoneTourAI = answer ?? held;
  const cards = phoneTourCards(ai);
  const [index, setIndex] = useState(0);
  const at = Math.min(index, cards.length - 1);
  const card = cards[at]!;
  const last = at === cards.length - 1;
  const [leaving, setLeaving] = useState(false);
  const animationsEnabled = usePlannerStore((s) => s.animationsEnabled);

  const titleRef = useRef<HTMLHeadingElement>(null);
  const idBase = useId();
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [at]);

  /** Every way out but Set up AI: Today on screen, the drawer shut, the flag written. */
  const finish = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    useMobileNavStore.getState().setActiveTab('today');
    await markDone(userId);
    onComplete();
  }, [leaving, userId, onComplete]);

  /** Set up AI: the phone's setup page on the Ask tab; if the gate stopped offering it, Today. */
  const setUpAI = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    if (!openSetup(true)) useMobileNavStore.getState().setActiveTab('today');
    await markDone(userId);
    onComplete();
  }, [leaving, userId, onComplete]);

  const next = () => (last ? void finish() : setIndex(at + 1));

  // Escape is Skip, as a dialog's close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void finish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finish]);

  if (leaving) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${idBase}-title`}
      aria-describedby={`${idBase}-body`}
      data-testid="phone-tour"
      data-card={card.id}
      className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-background md:hidden"
    >
      {RELAY.dock && (
        <div aria-hidden className="m-tour-glow pointer-events-none absolute inset-x-0 top-0">
          <RelayField
            className="absolute inset-0"
            lightPalette="night"
            focalX={[0.3, 0.6, 0.45][at] ?? 0.45}
            focalY={0.3}
            pitch={20}
            period={7}
            idleIntensity={0.8}
            idleIntensityLight={0.95}
            maxFps={20}
            still={!animationsEnabled}
          />
          <span className="m-tour-frost absolute inset-0" />
        </div>
      )}

      <div className="pt-safe relative flex min-h-0 flex-1 flex-col">
        <p aria-hidden className="mt-[34px] px-[30px] font-serif text-[22px] leading-none text-foreground">
          dsul
        </p>
        <div aria-hidden className="m-tour-sample mx-[26px] mt-[30px] overflow-hidden rounded-[16px] py-2" data-testid="phone-tour-sample">
          <Sample id={card.id} />
        </div>
        <div className="min-h-4 flex-1" />
        <div className="pb-safe px-[30px]">
          <div className="mb-[22px] flex gap-1.5" aria-hidden>
            {cards.map((c, i) => (
              <i key={c.id} className={cn('h-1 w-[18px] rounded-[2px]', i === at ? 'bg-foreground' : 'bg-border')} />
            ))}
          </div>
          <div key={card.id} className="motion-safe:animate-in motion-safe:slide-in-from-right-4 motion-safe:duration-300">
            <h2
              id={`${idBase}-title`}
              ref={titleRef}
              tabIndex={-1}
              className="mb-2.5 font-serif text-[30px] font-medium leading-[1.1] text-foreground outline-none"
            >
              {card.title}
            </h2>
            <p id={`${idBase}-body`} className="mb-[22px] text-[15px] leading-[1.45] text-muted-foreground">
              {card.body}
            </p>
          </div>
          <div className="mb-[44px] flex items-center gap-[18px]">
            <button type="button" data-testid="phone-tour-next" onClick={next} className="m-tour-go">
              {last ? PHONE_TOUR_START : PHONE_TOUR_NEXT}
            </button>
            {!last && (
              <button
                type="button"
                data-testid="phone-tour-skip"
                onClick={() => void finish()}
                className="h-11 px-1 text-[15px] text-muted-foreground"
              >
                {PHONE_TOUR_SKIP}
              </button>
            )}
            {last && card.id === 'byo' && (
              <button
                type="button"
                data-testid="phone-tour-setup"
                onClick={() => void setUpAI()}
                className="h-11 px-1 text-[15px] font-semibold text-foreground"
              >
                {PHONE_TOUR_SET_UP_AI}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The flag write; a failed one still ends the tour (it shows again on the next load). */
async function markDone(userId: string): Promise<void> {
  try {
    await setOnboardingComplete(userId);
  } catch (err) {
    console.warn('[phone-tour] could not save the finished tour:', err);
  }
}

/* ── the samples: drawings, not controls ─────────────────────────────────── */

function Label({ children }: { children: ReactNode }) {
  return <div className="px-4 pb-0.5 pt-1 text-[12.5px] text-muted-foreground">{children}</div>;
}

function Row({ title, ghost, meta }: { title: string; ghost?: boolean; meta?: string }) {
  return (
    <div className="flex h-10 items-center gap-3 px-4 text-[15px] text-foreground">
      <span
        className={cn(
          'size-[18px] flex-none rounded-[5px] border-[1.5px]',
          ghost ? 'border-dashed border-muted-foreground/45' : 'border-muted-foreground/55'
        )}
      />
      <span className={cn('min-w-0 flex-1 truncate', ghost && 'text-muted-foreground')}>{title}</span>
      {meta && <span className="text-[13px] text-muted-foreground">{meta}</span>}
    </div>
  );
}

function Sample({ id }: { id: PhoneTourCard['id'] }) {
  if (id === 'capture') {
    return (
      <>
        <Label>From earlier · 1</Label>
        <Row title="Call the bank" ghost meta="Fri" />
        <Label>Today</Label>
        <Row title="Pay rent" />
        <div className="mx-3 mb-1 mt-2 flex h-[42px] items-center gap-2.5 rounded-[12px] bg-[var(--paper-3,var(--card))] px-1.5 shadow-[0_0_0_0.5px_var(--border)]">
          <span className="flex size-[30px] flex-none items-center justify-center rounded-[9px] bg-muted text-foreground">
            <Plus className="size-4" strokeWidth={2.2} />
          </span>
          <span className="text-[14.5px] text-foreground">renew passport sometime</span>
        </div>
      </>
    );
  }
  if (id === 'braindump') {
    return (
      <>
        <Label>Braindump · 3</Label>
        <Row title="Renew passport" />
        <Row title="Back up the laptop" />
        <Row title="Book a dentist cleaning" />
      </>
    );
  }
  if (id === 'ask') {
    return (
      <>
        <Label>Ask</Label>
        <div className="mb-2 ml-auto mr-4 mt-1.5 w-fit max-w-[80%] rounded-[14px_14px_4px_14px] bg-muted px-3 py-2 text-[14.5px] text-foreground">
          What can I drop today?
        </div>
        <Label>Lighten today by two</Label>
        {['Water the plants', 'Groceries'].map((t) => (
          <div key={t} className="flex items-center gap-2.5 px-4 py-[7px] text-[14.5px] text-foreground">
            <span className="min-w-0 flex-1 truncate">{t}</span>
            <span className="flex items-center gap-1 text-[13px] text-muted-foreground">
              <ArrowRight className="size-3" /> tomorrow
            </span>
          </div>
        ))}
      </>
    );
  }
  return (
    <>
      <Label>Works with</Label>
      <div className="flex flex-wrap gap-2 px-4 pb-2.5 pt-2">
        {PHONE_TOUR_PROVIDERS.map((p) => (
          <span
            key={p}
            className="rounded-[9px] bg-[var(--paper-3,var(--card))] px-[11px] py-1.5 text-[14px] text-foreground shadow-[inset_0_0_0_0.5px_var(--border),0_1px_0_var(--border)]"
          >
            {p}
          </span>
        ))}
      </div>
    </>
  );
}
