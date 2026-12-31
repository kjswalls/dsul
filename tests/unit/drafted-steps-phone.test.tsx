import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * Drafted subtasks on the phone (components/planner/drafted-steps.tsx, Kirby
 * 2026-12-31): a dashed box and the words; box or swipe right keeps, swipe left
 * discards; Clear and Keep all in the tab on the field; Redo typed there.
 */
vi.mock('@/lib/db', async (original) => {
  const real = await original<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn(async () => []) : v]));
});
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

import { FootSlot } from '@/components/notices/tucked-notice';
import { DraftedSteps } from '@/components/planner/drafted-steps';
import { BoundComposer } from '@/components/ai/bound-composer';
import { useUndoToast } from '@/hooks/use-undo-toast';
import { usePlannerStore } from '@/lib/planner-store';
import { useProposalStore } from '@/lib/proposal-store';
import { usePrepPacksStore } from '@/lib/prep-packs-store';
import { useUndoStripStore } from '@/lib/undo-strip-store';
import type { Item } from '@/lib/planner-types';
import { CONNECTED_MODEL, seedAI } from './helpers/ai-fixtures';

const BIG = { type: 'task', id: 'big', title: 'hang up trip map', status: 'pending', isScheduled: false, order: 0 } as unknown as Item;
const STEPS = ['pick a wall', 'find a hammer', 'hang it'];
const request = vi.fn(async () => {});
const dismiss = vi.fn(() => useProposalStore.setState({ status: 'idle', proposal: null, lastRequest: null } as never));
let unseed = () => {};

const lastRequest = { intent: 'breakdown', itemId: 'big', surface: 'item:big' };

function Page() {
  useUndoToast();
  return (
    <>
      <DraftedSteps item={BIG} phone head={null} />
      <FootSlot />
      <BoundComposer variant="dock" surface="phone" binding={{ kind: 'item', itemId: 'big' }} placeholder="Ask about this" label={false} />
    </>
  );
}
function show() {
  useProposalStore.setState({
    status: 'ready',
    proposal: { id: 'p1', summary: '', operations: STEPS.map((title) => ({ kind: 'create', itemType: 'task', title, parentItemId: 'big' })) },
    lastRequest,
  } as never);
  return render(<Page />);
}
const kids = () =>
  usePlannerStore.getState().items.filter((i) => (i as { parentItemId?: string }).parentItemId === 'big').map((i) => i.title);
const drafts = () =>
  screen.queryAllByTestId('drafted-step').map((r) => (r.querySelector('textarea') as HTMLTextAreaElement).value);
const tab = () => screen.getByTestId('drafted-steps-tab');
const swipe = (row: number, dx: number) => {
  const el = screen.getAllByTestId('draft-swipe')[row];
  const at = (x: number) => ({ clientX: x, clientY: 10 });
  fireEvent.touchStart(el, { touches: [at(200)] });
  fireEvent.touchMove(el, { touches: [at(200 + Math.sign(dx) * 20)] });
  fireEvent.touchMove(el, { touches: [at(200 + dx)] });
  const word = screen.queryByTestId('swipe-word')?.textContent;
  fireEvent.touchEnd(el, { changedTouches: [at(200 + dx)] });
  act(() => void vi.advanceTimersByTime(250));
  return word;
};

beforeEach(() => {
  vi.useFakeTimers();
  unseed = seedAI(CONNECTED_MODEL);
  usePlannerStore.setState({ userId: null, isLoading: false, userTimezone: 'UTC', items: [BIG], tasks: [BIG] as never, habits: [], projects: [], goals: [] });
  useProposalStore.setState({ request, dismiss } as never);
  usePrepPacksStore.setState({ packs: {}, available: true, preparing: {}, tried: {} });
  useUndoStripStore.setState({ entry: null });
  request.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
});
afterEach(() => {
  cleanup();
  unseed();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('drafted subtasks on the phone', () => {
  it('asks once, in the tab on the field, and keeps them all with one Undo', () => {
    show();
    expect(tab()).toHaveTextContent('3 steps to keep?');
    fireEvent.click(screen.getByRole('button', { name: 'Keep all' }));
    expect(kids()).toEqual(STEPS);
    expect(tab()).toHaveTextContent('3 subtasks added');
    // Said there, so the undo row doesn't say it again over the top.
    expect(useUndoStripStore.getState().entry).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(kids()).toEqual([]);
    expect(drafts()).toEqual(STEPS);
    expect(useUndoStripStore.getState().entry).toBeNull();
  });

  it('keeps on a swipe right, discards on a swipe left, and lets a short one go', () => {
    show();
    expect(swipe(1, 150)).toBe('Keep');
    expect(kids()).toEqual(['find a hammer']);
    expect(drafts()).toEqual(['pick a wall', 'hang it']);
    expect(swipe(0, -150)).toBe('Discard');
    expect(drafts()).toEqual(['hang it']);
    swipe(0, -40);
    expect(drafts()).toEqual(['hang it']);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(drafts()).toEqual(['pick a wall', 'hang it']);
    expect(kids()).toEqual(['find a hammer']);
  });

  it('keeps on a tap of the box, still offers Keep all, then asks again', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Keep: pick a wall' }));
    expect(kids()).toEqual(['pick a wall']);
    expect(tab()).toHaveTextContent('Subtask added');
    expect(screen.getByRole('button', { name: 'Keep all' })).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(6100));
    expect(tab()).toHaveTextContent('2 steps to keep?');
  });

  it('clears them, and Undo brings them back', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(drafts()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(drafts()).toEqual(STEPS);
  });

  it('discards a row emptied and left', () => {
    show();
    const box = screen.getAllByRole('textbox', { name: /^Step/ })[0];
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(drafts()).toEqual(['find a hammer', 'hang it']);
  });

  it('takes what to change from the field, and only while they are up', () => {
    show();
    const box = screen.getByTestId('chat-dock-input');
    expect(box).toHaveAttribute('placeholder', 'Say what to change');
    fireEvent.change(box, { target: { value: 'I rent, no nails' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(request).toHaveBeenCalledWith('breakdown', expect.stringMatching(/pick a wall; find a hammer; hang it.*I rent, no nails/), 'big');
    expect(box).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box).toHaveAttribute('placeholder', 'Ask about this');
  });

  it('says it is drafting there too, with Stop', () => {
    useProposalStore.setState({ status: 'loading', proposal: null, lastRequest } as never);
    render(<Page />);
    expect(tab()).toHaveTextContent('Drafting subtasks');
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(dismiss).toHaveBeenCalled();
  });
});
