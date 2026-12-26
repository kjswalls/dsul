/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ModalUnsaved,
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from '@/components/ui/responsive-modal';

afterEach(cleanup);

function show({ isMobile, unsaved, closable }: { isMobile: boolean; unsaved: boolean; closable?: boolean }) {
  const onOpenChange = vi.fn();
  render(
    <ResponsiveModal open onOpenChange={onOpenChange} isMobile={isMobile}>
      <ResponsiveModalContent>
        <ModalUnsaved when={unsaved} />
        <ResponsiveModalHeader closable={closable}>
          <ResponsiveModalTitle>New project</ResponsiveModalTitle>
          <ResponsiveModalDescription>Make one.</ResponsiveModalDescription>
        </ResponsiveModalHeader>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
  return onOpenChange;
}

const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }));

describe('leaving a form with typed text', () => {
  it('asks first on the phone, and Keep editing keeps it', () => {
    const onOpenChange = show({ isMobile: true, unsaved: true });
    close();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Keep editing'));
    expect(screen.queryByTestId('discard-confirm')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('closes on Discard', () => {
    const onOpenChange = show({ isMobile: true, unsaved: true });
    close();
    fireEvent.click(screen.getByTestId('discard-confirm-yes'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes at once with nothing typed, and on the desktop', () => {
    const phone = show({ isMobile: true, unsaved: false });
    close();
    expect(phone).toHaveBeenCalledWith(false);
    cleanup();
    const desktop = show({ isMobile: false, unsaved: true });
    close();
    expect(desktop).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('discard-confirm')).toBeNull();
  });

  it('stills the close key while closing would be refused', () => {
    show({ isMobile: true, unsaved: false, closable: false });
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
