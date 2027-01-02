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
 *   open    a row or a block: its click, which opens the item (phase 4: the
 *           panel takes a few fields while the cached planner shows).
 *   field   the rename field, a panel field: everything, so it types and commits.
 *   fold    a routine's or project's fold head: its click, which folds or
 *           unfolds it. Only the view changes (view-store), nothing is queued.
 *           Like `open`, it never reaches a control inside the head (the
 *           name, which opens the container), so the chevron carries `tap`.
 *   swipe   the phone's Buckets: a finger landing on its open space, so a
 *           sideways swipe still walks the parts. Never one on a row, a
 *           control or anything with a mark of its own.
 *
 * Keys are the one place the gate is narrow on purpose. Focus can now sit inside
 * the view (a checkbox takes it on click), and a key stopped here never reaches
 * the document's own shortcuts (Ctrl+K and the rest). So only the keys a row or
 * a sensor acts on are stopped; the rest pass through to the document.
 */

export type PreviewOkMark = 'tap' | 'rename' | 'drag' | 'open' | 'field' | 'fold' | 'swipe';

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

/** Strict mode's extra events, on a field with no mark. */
const STRICT_ONLY = ['beforeinput', 'paste', 'cut', 'drop'] as const;
const STRICT_EVENTS: ReadonlySet<string> = new Set([...STRICT_ONLY, 'mousedown', 'pointerdown', 'touchstart']);

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(target.type);
  return false;
}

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

const MARKS: ReadonlySet<string> = new Set(['tap', 'rename', 'drag', 'open', 'field', 'fold', 'swipe']);

/** Marks that count only when no control sits between the target and the mark. */
const ROW_ONLY: ReadonlySet<string> = new Set(['open', 'fold']);

/**
 * A control of its own: a click on it is its own act, never the row's open.
 * dnd-kit gives a draggable `role="button"` with `aria-roledescription=
 * "draggable"`: that is the row or block pane itself, not a control inside it.
 */
const CONTROL = 'button, a[href], input, select, textarea, [role="button"], [role="menuitem"], [role="checkbox"]';
/** Rows on the phone, whose touches are their own (lib/tab-swipe.ts). */
const PHONE_ROW = '[data-phone-row], [data-ghost-row]';
const DRAGGABLE = '[aria-roledescription="draggable"]';

/**
 * Every mark on `target` and its ancestors up to `root`. `open` is the one
 * exception: it counts only when no control sits between the target and the
 * marked row, so a row's own unmarked keys (a braindump Delete, a ⋯ that opens
 * a sheet) do not take its click. `swipe` is stricter: open space only.
 */
function marksOf(target: EventTarget | null, root: Element): Set<PreviewOkMark> {
  const out = new Set<PreviewOkMark>();
  let el: Element | null = target instanceof Element ? target : null;
  let underControl = false;
  let onRow = false;
  while (el && el !== root) {
    const mark = el.getAttribute('data-preview-ok');
    if (mark) {
      for (const m of mark.split(/\s+/)) {
        if (!MARKS.has(m) || (ROW_ONLY.has(m) && underControl)) continue;
        if (m === 'swipe' && (underControl || onRow || out.size > 0)) continue;
        out.add(m as PreviewOkMark);
      }
    }
    if (el.matches(CONTROL) && !el.matches(DRAGGABLE)) underControl = true;
    if (el.matches(PHONE_ROW)) onRow = true;
    el = el.parentElement;
  }
  return el === root ? out : new Set();
}

/** A click with a modifier selects (Ctrl/⌘, Shift) rather than opens. */
const modified = (e: Event): boolean => {
  const m = e as MouseEvent;
  return !!(m.metaKey || m.ctrlKey || m.shiftKey || m.altKey);
};

/** Whether `type` may pass on an element marked `mark`. Pure, for the tests. */
export function previewEventAllowed(type: string, mark: PreviewOkMark | null): boolean {
  if (mark === 'field') return true;
  if (mark === 'tap') return type === 'click';
  if (mark === 'rename') return type === 'dblclick';
  if (mark === 'drag') return DRAG_EVENTS.has(type);
  if (mark === 'open') return type === 'click';
  if (mark === 'fold') return type === 'click';
  if (mark === 'swipe') return type === 'touchstart';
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
export function installPreviewEditGate(root: Element, opts: { strict?: boolean } = {}): () => void {
  const strict = opts.strict === true;
  const onEvent = (e: Event) => {
    // STRICT (the item panel): a field with no mark takes no focus and no text.
    // Its mousedown is cancelled, so a click never puts the caret in it, and a
    // field reached by Tab takes no key, input, paste or drop.
    if (strict && isEditable(e.target) && !marksOf(e.target, root).has('field')) {
      if (STRICT_EVENTS.has(e.type) || e.type === 'keydown' || e.type === 'keyup') {
        // Escape and Tab still leave the field: blocked, Tab would trap focus in it.
        const key = (e as KeyboardEvent).key;
        if (e.type === 'keydown' && (key === 'Escape' || key === 'Tab')) return;
        e.stopPropagation();
        e.preventDefault();
        return;
      }
    }
    // A release opens nothing by itself (the click does), and a drag in flight
    // ends on the document's pointerup wherever it is let go: over an hour cell
    // or a bucket body, which carry no mark. Stopped there, the drag would stay
    // up with no button held.
    if (RELEASES.has(e.type)) return;
    const marks = marksOf(e.target, root);
    // `open` lets a plain click through; Ctrl/⌘- and Shift-click build a
    // multi-selection whose verbs the store refuses.
    if (e.type === 'click' && marks.has('open') && modified(e) && !marks.has('tap') && !marks.has('field'))
      marks.delete('open');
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
  const types = strict ? [...GATED_EVENTS, ...STRICT_ONLY] : [...GATED_EVENTS];
  for (const type of types) root.addEventListener(type, onEvent, true);
  return () => {
    for (const type of types) root.removeEventListener(type, onEvent, true);
  };
}
