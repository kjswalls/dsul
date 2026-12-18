/**
 * preview-edit-gate — which presses reach the cached planner while it is
 * editable (memory/plans/interactive-preview.md, phase 2).
 *
 * The look-only preview made the whole view `inert`. An editable one lifts that,
 * and this gate takes its place: one capture listener on the view root that
 * stops every press, key and hover before React (or dnd-kit, or a swipe) sees
 * it, except on an element marked `data-preview-ok` for that kind of event.
 * Underneath, the store still refuses every verb that is not queued
 * (lib/preview-write-guard.ts); the gate is so nothing on screen is a silent
 * no-op, which is the reason the view was inert in the first place.
 *
 * Marks:
 *   tap     a checkbox: its click only. Its pointerdown never bubbled to the
 *           row's drag listeners anyway, and stopping it here keeps it so.
 *   rename  a row title: its double-click only, which opens the rename field.
 *           The two clicks before it, which would open the panel, stop here.
 *   field   the rename field: everything, so it types, selects and commits.
 *
 * Keys are the one place the gate is narrow on purpose. Focus can now sit inside
 * the view (a checkbox takes it on click), and a key stopped here never reaches
 * the document's own shortcuts (Ctrl+K and the rest). So only the keys a row or
 * a sensor acts on are stopped; the rest pass through to the document.
 */

export type PreviewOkMark = 'tap' | 'rename' | 'field';

/** The events the gate stops unless a mark lets them through. */
export const GATED_EVENTS = [
  'pointerdown',
  'pointerup',
  'pointerover',
  'pointerout',
  'mousedown',
  'mouseup',
  'mouseover',
  'mouseout',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'dragstart',
  'touchstart',
  'touchend',
  'keydown',
  'keyup',
] as const;

/** Events whose default the gate also cancels (a native menu, a native drag). */
const CANCELLED = new Set(['click', 'dblclick', 'auxclick', 'contextmenu', 'dragstart']);

/**
 * Keys a row, a menu or a drag sensor acts on. Enter and Space pick a focused row
 * up (dnd-kit's keyboard sensor) or open it; arrows reorder (Alt) or move the
 * drag; ContextMenu, Shift+F10 open the item menu; F2, Delete and Backspace
 * reach item shortcuts. Every other key goes on to the document.
 */
const ROW_KEYS = new Set([
  'Enter',
  ' ',
  'Spacebar',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ContextMenu',
  'F10',
  'F2',
  'Delete',
  'Backspace',
]);

function markOf(target: EventTarget | null, root: Element): PreviewOkMark | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest('[data-preview-ok]');
  if (!el || !root.contains(el)) return null;
  const mark = el.getAttribute('data-preview-ok');
  return mark === 'tap' || mark === 'rename' || mark === 'field' ? mark : null;
}

/** Whether `type` may pass on an element marked `mark`. Pure, for the tests. */
export function previewEventAllowed(type: string, mark: PreviewOkMark | null): boolean {
  if (mark === 'field') return true;
  if (mark === 'tap') return type === 'click';
  if (mark === 'rename') return type === 'dblclick';
  return false;
}

/**
 * Stop every gated event under `root` that no mark lets through. Returns the
 * uninstall. Capture phase, so it runs before React's root listener sees the
 * event bubble and before any element's own handler.
 */
export function installPreviewEditGate(root: Element): () => void {
  const onEvent = (e: Event) => {
    const mark = markOf(e.target, root);
    if (previewEventAllowed(e.type, mark)) return;
    if (e.type === 'keydown' || e.type === 'keyup') {
      // A key on a tap mark (Enter or Space on a focused checkbox) keeps its
      // default, which is the click the mark allows.
      if (!ROW_KEYS.has((e as KeyboardEvent).key)) return;
      e.stopPropagation();
      if (mark !== 'tap') e.preventDefault();
      return;
    }
    e.stopPropagation();
    if (CANCELLED.has(e.type)) e.preventDefault();
  };
  for (const type of GATED_EVENTS) root.addEventListener(type, onEvent, true);
  return () => {
    for (const type of GATED_EVENTS) root.removeEventListener(type, onEvent, true);
  };
}
