/**
 * Signing out on purpose, from any of its buttons.
 *
 * Changes still waiting to reach the server (lib/unsaved.ts) belong to the
 * account that is leaving, and nobody else may be shown or keep them. So they
 * are tried once more, and if some still wait the person is asked. A session
 * that ends by itself never comes here, and what was waiting stays for the next
 * sign-in.
 */
import { create } from 'zustand';
import { toast } from 'sonner';
import { flushSettings } from './settings-service';
import { createClient } from './supabase';
import { useSessionUserStore } from './session-user-store';
import { discardUnsaved, sendUnsaved, unsavedIds, unsavedWritten, useUnsaved } from './unsaved';
import { markDiscard, unsavedOnDisk } from './unsaved-disk';
import { usePlannerStore } from './planner-store';

/** The question on screen, or null. Drawn by components/providers/unsaved-sign-out.tsx. */
export const useSignOutQuestion = create<{ ask: { count: number; answer: (leave: boolean) => void } | null }>(
  () => ({ ask: null }),
);

const TRY_MS = 2_500;

/** True once signed out. False when the person stayed, or it could not be done. */
export async function signOutOnPurpose(): Promise<boolean> {
  const userId = usePlannerStore.getState().userId ?? useSessionUserStore.getState().user?.id ?? null;
  // The disk as well as this tab: Settings opened by its own address never
  // loads the planner, and another tab may be keeping something.
  const waitingIds = async () =>
    new Set([...(userId ? await unsavedOnDisk(userId) : []), ...(useUnsaved.getState().waiting > 0 ? unsavedIds() : [])]);
  let leaving = false;
  if ((await waitingIds()).size > 0) {
    await Promise.race([sendUnsaved(), new Promise((resolve) => setTimeout(resolve, TRY_MS))]);
    await unsavedWritten();
    const count = (await waitingIds()).size;
    if (count > 0) {
      const leave = await new Promise<boolean>((answer) => useSignOutQuestion.setState({ ask: { count, answer } }));
      useSignOutQuestion.setState({ ask: null });
      if (!leave) return false;
      leaving = true;
    }
  }
  // Settings writes are debounced 500ms. Anything still buffered has to land
  // while the session is alive, or RLS rejects it and the change is lost.
  await flushSettings();
  // The sign-out may take the page away before the discard below has run.
  if (leaving && userId) await markDiscard(userId, true);
  const { error } = (await createClient().auth.signOut()) ?? {};
  if (error) {
    // The session is still here (no network, usually), so nothing is thrown away.
    if (leaving && userId) await markDiscard(userId, false);
    toast.error('Couldn’t sign you out', { description: 'Check your connection and try again.' });
    return false;
  }
  if (userId) await discardUnsaved(userId);
  return true;
}
