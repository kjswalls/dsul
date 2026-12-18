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
 * Marks (an element answers to every mark on it and on its ancestors, so a
 * checkbox inside a draggable row is both):
 *   tap     a checkbox, a row key (Next day, Skip): its click. Not its
 *           pointerdown, unless a `drag` mark above lets that through too.
 *   rename  a row title: its double-click, which opens the rename field.
 *   drag    a row, a block, a resize handle: presses and hovers, so dnd-kit,
 *           a resize and the hover keys work; never the click, which would open
 *           the item, nor the right-click menu.
 *   field   the rename field: everything, so it types, selects and commits.
 *
 * Keys are the one place the gate is narrow on purpose. Focus can now sit inside
 * the view (a checkbox takes it on click), and a key stopped here never reaches
 * the document's own shortcuts (Ctrl+K and the rest). So only the keys a row or
 * a sensor acts on are stopped; the rest pass through to the document.
 */

export type PreviewOkMark = 'tap' | 'rename' | 'drag' | 'field';

/** What a `drag` mark lets through: a press, its release, the hover around it. */
const DRAG_EVENTS: ReadonlySet<string> = new Set([
  'pointerdown',
  'pointerup',
  'pointerover',
  'pointerout',
  'mousedown',
  'mouseup',
  'mouseover',
  'mouseout',
  'touchstart',
  'touchend',
]);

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

/** Always let through: see installPreviewEditGate. */
const RELEASES: ReadonlySet<string> = new Set(['pointerup', 'mouseup', 'touchend']);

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

const MARKS: ReadonlySet<string> = new Set(['tap', 'rename', 'drag', 'field']);

/** Every mark on `target` and its ancestors up to `root`. */
function marksOf(target: EventTarget | null, root: Element): Set<PreviewOkMark> {
  const out = new Set<PreviewOkMark>();
  let el: Element | null = target instanceof Element ? target : null;
  while (el && el !== root) {
    const mark = el.getAttribute('data-preview-ok');
    if (mark) for (const m of mark.split(/\s+/)) if (MARKS.has(m)) out.add(m as PreviewOkMark);
    el = el.parentElement;
  }
  return el === root ? out : new Set();
}

/** Whether `type` may pass on an element marked `mark`. Pure, for the tests. */
export function previewEventAllowed(type: string, mark: PreviewOkMark | null): boolean {
  if (mark === 'field') return true;
  if (mark === 'tap') return type === 'click';
  if (mark === 'rename') return type === 'dblclick';
  if (mark === 'drag') return DRAG_EVENTS.has(type);
  return false;
}

const allowedBy = (type: string, marks: Set<PreviewOkMark>): boolean => {
  for (const m of marks) if (previewEventAllowed(type, m)) return true;
  return false;
};

/**
 * Stop every gated event under `root` that no mark lets through. Returns the
 * uninstall. Capture phase, so it runs before React's root listener sees the
 * event bubble and before any element's own handler.
 */
export function installPreviewEditGate(root: Element): () => void {
  const onEvent = (e: Event) => {
    // A release opens nothing by itself (the click does), and a drag in flight
    // ends on the document's pointerup wherever it is let go: over an hour cell
    // or a bucket body, which carry no mark. Stopped there, the drag would stay
    // up with no button held.
    if (RELEASES.has(e.type)) return;
    const marks = marksOf(e.target, root);
    if (allowedBy(e.type, marks)) return;
    if (e.type === 'keydown' || e.type === 'keyup') {
      // A key on a tap mark (Enter or Space on a focused checkbox) keeps its
      // default, which is the click the mark allows.
      if (!ROW_KEYS.has((e as KeyboardEvent).key)) return;
      e.stopPropagation();
      if (!marks.has('tap')) e.preventDefault();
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
