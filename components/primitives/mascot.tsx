import { cn } from '@/lib/utils';
import './mascot.css';

/**
 * The dot with eyes: dsul's lime square mark with a face, idling ("just
 * vibing": slow glances, a blink, a breath). The ink look from the pixel
 * mascot rounds, beveled body, one idle face. Decorative, so it is hidden from
 * assistive tech; the screen around it says what it needs to.
 *
 * First used on the sign-in screen (2026-12-23). Rules from the mascot
 * rounds: never on rows or in Ask (it is not the AI), never a nudge.
 */
export function Mascot({ size = 56, className }: { size?: number; className?: string }) {
  return (
    <div
      className={cn('mascot', className)}
      style={{ width: size, height: size }}
      aria-hidden
      data-testid="mascot"
    >
      <div className="mascot-body" />
      <div className="mascot-face">
        <span className="mascot-eye" data-side="l" />
        <span className="mascot-eye" data-side="r" />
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
    </div>
  );
}
