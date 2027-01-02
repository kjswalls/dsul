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

  it('lets a finger on a swipe ground through on open space only', () => {
    const open = document.createElement('div');
    const phoneRow = document.createElement('div');
    phoneRow.setAttribute('data-phone-row', '');
    const key = document.createElement('button');
    root.firstElementChild!.setAttribute('data-preview-ok', 'swipe');
    row.append(open, phoneRow, key);
    expect(fire(open, 'touchstart').reached).toBe(true);
    expect(fire(open, 'click').reached).toBe(false);
    expect(fire(open, 'pointerdown').reached).toBe(false);
    for (const el of [phoneRow, key, box]) expect(fire(el, 'touchstart').reached).toBe(false);
  });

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

describe('a draggable row', () => {
  let root: HTMLDivElement;
  let row: HTMLDivElement;
  let box: HTMLButtonElement;
  let del: HTMLButtonElement;
  let uninstall: () => void;

  beforeEach(() => {
    root = document.createElement('div');
    row = document.createElement('div');
    row.setAttribute('data-preview-ok', 'drag');
    box = document.createElement('button');
    box.setAttribute('data-preview-ok', 'tap');
    del = document.createElement('button');
    row.append(box, del);
    root.append(row);
    document.body.append(root);
    uninstall = installPreviewEditGate(root);
  });
  afterEach(() => {
    uninstall();
    root.remove();
  });

  const reaches = (el: Element, type: string) => {
    const hit = vi.fn();
    el.addEventListener(type, hit);
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    el.removeEventListener(type, hit);
    return hit.mock.calls.length > 0;
  };

  it('takes the press that starts a drag, and the hover, but never the click that opens it', () => {
    expect(reaches(row, 'pointerdown')).toBe(true);
    expect(reaches(row, 'mouseover')).toBe(true);
    expect(reaches(row, 'click')).toBe(false);
    expect(reaches(row, 'contextmenu')).toBe(false);
  });

  it('lets a marked key inside it click, and an unmarked one (Delete) not', () => {
    expect(reaches(box, 'click')).toBe(true);
    expect(reaches(del, 'click')).toBe(false);
    // Pressed, the unmarked key is the row's press: it may start a drag, not delete.
    expect(reaches(del, 'pointerdown')).toBe(true);
  });
});

describe('a release', () => {
  it('always gets through, so a drag let go over an unmarked hour cell ends', () => {
    const root = document.createElement('div');
    const cell = document.createElement('div');
    root.append(cell);
    document.body.append(root);
    const uninstall = installPreviewEditGate(root);
    const doc = vi.fn();
    document.addEventListener('pointerup', doc);
    try {
      cell.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      expect(doc).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('pointerup', doc);
      uninstall();
      root.remove();
    }
  });
});

describe('strict (the item panel)', () => {
  let root: HTMLDivElement;
  let notes: HTMLTextAreaElement;
  let title: HTMLInputElement;
  let uninstall: () => void;

  beforeEach(() => {
    root = document.createElement('div');
    notes = document.createElement('textarea');
    title = document.createElement('input');
    title.setAttribute('data-preview-ok', 'field');
    root.append(notes, title);
    document.body.append(root);
    uninstall = installPreviewEditGate(root, { strict: true });
  });
  afterEach(() => {
    uninstall();
    root.remove();
  });

  const send = (el: Element, ev: Event) => {
    const hit = vi.fn();
    el.addEventListener(ev.type, hit);
    const notCancelled = el.dispatchEvent(ev);
    el.removeEventListener(ev.type, hit);
    return { reached: hit.mock.calls.length > 0, cancelled: !notCancelled };
  };

  it('gives an unmarked field (notes) no caret, no keys and no text', () => {
    expect(send(notes, new MouseEvent('mousedown', { bubbles: true, cancelable: true })).cancelled).toBe(true);
    expect(send(notes, new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })).cancelled).toBe(true);
    expect(send(notes, new InputEvent('beforeinput', { bubbles: true, cancelable: true })).cancelled).toBe(true);
    expect(send(notes, new Event('paste', { bubbles: true, cancelable: true })).cancelled).toBe(true);
  });

  it('lets Escape and Tab out of it, so focus is never trapped', () => {
    expect(send(notes, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })).cancelled).toBe(false);
    expect(send(notes, new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })).cancelled).toBe(false);
    expect(
      send(notes, new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })).cancelled,
    ).toBe(false);
  });

  it('lets the title field type', () => {
    expect(send(title, new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })).reached).toBe(true);
    expect(send(title, new InputEvent('beforeinput', { bubbles: true, cancelable: true })).cancelled).toBe(false);
  });
});

describe('the open mark', () => {
  it("lets a row's click open the item", () => {
    expect(previewEventAllowed('click', 'open')).toBe(true);
    expect(previewEventAllowed('contextmenu', 'open')).toBe(false);
  });

  function openRow() {
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-preview-ok="drag open" id="row">
        <div role="button" aria-roledescription="draggable" id="pane"><span id="title">Write</span></div>
        <button id="del"><svg id="icon"></svg></button>
      </div>`;
    document.body.appendChild(root);
    const uninstall = installPreviewEditGate(root);
    const clicked: string[] = [];
    root.addEventListener('click', (e) => clicked.push((e.target as Element).id));
    const click = (id: string, init: MouseEventInit = {}) =>
      root.querySelector(`#${id}`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
    return { root, uninstall, clicked, click };
  }

  it('opens from the row and its draggable pane, never from a control inside it', () => {
    const { root, uninstall, clicked, click } = openRow();
    click('title');
    click('pane');
    click('del');
    click('icon');
    expect(clicked).toEqual(['title', 'pane']);
    uninstall();
    root.remove();
  });

  it('refuses a Ctrl, ⌘ or Shift click, which would select', () => {
    const { root, uninstall, clicked, click } = openRow();
    click('title', { ctrlKey: true });
    click('title', { metaKey: true });
    click('title', { shiftKey: true });
    expect(clicked).toEqual([]);
    uninstall();
    root.remove();
  });
});

describe('the fold mark', () => {
  it('folds from the head and its chevron, never from the name that opens the container', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-preview-ok="fold" id="head">
        <span id="box"></span>
        <button id="name">Daily Chinese</button>
        <button data-preview-ok="tap" id="chevron"><svg id="icon"></svg></button>
      </div>`;
    document.body.appendChild(root);
    const uninstall = installPreviewEditGate(root);
    const clicked: string[] = [];
    root.addEventListener('click', (e) => clicked.push((e.target as Element).id));
    const pressed: string[] = [];
    root.addEventListener('pointerdown', (e) => pressed.push((e.target as Element).id));
    for (const id of ['head', 'box', 'name', 'chevron', 'icon']) {
      root.querySelector(`#${id}`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    // The press stays stopped: the head reorders on that.
    root.querySelector('#head')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(clicked).toEqual(['head', 'box', 'chevron', 'icon']);
    expect(pressed).toEqual([]);
    uninstall();
    root.remove();
  });
});
