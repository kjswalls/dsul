import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { cleanup, render } from '@testing-library/react';

/**
 * A detail page's message frame (components/mobile/phone-page.tsx
 * PhoneOrDesktopFrame). The pages are prerendered with no width, so the
 * server's HTML carries both frames and a media query picks (`md`, 768px, the
 * useIsMobile line); a client render after hydration draws only one.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mobile.value }));

import { PhoneOrDesktopFrame } from '@/components/mobile/phone-page';

const message = <main data-testid="msg">Loading…</main>;

afterEach(() => {
  cleanup();
  mobile.value = false;
});

describe('PhoneOrDesktopFrame', () => {
  it('prerenders both frames, the phone one under md and the desktop one box-free from md up', () => {
    const html = renderToString(<PhoneOrDesktopFrame testId="t">{message}</PhoneOrDesktopFrame>);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const phone = doc.querySelector('[data-frame-until-hydrated="phone"]')!;
    const desktop = doc.querySelector('[data-frame-until-hydrated="desktop"]')!;
    expect(phone.className.split(' ')).toEqual(['contents', 'md:hidden']);
    expect(phone.querySelector('[data-phone-page] [data-testid="msg"]')).not.toBeNull();
    expect(desktop.className.split(' ')).toEqual(['hidden', 'md:contents']);
    // The desktop copy is the bare message, no phone chrome around it.
    expect(desktop.querySelector('[data-phone-page]')).toBeNull();
    expect(desktop.firstElementChild?.getAttribute('data-testid')).toBe('msg');
  });

  it('draws only the desktop message once hydrated on a wide screen', () => {
    const { container } = render(<PhoneOrDesktopFrame>{message}</PhoneOrDesktopFrame>);
    expect(container.querySelector('[data-frame-until-hydrated]')).toBeNull();
    expect(container.querySelector('[data-phone-page]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="msg"]')).toHaveLength(1);
  });

  it('draws only the phone frame once hydrated on a phone', () => {
    mobile.value = true;
    const { container } = render(<PhoneOrDesktopFrame testId="t">{message}</PhoneOrDesktopFrame>);
    expect(container.querySelector('[data-frame-until-hydrated]')).toBeNull();
    expect(container.querySelector('[data-phone-page][data-testid="t"] [data-testid="msg"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="msg"]')).toHaveLength(1);
  });
});
