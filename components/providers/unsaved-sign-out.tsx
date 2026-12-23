'use client';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useSignOutQuestion } from '@/lib/sign-out';

/** Asked before a sign-out that would lose changes the server has not had (lib/sign-out.ts). */
export function UnsavedSignOut() {
  const ask = useSignOutQuestion((s) => s.ask);
  if (!ask) return null;
  const one = ask.count === 1;
  return (
    <AlertDialog open onOpenChange={(open) => !open && ask.answer(false)}>
      <AlertDialogContent data-testid="unsaved-sign-out">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {one ? '1 change hasn’t synced yet' : `${ask.count} changes haven’t synced yet`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {one ? 'It is' : 'They are'} only saved on this device. If you sign out now, {one ? 'it' : 'they'} will be
            lost. Stay signed in and {one ? 'it' : 'they'} will sync the next time you open your planner online.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay signed in</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => ask.answer(true)}>
            Sign out and lose {one ? 'it' : 'them'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
