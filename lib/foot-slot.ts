import { create } from 'zustand';

/**
 * Where the tucked notice sits: the top edge of whatever is at the foot of the
 * screen (the phone's add field, a page's foot keys or tabs, the desktop's
 * dock, the planner's own edge with the sidebar shut). Each of those renders a
 * `<FootSlot>` (components/notices/tucked-notice.tsx), and the one mounted
 * last is the one on screen: pages open over the shell, and the shell's own
 * effects are torn down while it is kept hidden behind one.
 */
type FootSlotState = {
  slots: HTMLElement[];
  add: (el: HTMLElement) => () => void;
  /** Something is being said on the slot; whatever rests there steps aside. */
  up: boolean;
};

export const useFootSlotStore = create<FootSlotState>((set) => ({
  slots: [],
  add: (el) => {
    set((s) => ({ slots: [...s.slots, el] }));
    return () => set((s) => ({ slots: s.slots.filter((x) => x !== el) }));
  },
  up: false,
}));
