import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A row's mark while the phone is selecting: round and ink, so it never reads
 * as the square checkbox with its lime tick that it stands in for. The same
 * 16px footprint, so nothing on the row moves.
 */
export function SelectMark({ on }: { on: boolean }) {
  return (
    <span
      data-testid="item-select-mark"
      data-checked={on ? 'true' : 'false'}
      className={cn(
        'relative z-10 flex size-4 flex-shrink-0 scale-[1.12] items-center justify-center rounded-full',
        on ? 'bg-foreground text-background' : 'inset-ring inset-ring-muted-foreground/45'
      )}
    >
      {on && <Check aria-hidden className="size-2.5" strokeWidth={3.5} />}
      <span className="sr-only">{on ? 'Selected' : 'Not selected'}</span>
    </span>
  );
}
