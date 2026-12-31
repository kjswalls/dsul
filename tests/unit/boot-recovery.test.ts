// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOT_GRACE_MS, BOOT_RECOVERY, BOOT_RETRY_KEY, BOOT_RETRY_MS, BOOTED_ATTR, markBooted } from '@/lib/boot-recovery';

/** The script that reloads a page that cannot start (lib/boot-recovery.ts), run as the page runs it. */

const ORIGIN = 'https://do.dsul.test';
const JS = `${ORIGIN}/_next/static/chunks/a.js`;

/** A window of its own per run, so no listener outlives its test. */
function boot() {
  const win = new EventTarget();
  const reload = vi.fn();
  new Function('window', 'location', BOOT_RECOVERY)(win, { origin: ORIGIN, reload });
  const fail = (tag: string, props: object) => {
    const event = new Event('error');
    Object.defineProperty(event, 'target', { value: Object.assign(document.createElement(tag), props) });
    win.dispatchEvent(event);
  };
  return { reload, fail, load: () => win.dispatchEvent(new Event('load')) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000_000);
  sessionStorage.clear();
  document.documentElement.removeAttribute(BOOTED_ATTR);
});

describe('a page that cannot start', () => {
  it('reloads once when a script or stylesheet of the build is gone', () => {
    const page = boot();
    page.fail('script', { src: JS });
    page.fail('script', { src: JS });
    expect(page.reload).toHaveBeenCalledTimes(1);
    sessionStorage.clear();
    const styles = boot();
    styles.fail('link', { rel: 'stylesheet', href: `${ORIGIN}/_next/static/css/a.css` });
    expect(styles.reload).toHaveBeenCalledTimes(1);
  });

  it('does not loop when the reload fails too, and may try again much later', () => {
    boot().fail('script', { src: JS });
    const second = boot();
    second.fail('script', { src: JS });
    expect(second.reload).not.toHaveBeenCalled();
    vi.setSystemTime(1_000_000_000 + BOOT_RETRY_MS);
    const later = boot();
    later.fail('script', { src: JS });
    expect(later.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads when nothing was heard and the app never started', () => {
    const page = boot();
    page.load();
    vi.advanceTimersByTime(BOOT_GRACE_MS - 1);
    expect(page.reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('leaves a started app alone', () => {
    const page = boot();
    page.load();
    markBooted();
    page.fail('script', { src: JS });
    vi.advanceTimersByTime(BOOT_GRACE_MS);
    expect(page.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(BOOT_RETRY_KEY)).toBeNull();
  });

  it('ignores files that are not the build’s, and errors that are not files', () => {
    const page = boot();
    page.fail('script', { src: 'https://elsewhere.test/_next/static/a.js' });
    page.fail('script', { src: `${ORIGIN}/_vercel/insights/script.js` });
    page.fail('link', { rel: 'preload', href: JS });
    page.fail('img', { src: JS });
    expect(page.reload).not.toHaveBeenCalled();
  });
});
