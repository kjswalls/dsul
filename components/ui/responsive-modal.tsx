'use client';

import * as React from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
} from '@/components/ui/drawer';
import { cn } from '@/lib/utils';

/**
 * A modal that renders a centered shadcn Dialog on desktop and a bottom
 * sheet (components/ui/drawer.tsx) on mobile, sharing the exact same children. Lets a single dialog be a
 * premium bottom sheet on phones without forking its content. Desktop output is
 * byte-identical to the plain Dialog (same components, same props).
 */
const MobileCtx = React.createContext(false);

const UnsavedCtx = React.createContext<((unsaved: boolean) => void) | null>(null);

/**
 * Rendered inside a ResponsiveModal, says its form holds typed text. A sheet
 * goes with one flick, so on the phone every way out but the form's own then
 * asks first. The desktop dialog is unchanged.
 */
function ModalUnsaved({ when }: { when: boolean }) {
  const tell = React.useContext(UnsavedCtx);
  React.useEffect(() => {
    tell?.(when);
    return () => tell?.(false);
  }, [tell, when]);
  return null;
}

function ResponsiveModal({
  open,
  onOpenChange,
  isMobile,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * For callers that mount this fresh per open (ItemDialog's wrapper): pin the
   * breakpoint from a hook instance that has already settled. useIsMobile
   * starts undefined and settles in an effect, so a freshly-mounted modal
   * would first-commit the desktop Dialog open, then swap Root to the Drawer —
   * tearing down and rebuilding the entire open surface on a phone. Callers
   * that stay mounted across opens can omit it.
   */
  isMobile?: boolean;
  children: React.ReactNode;
}) {
  const settledIsMobile = useIsMobile();
  const mobile = isMobile ?? settledIsMobile;
  const Root = mobile ? Drawer : Dialog;
  const unsaved = React.useRef(false);
  const tellUnsaved = React.useCallback((next: boolean) => {
    unsaved.current = next;
  }, []);
  const [asking, setAsking] = React.useState(false);
  // Closed under the question (a type switch, a save): nothing left to ask.
  if (asking && !open) setAsking(false);
  // Refused, the sheet springs back to its rest (hooks/use-phone-sheet.ts).
  const change = (next: boolean) => {
    if (!next && mobile && unsaved.current) setAsking(true);
    else onOpenChange(next);
  };
  return (
    <MobileCtx.Provider value={mobile}>
      <UnsavedCtx.Provider value={tellUnsaved}>
        <Root open={open} onOpenChange={change}>
          {children}
        </Root>
        {mobile && (
          <AlertDialog open={asking && open} onOpenChange={setAsking}>
            <AlertDialogContent data-testid="discard-confirm">
              <AlertDialogHeader>
                <AlertDialogTitle>Discard this?</AlertDialogTitle>
                <AlertDialogDescription>What you typed will be lost.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep editing</AlertDialogCancel>
                <AlertDialogAction variant="destructive" data-testid="discard-confirm-yes" onClick={() => onOpenChange(false)}>
                  Discard
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </UnsavedCtx.Provider>
    </MobileCtx.Provider>
  );
}

/** Kills the enter animation on the desktop card and its scrim. */
const NO_ENTER = 'data-[state=open]:!animate-none';

/** `className` styles the desktop DialogContent; mobile is a bottom sheet with
 *  its own scroll + safe-area. Extra props (onKeyDown, etc.) pass to both.
 *  `overlayClassName` is desktop-only — the sheet keeps the shared scrim.
 *  `instant` skips the enter animation on both, for a surface that is taking
 *  over from one already on screen (the "new" dialog's type switch). */
function ResponsiveModalContent({
  className,
  children,
  overlayClassName,
  instant = false,
  showCloseButton,
  ...props
}: React.ComponentProps<typeof DialogContent> & { instant?: boolean }) {
  const isMobile = React.useContext(MobileCtx);
  if (isMobile) {
    return (
      <DrawerContent
        instant={instant}
        {...props}
      >
        {/* With a bar, up under the grabber's strip, as SheetBar sits. */}
        <div className="overflow-y-auto overflow-x-hidden px-4 has-[[data-sheet-handle]]:-mt-2 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
          {children}
        </div>
      </DrawerContent>
    );
  }
  return (
    <DialogContent
      className={cn(className, instant && NO_ENTER)}
      overlayClassName={cn(overlayClassName, instant && NO_ENTER)}
      showCloseButton={showCloseButton}
      {...props}
    >
      {children}
    </DialogContent>
  );
}

/**
 * On the phone, the sheet's bar: title in the middle, close key in the right corner,
 * held at the top while the form scrolls under it. `closable={false}` stills
 * the key while closing would be refused. `plain` keeps the caller's own row.
 */
function ResponsiveModalHeader({
  className,
  children,
  closable = true,
  plain = false,
  ...props
}: React.ComponentProps<'div'> & { closable?: boolean; plain?: boolean }) {
  const isMobile = React.useContext(MobileCtx);
  if (!isMobile || plain) {
    return (
      <DialogHeader className={cn(isMobile && 'text-left', className)} {...props}>
        {children}
      </DialogHeader>
    );
  }
  return (
    <div
      data-sheet-handle=""
      className="bg-modal sticky top-0 z-10 -mx-4 mb-1 grid shrink-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 px-4 pb-2"
      {...props}
    >
      <div className="col-start-2 min-w-0 text-center">{children}</div>
      <DrawerClose
        aria-label="Close"
        disabled={!closable}
        className="m-sheet-key size-11 justify-self-end disabled:opacity-40"
      >
        <X className="size-3.5" strokeWidth={2.3} aria-hidden />
      </DrawerClose>
    </div>
  );
}

function ResponsiveModalTitle({ className, ...props }: React.ComponentProps<typeof DialogTitle>) {
  const isMobile = React.useContext(MobileCtx);
  if (isMobile) return <DrawerTitle className={cn('text-[17px] leading-snug', className)} {...props} />;
  return <DialogTitle className={className} {...props} />;
}

function ResponsiveModalDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogDescription>) {
  const isMobile = React.useContext(MobileCtx);
  const C = isMobile ? DrawerDescription : DialogDescription;
  return <C className={className} {...props} />;
}

function ResponsiveModalFooter({ className, ...props }: React.ComponentProps<'div'>) {
  const isMobile = React.useContext(MobileCtx);
  if (isMobile) return <div className={cn('mt-4 flex justify-between gap-3', className)} {...props} />;
  return <DialogFooter className={className} {...props} />;
}

export {
  ModalUnsaved,
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
};
