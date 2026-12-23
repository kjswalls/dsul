import type { UserSettingsRow } from './settings-service';

/**
 * The settings row as this browser last knew it, for opening with no network
 * (memory/plans/offline.md, step 2): the last read, with every change since
 * laid over it. `unsent` is what the server has not had, sent by the next
 * read that reaches it.
 */
export interface KeptSettings {
  userId: string;
  row: UserSettingsRow;
  unsent?: Partial<UserSettingsRow>;
}

const KEPT_KEY = 'dsul-settings-kept';

/** Moves with every clear, so a read that began before one writes nothing after it. */
let epoch = 0;
export const keptEpoch = (): number => epoch;

export function readKept(userId: string): KeptSettings | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEPT_KEY) ?? 'null') as KeptSettings | null;
    return kept?.userId === userId && kept.row ? kept : null;
  } catch {
    return null;
  }
}

export function writeKept(kept: KeptSettings): void {
  try {
    window.localStorage.setItem(KEPT_KEY, JSON.stringify(kept));
  } catch {
    // Storage that refuses: the next offline opening has the defaults.
  }
}

/** Another account, or nobody, on this browser (lib/local-state.ts). */
export function clearKeptSettings(): void {
  epoch += 1;
  if (typeof window !== 'undefined') window.localStorage.removeItem(KEPT_KEY);
}
