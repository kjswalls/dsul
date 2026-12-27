'use client'

import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'

import { usePhoneSheet } from '@/hooks/use-phone-sheet'
import { cn } from '@/lib/utils'

/**
 * The phone's sheet: a Radix dialog that looks and moves like an iOS sheet
 * (Kirby, 2026-12-25). At rest it is a card floating clear of the screen's
 * edges; contents too long for that rest at about half and pull up to a full
 * sheet. hooks/use-phone-sheet.ts moves it, lib/phone-sheet.ts holds the
 * numbers. It took vaul's place, whose drag could only close a sheet and went
 * by the drag's average speed rather than the finger's as it lifted.
 *
 * Controlled only: a swipe asks through `onOpenChange(false)`, and an owner
 * that leaves it open gets the sheet back at rest.
 */
type DrawerContext = { open: boolean; autoFocus: boolean; close: () => void }
const Ctx = React.createContext<DrawerContext>({ open: false, autoFocus: false, close: () => {} })

function Drawer({
  open,
  onOpenChange,
  autoFocus = false,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Focus the first control on open, rather than the sheet itself. */
  autoFocus?: boolean
  children?: React.ReactNode
}) {
  return (
    <Ctx.Provider value={{ open, autoFocus, close: () => onOpenChange(false) }}>
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        {children}
      </DialogPrimitive.Root>
    </Ctx.Provider>
  )
}

function DrawerTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="drawer-trigger" {...props} />
}

function DrawerPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="drawer-portal" {...props} />
}

function DrawerClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="drawer-close" {...props} />
}

function DrawerOverlay({
  className,
  sheer = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay> & { sheer?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        // A plain dim, as iOS lays under a sheet: the page behind stays
        // sharp, and there is no blur to composite while the sheet moves. Its
        // opacity follows the sheet. The top padding is the status bar's
        // inset, which the sheet reads from here. m-sheet-away
        // (app/globals.css) only holds it mounted while the sheet leaves.
        'm-sheet-away fixed inset-0 z-50 pt-[env(safe-area-inset-top,0px)] opacity-0',
        sheer ? 'bg-black/15 dark:bg-black/30' : 'bg-black/25 dark:bg-black/50',
        className,
      )}
      {...props}
    />
  )
}

function DrawerContent({
  className,
  children,
  instant = false,
  grouped = false,
  full = false,
  hug = false,
  sheer = false,
  onOpenAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  /** Take over from a sheet already on screen: no rise. */
  instant?: boolean
  /** A tinted ground, for contents gathered into cards (components/mobile/sheet-parts.tsx). */
  grouped?: boolean
  /** Full height only: a pull down closes it. */
  full?: boolean
  /** Always as tall as its contents, for a sheet that opens a part of itself and folds it again. */
  hug?: boolean
  /** A lighter dim, for a sheet whose page behind it is worth watching. */
  sheer?: boolean
}) {
  return (
    <DrawerPortal>
      <SheetSurface className={cn(grouped && 'm-sheet-grouped', className)} instant={instant} full={full} hug={hug} sheer={sheer} onOpenAutoFocus={onOpenAutoFocus} {...props}>
        {children}
      </SheetSurface>
    </DrawerPortal>
  )
}

/**
 * Inside the portal, so it mounts with the elements it moves. `ref` is the
 * portal's own: it watches the sheet's exit through it, so it has to reach
 * the sheet alongside ours.
 */
function SheetSurface({
  ref: portalRef,
  className,
  children,
  instant,
  full,
  hug,
  sheer,
  onOpenAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { instant: boolean; full: boolean; hug: boolean; sheer: boolean }) {
  const { open, autoFocus, close } = React.useContext(Ctx)
  const sheetRef = React.useRef<HTMLDivElement>(null)
  const scrimRef = React.useRef<HTMLDivElement>(null)
  const setSheet = React.useCallback(
    (el: HTMLDivElement | null) => {
      sheetRef.current = el
      if (typeof portalRef === 'function') portalRef(el)
      else if (portalRef) portalRef.current = el
    },
    [portalRef],
  )
  const { toggleHeight } = usePhoneSheet({ sheetRef, scrimRef, open, instant, full, hug, onClose: close })
  return (
    <>
      <DrawerOverlay ref={scrimRef} sheer={sheer} />
      <DialogPrimitive.Content
        ref={setSheet}
        data-slot="drawer-content"
        className={cn(
          // It scrolls itself only when nothing inside it does.
          'm-sheet m-sheet-away group/drawer-content bg-modal fixed z-50 flex flex-col overflow-x-hidden overflow-y-auto overscroll-contain outline-none',
          className,
        )}
        onOpenAutoFocus={(e) => {
          onOpenAutoFocus?.(e)
          if (e.defaultPrevented || autoFocus) return
          e.preventDefault()
          sheetRef.current?.focus({ preventScroll: true })
        }}
        {...props}
      >
        {/* The grabber shows only where there is another height to go to; its
            strip drags the sheet either way. It stops short of the corners,
            where a bar's keys are, and lies over the bar between them. */}
        <div data-sheet-handle="" className="sticky top-0 z-[11] mx-16 flex h-5 shrink-0 justify-center">
          <button
            type="button"
            aria-label="Change sheet height"
            data-testid="sheet-grabber"
            onClick={toggleHeight}
            className="hidden h-6 w-24 justify-center pt-1.5 group-data-[resizable]/drawer-content:flex"
          >
            <span aria-hidden className="bg-muted-foreground/45 h-[5px] w-9 rounded-full" />
          </button>
        </div>
        {children}
      </DialogPrimitive.Content>
    </>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        'flex flex-col gap-0.5 p-4 text-center',
        className,
      )}
      {...props}
    />
  )
}

function DrawerFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn('mt-auto flex flex-col gap-2 p-4', className)}
      {...props}
    />
  )
}

function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="drawer-title"
      className={cn('text-foreground font-semibold', className)}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="drawer-description"
      className={cn('text-muted-foreground text-sm', className)}
      {...props}
    />
  )
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
}
