import { cn } from '@/lib/utils';

/** A 16px checkbox's outline, from the middle of its top edge clockwise. */
const BOX = 'M8 .75h3A4.25 4.25 0 0 1 15.25 5v6A4.25 4.25 0 0 1 11 15.25H5A4.25 4.25 0 0 1 .75 11V5A4.25 4.25 0 0 1 5 .75z';

/**
 * The checkbox of a row that isn't kept yet (Kirby's pick "Even dashes",
 * 2026-12-31): twelve equal rounded dashes, the same on every side. Drawn, since
 * a CSS dashed border cuts its corners unevenly at this size. Its colour is
 * globals.css's `[data-drafted-box]`; `className` can name another.
 */
export function DraftBox({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-drafted-box=""
      className={cn('size-4 shrink-0 fill-none stroke-current', className)}
    >
      {/* pathLength 48: a dash and its gap are 4, so three land on each side,
          and half a dash of offset centres the first on the top edge. */}
      <path d={BOX} pathLength={48} strokeWidth={1.3} strokeLinecap="round" strokeDasharray="1.8 2.2" strokeDashoffset={0.9} />
    </svg>
  );
}
