import { create } from 'zustand';

/**
 * The phone's Redo for drafted subtasks (Kirby, 2026-12-31): while a draft is
 * up, the field under the item takes what to change about it, so the draft
 * needs no Redo button of its own. DraftedSteps (components/planner/
 * drafted-steps.tsx) offers this while its rows are on screen and the model can
 * draft again; the item's docked composer (components/ai/bound-composer.tsx)
 * sends its words here instead of into the conversation.
 */
type DraftRedoState = {
  offer: { itemId: string; redo: (what: string) => void } | null;
  set: (offer: NonNullable<DraftRedoState['offer']>) => () => void;
};

export const useDraftRedoStore = create<DraftRedoState>((set) => ({
  offer: null,
  set: (offer) => {
    set({ offer });
    return () => set((s) => (s.offer === offer ? { offer: null } : s));
  },
}));

/** The redo on offer for this item's field, or null. */
export function useDraftRedo(itemId: string | null): ((what: string) => void) | null {
  return useDraftRedoStore((s) => (itemId && s.offer?.itemId === itemId ? s.offer.redo : null));
}

/** What to change, with the draft it is about, as the breakdown's prompt. */
export function redoPrompt(titles: readonly string[], what: string): string {
  const had = titles.map((t) => t.trim()).filter(Boolean);
  return `Break this into a few concrete steps. You drafted these: ${had.join('; ')}. Draft them again with this change: ${what.trim()}`;
}
