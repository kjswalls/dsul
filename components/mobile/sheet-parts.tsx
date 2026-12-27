'use client';

import type { ComponentType, ReactNode, Ref, SVGProps } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

import { DrawerClose, DrawerTitle } from '@/components/ui/drawer';
import { cn } from '@/lib/utils';

/**
 * What goes inside a phone sheet, so each one reads as the same iOS sheet
 * (Kirby's pick, 2026-12-25): a bar with a quiet key on the left and the
 * title in the middle, then rows gathered into rounded cards on the sheet's
 * ground. The sheet itself is components/ui/drawer.tsx, opened with `grouped`.
 */

type Icon = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number | string }>;

/** The key closes the sheet, or goes back a level when there is one behind. */
export function SheetBar({
  title,
  note,
  onBack,
  backLabel = 'Back',
  backTestId,
  backRef,
  action,
}: {
  title: ReactNode;
  /** A quiet line under the title: what the sheet is about to act on. */
  note?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  backTestId?: string;
  backRef?: Ref<HTMLButtonElement>;
  /** One quiet word across from the key, like Reset. */
  action?: ReactNode;
}) {
  return (
    <div
      data-sheet-handle=""
      className={cn(
        'grid shrink-0 items-center gap-2 px-4 pb-3',
        action ? 'grid-cols-[60px_minmax(0,1fr)_60px]' : 'grid-cols-[44px_minmax(0,1fr)_44px]'
      )}
    >
      {onBack ? (
        <button type="button" ref={backRef} data-testid={backTestId} aria-label={backLabel} onClick={onBack} className="m-sheet-key size-11">
          <ChevronLeft className="size-[18px] -translate-x-px" strokeWidth={2.3} aria-hidden />
        </button>
      ) : (
        <DrawerClose aria-label="Close" className="m-sheet-key size-11">
          <X className="size-3.5" strokeWidth={2.3} aria-hidden />
        </DrawerClose>
      )}
      <div className="min-w-0 text-center">
        <DrawerTitle className="truncate text-[17px] leading-snug">{title}</DrawerTitle>
        {note && <p className="truncate text-xs text-muted-foreground">{note}</p>}
      </div>
      {action && <div className="-mr-2 justify-self-end">{action}</div>}
    </div>
  );
}

/** The part of a sheet that scrolls, clear of the home indicator. */
export function SheetBody({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-[max(16px,env(safe-area-inset-bottom))]',
        className
      )}
      {...props}
    />
  );
}

/** Rows in one rounded card, hairlines between them. */
export function SheetGroup({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <div className="flex shrink-0 flex-col">
      {label && <div className="px-3.5 pb-1.5 pt-1 text-[13px] font-medium text-muted-foreground">{label}</div>}
      <div className={cn('m-sheet-group', className)}>{children}</div>
    </div>
  );
}

export const SHEET_ROW_CLASS =
  'flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-[15px] text-foreground transition-colors active:bg-accent';

/** One thing to do, or (with `leads`) somewhere to go. */
export function SheetAction({
  icon: Icon,
  label,
  trail,
  leads = false,
  danger = false,
  onClick,
  testId,
}: {
  icon: Icon;
  label: string;
  trail?: string;
  leads?: boolean;
  danger?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button type="button" data-testid={testId} onClick={onClick} className={cn(SHEET_ROW_CLASS, danger && 'text-destructive')}>
      <Icon className={cn('size-[18px] shrink-0', !danger && 'text-muted-foreground')} strokeWidth={1.75} aria-hidden />
      <span className="flex-1">{label}</span>
      {trail && <span className="shrink-0 text-xs text-muted-foreground">{trail}</span>}
      {leads && <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" strokeWidth={1.75} aria-hidden />}
    </button>
  );
}
