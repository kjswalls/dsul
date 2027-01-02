'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import './mascot.css';

/** How long a tap keeps it happy. */
const HAPPY_MS = 2400;

/**
 * What vin is doing (mascot round 13, Kirby 2027-01-02). The AI's work first:
 * `thinking` (eyes drift up, relay tiles pop like a thought), `pondering` (a
 * little hand rubs his chin), `researching` (a lens sweeps, the eyes follow),
 * `writing` (a pencil writes lines under him, top line first as HE reads it,
 * so right to left for us), `forward` (he nudges a ticked card along). Then
 * everyday ones: `brushing`, `workout`, `coffee`, `sleeping`. `asleep` folds
 * him into his power light, which slides to the middle and grows into today's
 * breathing lime square; any other mood unfolds him back out of it.
 * Frost only: the lime sign-in face has no props.
 */
export type MascotMood =
  | 'happy'
  | 'thinking'
  | 'pondering'
  | 'researching'
  | 'writing'
  | 'forward'
  | 'brushing'
  | 'workout'
  | 'coffee'
  | 'sleeping'
  | 'asleep';

/** Under this many pixels the plate's detail goes (round 7's size tiers). */
const SMALL_PX = 40;

/**
 * The dot with eyes: dsul's square mark with a face, idling ("just vibing":
 * slow glances, a blink, a breath). Decorative, so it is hidden from assistive
 * tech; the screen around it says what it needs to.
 *
 *  - lime   the sign-in screen's (2026-12-23): the brand square, beveled.
 *  - frost  Ask's blank page (Kirby's pick M1, 2027-01-02): a see-through
 *           keycap like the phone's frosted keys, its face on a sunken plate.
 *           No colour at rest; the relay's colours glow under it only while it
 *           is happy.
 *
 * `playful`: a tap makes it happy for a moment. Rules from the mascot rounds:
 * never on rows, never a nudge, never sad.
 */
export function Mascot({
  size = 56,
  look = 'lime',
  playful = false,
  mood,
  className,
}: {
  size?: number;
  look?: 'lime' | 'frost';
  playful?: boolean;
  /** Set from outside, it wins over a tap's happy moment. */
  mood?: MascotMood;
  className?: string;
}) {
  // Counts taps, so a second one while happy starts the moment over.
  const [happy, setHappy] = useState(0);
  useEffect(() => {
    if (!happy) return;
    const t = setTimeout(() => setHappy(0), HAPPY_MS);
    return () => clearTimeout(t);
  }, [happy]);
  const frost = look === 'frost';

  return (
    <div
      className={cn('mascot', className)}
      style={{ width: size, height: size }}
      aria-hidden
      data-testid="mascot"
      data-look={look}
      data-mood={mood ?? (happy ? 'happy' : undefined)}
      data-small={size < SMALL_PX ? '' : undefined}
      onClick={playful ? () => setHappy((n) => n + 1) : undefined}
    >
      {frost && <i className="mascot-glow" />}
      <div className="mascot-body" />
      {frost && <i className="mascot-plate" />}
      <div className="mascot-face">
        {(['l', 'r'] as const).map((side) => (
          <span key={side} className="mascot-eye" data-side={side} />
        ))}
        {frost &&
          (['l', 'r'] as const).map((side) => (
            <svg key={side} className="mascot-arc" data-side={side} viewBox="0 0 24 24">
              <path d="M3 18 Q12 2 21 18" fill="none" stroke="var(--mascot-eye)" strokeWidth={6} strokeLinecap="round" />
            </svg>
          ))}
        {frost && (['l', 'r'] as const).map((side) => <i key={side} className="mascot-blush" data-side={side} />)}
        <svg className="mascot-mouth" viewBox="0 0 24 12">
          <path
            d="M6 3.6 Q12 9.6 18 3.6"
            fill="none"
            stroke="var(--mascot-eye)"
            strokeWidth={4.6}
            strokeLinecap="round"
          />
        </svg>
      </div>
      {frost && <MascotProps />}
      {frost && <i className="mascot-led" />}
    </div>
  );
}

/**
 * Every mood's prop, drawn once in the key's own 100 by 100 box (it may reach
 * past it) and shown by mascot.css for its `data-mood` alone.
 */
function MascotProps() {
  return (
    <svg className="mascot-props" viewBox="0 0 100 100">
      <g data-prop="thinking">
        <rect x="80" y="8" width="6" height="6" rx="1.6" />
        <rect x="88" y="-1" width="8" height="8" rx="2" />
        <rect x="98" y="-12" width="10" height="10" rx="2.6" data-lime="" />
      </g>
      <g data-prop="pondering">
        <g>
          <rect x="53" y="62" width="11" height="8" rx="3.6" />
          <rect x="51" y="60.2" width="4.4" height="5.2" rx="2.2" />
        </g>
      </g>
      <g data-prop="researching">
        <g>
          <line x1="40" y1="47" x2="50" y2="60" />
          <circle cx="31" cy="37" r="12" />
        </g>
      </g>
      <g data-prop="writing">
        <path d="M96 113 h-36" data-line="1" />
        <path d="M96 106 h-26" data-line="2" />
        <g>
          <g transform="translate(-1.5 -3.5)">
            <path d="M99 109 l16 -16 l5 5 l-16 16 z" data-wood="" />
            <path d="M99 109 L97.5 115.5 L104 114 z" data-tip="" />
          </g>
        </g>
      </g>
      <g data-prop="forward">
        <g>
          <rect x="90" y="56" width="20" height="16" rx="3" data-card="" />
          <path d="M95 64 l4 4 l7 -8" data-tick="" />
        </g>
      </g>
      <g data-prop="brushing">
        <g>
          <rect x="51" y="52.2" width="44" height="4.6" rx="2.3" data-handle="" />
          <rect x="43" y="51" width="10" height="7" rx="1.8" />
        </g>
        <circle cx="40" cy="50" r="2.4" data-foam="" />
        <circle cx="36" cy="56" r="1.7" data-foam="" />
        <circle cx="42" cy="61" r="2" data-foam="" />
        <circle cx="56" cy="48" r="1.5" data-foam="" />
      </g>
      <g data-prop="workout">
        <g>
          <rect x="8" y="-12" width="84" height="4" rx="2" data-bar="" />
          <rect x="2" y="-19" width="8" height="18" rx="2" data-plate="" />
          <rect x="90" y="-19" width="8" height="18" rx="2" data-plate="" />
        </g>
      </g>
      <g data-prop="coffee">
        <path d="M104 64 q3 -6 0 -11 q-3 -5 0 -10" data-steam="" />
        <path d="M112 64 q3 -6 0 -11 q-3 -5 0 -10" data-steam="" />
        <rect x="98" y="66" width="20" height="22" rx="4" />
        <path d="M118 71 q8 0 8 7 q0 7 -8 7" data-mug-handle="" />
      </g>
    </svg>
  );
}
