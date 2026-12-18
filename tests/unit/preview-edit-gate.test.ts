import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installPreviewEditGate, previewEventAllowed } from '@/lib/preview-edit-gate';

/**
 * The editable preview's press gate (lib/preview-edit-gate.ts): with `inert`
 * off, only a checkbox's click, a title's double-click and the rename field
 * reach the rows; keys pass on to the document unless a row acts on them.
 */
describe('previewEventAllowed', () => {
  it('lets a checkbox take its click and nothing else', () => {
    expect(previewEventAllowed('click', 'tap')).toBe(true);
    for (const t of ['pointerdown', 'mousedown', 'dblclick', 'contextmenu', 'dragstart', 'touchstart']) {
      expect(previewEventAllowed(t, 'tap')).toBe(false);
    }
  });

  it('lets a title take its double-click only', () => {
    expect(previewEventAllowed('dblclick', 'rename')).toBe(true);
    expect(previewEventAllowed('click', 'rename')).toBe(false);
    expect(previewEventAllowed('pointerdown', 'rename')).toBe(false);
  });

  it('lets the rename field take everything', () => {
    for (const t of ['pointerdown', 'click', 'keydown', 'contextmenu']) expect(previewEventAllowed(t, 'field')).toBe(true);
  });

  it('lets nothing through an unmarked element', () => {
    expect(previewEventAllowed('click', null)).toBe(false);
  });
});

describe('installPreviewEditGate', () => {
  let root: HTMLDivElement;
  let row: HTMLDivElement;
  let box: HTMLButtonElement;
  let title: HTMLParagraphElement;
  let field: HTMLInputElement;
  let uninstall: () => void;

  beforeEach(() => {
    root = document.createElement('div');
    row = document.createElement('div');
    box = document.createElement('button');
    box.setAttribute('data-preview-ok', 'tap');
    title = document.createElement('p');
    title.setAttribute('data-preview-ok', 'rename');
    field = document.createElement('input');
    field.setAttribute('data-preview-ok', 'field');
    row.append(box, title, field);
    root.append(row);
    document.body.append(root);
    uninstall = installPreviewEditGate(root);
  });

  afterEach(() => {
    uninstall();
    root.remove();
  });

  const fire = (el: Element, type: string, init: KeyboardEventInit & MouseEventInit = {}) => {
    const ev = type.startsWith('key')
      ? new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
      : new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    const reached = vi.fn();
    el.addEventListener(type, reached);
    const notCancelled = el.dispatchEvent(ev);
    el.removeEventListener(type, reached);
    return { reached: reached.mock.calls.length > 0, cancelled: !notCancelled };
  };

  it('stops a click on the row and cancels its default', () => {
    const r = fire(row, 'click');
    expect(r.reached).toBe(false);
    expect(r.cancelled).toBe(true);
  });

  it('lets the checkbox click through, but not its pointerdown (the row drags on that)', () => {
    expect(fire(box, 'click').reached).toBe(true);
    expect(fire(box, 'pointerdown').reached).toBe(false);
  });

  it('lets the title double-click through, but not the clicks before it (they open the panel)', () => {
    expect(fire(title, 'dblclick').reached).toBe(true);
    expect(fire(title, 'click').reached).toBe(false);
  });

  it('lets the rename field type', () => {
    expect(fire(field, 'keydown', { key: 'a' }).reached).toBe(true);
    expect(fire(field, 'keydown', { key: 'Enter' }).reached).toBe(true);
    expect(fire(field, 'pointerdown').reached).toBe(true);
  });

  it('stops the keys a row acts on, and passes the rest on to the document', () => {
    const doc = vi.fn();
    document.addEventListener('keydown', doc);
    try {
      expect(fire(row, 'keydown', { key: 'Enter' }).reached).toBe(false);
      expect(doc).not.toHaveBeenCalled();
      fire(row, 'keydown', { key: 'k', ctrlKey: true });
      expect(doc).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', doc);
    }
  });

  it("keeps Enter's default on a focused checkbox, which is the click it allows", () => {
    const r = fire(box, 'keydown', { key: 'Enter' });
    expect(r.reached).toBe(false);
    expect(r.cancelled).toBe(false);
  });

  it('stops nothing once uninstalled', () => {
    uninstall();
    expect(fire(row, 'click').reached).toBe(true);
    uninstall = () => {};
  });
});

describe('hasRoomForIntent', () => {
  it('lets a step join a queued intent when the queue is full', async () => {
    const { usePreviewIntents, hasRoomForIntent, MAX_PREVIEW_INTENTS } = await import('@/lib/preview-intents');
    const intents = Array.from({ length: MAX_PREVIEW_INTENTS }, (_, n) => ({ key: `i${n}|status` }));
    usePreviewIntents.setState({ userId: 'u1', intents: intents as never, lastReplay: null });
    try {
      expect(hasRoomForIntent('u1')).toBe(false);
      expect(hasRoomForIntent('u1', 'new|status')).toBe(false);
      expect(hasRoomForIntent('u1', 'i7|status')).toBe(true);
    } finally {
      usePreviewIntents.setState({ userId: null, intents: [], lastReplay: null });
    }
  });
});
