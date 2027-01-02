'use client';

import { RelayField } from '@/components/primitives/relay-field';
import { usePlannerStore } from '@/lib/planner-store';
import { RELAY } from '@/lib/relay-config';
import { cn } from '@/lib/utils';

/**
 * The relay field under frosted glass at the top of a blank chat, the field the
 * phone's Settings page wears (Kirby, 2027-01-02, in place of the aurora
 * tiles). It starts at the very top, behind the header's line, and is gone by
 * the greeting. While the phone's keyboard is up the frost thickens, so the
 * field keeps moving at about half strength (app/globals.css, .ask-glow).
 *
 * Laid in the view, behind its scroller, so the page's bounce never moves it
 * and the foot never cuts it. Frost and a mask, never an opacity: the field's
 * lime keeps its strength.
 */
export function AskGlow({ phone }: { phone: boolean }) {
  const animationsEnabled = usePlannerStore((s) => s.animationsEnabled);
  if (!RELAY.beacon) return null;
  return (
    <div
      aria-hidden
      data-ask-glow=""
      className={cn(
        'ask-glow pointer-events-none absolute inset-x-0 -z-10 overflow-hidden',
        // Up under the status bar, or behind the rail's header (the column clips the rest).
        phone ? 'top-[calc(-1*env(safe-area-inset-top,0px))]' : '-top-20'
      )}
    >
      <RelayField
        className="absolute inset-0"
        lightPalette="night"
        focalY={-0.1}
        pitch={20}
        period={7}
        idleIntensity={0.7}
        idleIntensityLight={0.85}
        maxFps={20}
        still={!animationsEnabled}
      />
      <span className="ask-glow-frost absolute inset-0" />
    </div>
  );
}
