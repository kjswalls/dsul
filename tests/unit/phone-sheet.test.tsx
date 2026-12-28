import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { posAt, releaseSpeed, rubber, settleAt, sheetFrame, sheetRests, sheetTrack, stepBackAt, topAt } from '@/lib/phone-sheet';

const H = 800;
const box = (natural: number, under = 0) => ({ height: H, safeTop: 50, under, natural });
const trackOf = (natural: number, under = 0) => {
  const rests = sheetRests(box(natural, under));
  return { rests, t: sheetTrack(H, under, rests.mini, rests) };
};

describe('where a sheet rests', () => {
  it('a sheet that fits rests at its own height, with no full height', () => {
    expect(sheetRests(box(300))).toEqual({ mini: 300, full: 60, canFull: false });
  });

  it('a longer one can go full, and rests lower at about half', () => {
    const r = sheetRests(box(900));
    expect(r.canFull).toBe(true);
    expect(r.mini).toBeCloseTo(448);
  });

  it('one that hugs stays a card however tall its contents', () => {
    expect(sheetRests({ ...box(900), hug: true })).toEqual({ mini: 800 - 8 - 60, full: 60, canFull: false });
  });

  it('over a keyboard it is what fits between the keys and the status bar', () => {
    expect(sheetRests(box(600, 340)).mini).toBe(800 - 340 - 8 - 60);
  });
});

describe('what is drawn at a position', () => {
  it('floats at rest and is attached at full, running under what covers the foot', () => {
    const { rests, t } = trackOf(900, 80);
    const mini = sheetFrame(1, H, 80, rests.mini, t, true);
    expect(mini).toMatchObject({ bottom: 88, inset: 8, y: 0, pad: 0 });
    const full = sheetFrame(2, H, 80, rests.mini, t, true);
    expect(full).toMatchObject({ bottom: 0, inset: 0, height: H - 60, pad: 80 });
  });

  it('slides away without shrinking', () => {
    const { rests, t } = trackOf(300);
    const f = sheetFrame(0, H, 0, rests.mini, t, false);
    expect(f.height).toBe(300);
    expect(t.mini + f.y).toBeGreaterThan(H);
  });

  it('a top reads back as the position it came from', () => {
    const { t } = trackOf(900);
    for (const q of [0, 0.4, 1, 1.5, 2]) expect(posAt(topAt(q, t), t)).toBeCloseTo(q);
  });
});

describe('the page behind', () => {
  it('steps back only for a full sheet, and past the lower rest where there is one', () => {
    expect(stepBackAt(1, false, false)).toBe(0);
    expect(stepBackAt(1, true, false)).toBe(0);
    expect(stepBackAt(1.5, true, false)).toBe(0.5);
    expect(stepBackAt(1, true, true)).toBe(0.5);
    expect(stepBackAt(2.1, true, true)).toBe(1);
  });
});

describe('letting go', () => {
  const { t } = trackOf(900);

  it('has no rest between full and closed when full is its only height', () => {
    expect(settleAt(t.mini - 60, 0, H, t, true, true)).toBe(2);
    expect(settleAt(t.mini + 60, 0.8, H, t, true, true)).toBe(0);
  });

  it('settles on the nearest rest when still', () => {
    expect(settleAt(t.mini + 30, 0, H, t, true)).toBe(1);
    expect(settleAt(t.full + 30, 0, H, t, true)).toBe(2);
    expect(settleAt(H - 60, 0, H, t, true)).toBe(0);
  });

  it('goes where the finger was sending it', () => {
    expect(settleAt(t.mini + 30, 2, H, t, true)).toBe(0);
    expect(settleAt(t.mini - 30, -2, H, t, true)).toBe(2);
    // A flick from full drops one rest; a hard one closes.
    expect(settleAt(t.full + 30, 1.5, H, t, true)).toBe(1);
    expect(settleAt(t.full + 30, 4, H, t, true)).toBe(0);
  });

  it('a sheet that fits never goes full', () => {
    const fit = trackOf(300).t;
    expect(settleAt(fit.mini - 200, -3, H, fit, false)).toBe(1);
  });

  it('reads the speed at the lift, not over the whole drag', () => {
    const samples = [{ y: 0, t: 0 }, { y: 10, t: 900 }, { y: 50, t: 920 }, { y: 90, t: 940 }];
    expect(releaseSpeed(samples, 940)).toBeCloseTo(2);
    expect(releaseSpeed(samples, 1100)).toBe(0);
  });

  it('gives less the further it is pulled past its top', () => {
    expect(rubber(10)).toBeLessThan(10);
    expect(rubber(400) / 400).toBeLessThan(rubber(100) / 100);
  });
});

function Host({ onClose = () => {}, refuse = false }: { onClose?: () => void; refuse?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <Drawer
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        onClose();
        if (!refuse) setOpen(false);
      }}
    >
      <DrawerContent aria-describedby={undefined} data-testid="sheet">
        <DrawerTitle>Pick a day</DrawerTitle>
        <button type="button">Today</button>
      </DrawerContent>
    </Drawer>
  );
}

const at = (y: number, x = 100) => {
  const touches = [{ clientX: x, clientY: y }];
  return { touches, changedTouches: touches };
};

