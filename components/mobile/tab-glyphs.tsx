/**
 * The phone bar's tab glyphs (slim tab bar, mock rounds 1 to 4,
 * /mnt/project-files/mobile-overhaul/tabs-slim-r3/): line icons that fill in
 * while their tab is on screen, each with its own small move as it fills.
 * Ask is not here: it is the AI's mark (components/ai/ask-mark.tsx), which
 * is already solid tiles, and its ripple is styled onto that mark's tiles.
 *
 * Every part carries a role the stylesheet keys on (app/globals.css, "The
 * phone bar's tabs"): `fill` parts are outline at rest and solid when on,
 * `rays` thicken, and the tab's own move runs on `[data-tab-go]`.
 * Decorative: the key names itself.
 */

const SVG = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false,
};

export function TodayGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="today">
      <g data-part="rays">
        <path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </g>
      <circle data-part="fill core" cx="12" cy="12" r="4.3" />
    </svg>
  );
}

export function OrganizeGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="organize">
      <g data-part="tiles">
        <rect data-part="fill tile" x="3" y="3" width="7.5" height="7.5" rx="2" />
        <rect data-part="fill tile" x="13.5" y="3" width="7.5" height="7.5" rx="2" />
        <rect data-part="fill tile" x="3" y="13.5" width="7.5" height="7.5" rx="2" />
        <rect data-part="fill tile" x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
      </g>
    </svg>
  );
}

export function SearchGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="search">
      <circle data-part="fill" cx="11" cy="11" r="7" />
      <path data-part="handle" d="m20 20-3.6-3.6" />
    </svg>
  );
}

/** Braindump's tray (Kirby, 2026-12-21: Braindump is a tab). Its well fills in. */
export function BraindumpGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="braindump">
      <g data-part="tray">
        <path d="M3 13.5 6 5h12l3 8.5V19a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19z" />
        <path data-part="fill" d="M3 13.5h5.2l1.3 2.6h5l1.3-2.6H21V19a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19z" />
      </g>
    </svg>
  );
}

/* The item page's moves (components/mobile/item-foot.tsx), drawn to sit in the
   same row: solid while the item lives there. */

export function TomorrowGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="tomorrow">
      <path data-part="handle" d="M4.5 12h15M13 5.5l6.5 6.5-6.5 6.5" />
    </svg>
  );
}

export function PickDayGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="pick">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path data-part="fill" d="M3.5 9.8h17V18a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18z" />
      <path d="M8 3v3.5M16 3v3.5" />
    </svg>
  );
}

export function SkipGlyph({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={className} data-tab-glyph="skip">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 6l12 12" />
    </svg>
  );
}
