'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import './mascot.css';

/** How long a tap keeps it happy. */
const HAPPY_MS = 2400;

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
  className,
}: {
  size?: number;
  look?: 'lime' | 'frost';
  playful?: boolean;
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
      data-mood={happy ? 'happy' : undefined}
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
      {frost && <i className="mascot-led" />}
    </div>
  );
}