describe('the sheet', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(H);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** The sheet at rest: with motion off it is there in a frame. */
  const rest = async () => {
    document.documentElement.setAttribute('data-reduce-motion', 'true');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    document.documentElement.removeAttribute('data-reduce-motion');
  };

  /** A drag from y to y in even steps, then the lift. */
  const drag = async (from: number, to: number, stepMs = 16) => {
    await rest();
    let t = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const el = screen.getByText('Today');
    fireEvent.touchStart(el, at(from));
    for (let i = 1; i <= 8; i++) {
      t += stepMs;
      fireEvent.touchMove(el, at(from + ((to - from) * i) / 8));
    }
    fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: 100, clientY: 0 }] });
  };

  it('takes focus itself, so nothing inside is picked by opening', () => {
    render(<Host />);
    expect(screen.getByTestId('sheet')).toHaveFocus();
  });

  it('a fling down asks to close, once', async () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    await drag(500, 700);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('sheet')).toBeNull();
  });

  it('a short slow pull does not', async () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    await drag(500, 540, 100);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a sideways move is not the sheet’s', () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    const el = screen.getByText('Today');
    fireEvent.touchStart(el, at(500));
    fireEvent.touchMove(el, at(504, 160));
    fireEvent.touchMove(el, at(760, 170));
    fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: 100, clientY: 0 }] });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays when its owner says no', async () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} refuse />);
    await drag(500, 700);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
  });

  it('a drag that ends over a button is not a tap on it', async () => {
    const onTap = vi.fn();
    render(<Host refuse />);
    screen.getByText('Today').addEventListener('click', onTap);
    await drag(500, 560);
    fireEvent.click(screen.getByText('Today'));
    expect(onTap).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Today'));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  describe('its height', () => {
    const top = () => {
      const { height, bottom } = screen.getByTestId('sheet').style;
      return H - parseFloat(height) - parseFloat(bottom);
    };
    /** The contents change to be this tall. */
    const contents = async (px: number) => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(px);
      screen.getByText('Today').setAttribute('class', `h-${px}`);
      await rest();
      await rest();
    };
    const FULL = 10;

    it('opens at its contents when they fit, and follows them', async () => {
      render(<Host />);
      await rest();
      expect(top()).toBe(H - 8 - 300);
      await contents(400);
      expect(top()).toBe(H - 8 - 400);
    });

    it('opens full when they do not', async () => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(900);
      render(<Host />);
      await rest();
      expect(top()).toBe(FULL);
    });

    it('keeps its height when a page inside it is short, and on the way back', async () => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(900);
      render(<Host />);
      await rest();
      await contents(300);
      expect(top()).toBe(FULL);
      await contents(900);
      expect(top()).toBe(FULL);
      // Lowered by hand, it stays there too.
      fireEvent.click(screen.getByTestId('sheet-grabber'));
      await rest();
      const half = top();
      expect(half).toBeCloseTo(H - 8 - H * 0.56);
      await contents(300);
      expect(top()).toBeCloseTo(half);
    });

    it('goes full once its contents outgrow it', async () => {
      render(<Host />);
      await rest();
      await contents(900);
      expect(top()).toBe(FULL);
    });
  });

  describe('the page behind it', () => {
    const Page = ({ open }: { open: boolean }) => (
      <>
        <div className="mobile-ground" data-testid="page" />
        <Drawer open={open} onOpenChange={() => {}}>
          <DrawerContent full aria-describedby={undefined} data-testid="sheet">
            <DrawerTitle>Settings</DrawerTitle>
          </DrawerContent>
        </Drawer>
      </>
    );
    const frames = (n: number) =>
      new Promise<void>((done) => {
        const next = () => (n-- > 0 ? requestAnimationFrame(next) : done());
        next();
      });
    const page = () => screen.getByTestId('page');

    it('steps back as a full sheet rises', async () => {
      render(<Page open />);
      await frames(20);
      expect(page()).toHaveAttribute('data-stepped-back');
      expect(page().style.transform).toMatch(/scale\(0\.9/);
    });

    it('is put back when the sheet is taken away mid-way', async () => {
      const el = document.body.appendChild(document.createElement('div'));
      el.className = 'mobile-ground';
      const { unmount } = render(<Page open />);
      await frames(6);
      expect(el).toHaveAttribute('data-stepped-back');
      unmount();
      expect(el).not.toHaveAttribute('data-stepped-back');
      expect(el.style.transform).toBe('');
      expect(el.style.borderRadius).toBe('');
      el.remove();
    });

    it('stays put with motion off', async () => {
      document.documentElement.setAttribute('data-reduce-motion', 'true');
      render(<Page open />);
      await frames(4);
      expect(page()).not.toHaveAttribute('data-stepped-back');
      document.documentElement.removeAttribute('data-reduce-motion');
    });

    it('stays put under a small sheet', async () => {
      render(
        <>
          <div className="mobile-ground" data-testid="page" />
          <Host />
        </>
      );
      await frames(20);
      expect(page()).not.toHaveAttribute('data-stepped-back');
    });
  });

  it('Escape closes it', () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
