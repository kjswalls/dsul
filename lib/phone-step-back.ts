import { stepBackFrame } from '@/lib/phone-sheet';

/**
 * Moves the page behind a full phone sheet back a little, as iOS does (Kirby,
 * 2026-12-28). hooks/use-phone-sheet.ts says how far each open sheet has pushed
 * it; the furthest one wins, so a sheet over a sheet moves the page once.
 *
 * Written onto each `.mobile-ground` on screen and never as a variable on
 * <html>: an inherited property re-styles every row of the planner per frame.
 * Everything comes off again at 0, since a transform makes the frame the
 * containing block of whatever is `fixed` inside it.
 */

/** On a frame while it is moved. What measures the frame's own box waits for it to go. */
export const STEPPED_BACK = 'data-stepped-back';

const pushes = new Map<object, { amount: number; sheetTop: number }>();
let grounds: HTMLElement[] = [];

/** The frames being shown: the planner kept hidden behind a page is not one, nor is a dialog that wears the class. */
const findGrounds = () =>
  [...document.querySelectorAll<HTMLElement>('.mobile-ground')].filter(
    (el) => !el.closest('[role="dialog"]') && (el.checkVisibility?.() ?? true)
  );

function clear(el: HTMLElement) {
  el.removeAttribute(STEPPED_BACK);
  el.style.transform = '';
  el.style.borderRadius = '';
}

/** `amount` is 0 (in place) to 1 (all the way back); 0 also forgets the sheet. */
export function pushPageBack(sheet: object, amount: number, sheetTop: number): void {
  if (amount > 0) pushes.set(sheet, { amount, sheetTop });
  else if (!pushes.delete(sheet)) return;

  let furthest = { amount: 0, sheetTop };
  for (const p of pushes.values()) if (p.amount > furthest.amount) furthest = p;
  if (furthest.amount === 0) {
    grounds.forEach(clear);
    grounds = [];
    return;
  }
  // The shell can replace its frame under an open sheet (the skeleton's, on a slow load).
  if (grounds.length === 0 || grounds.some((el) => !el.isConnected)) grounds = findGrounds();
  const f = stepBackFrame(furthest.amount, furthest.sheetTop);
  for (const el of grounds) {
    if (!el.hasAttribute(STEPPED_BACK)) el.setAttribute(STEPPED_BACK, '');
    el.style.transform = `translate3d(0, ${f.y}px, 0) scale(${f.scale})`;
    el.style.borderRadius = `${f.radius}px`;
  }
}
