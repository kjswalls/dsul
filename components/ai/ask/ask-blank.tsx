import { AskGreeting } from '@/components/ai/ask/ask-greeting';
import { cn } from '@/lib/utils';

/**
 * A blank chat's page (Kirby's pick, 2026-12-31): the app icon's band of tiles
 * in the aurora, "Morning, Kirby" under it, and nothing else. Ask home and a
 * new chat pushed over a conversation both draw it, so Ask always opens on the
 * same page. Suggestions and the box are the foot's (blank-foot.tsx).
 *
 * `compact` is for when a card has something to say first ("It works.", the
 * catch-up card): the tiles stand down and the greeting closes up over it.
 */
export function AskBlank({ phone, compact = false }: { phone: boolean; compact?: boolean }) {
  const field = phone ? PHONE : RAIL;
  return (
    <div data-ask-blank={compact ? 'compact' : ''} className="relative shrink-0">
      {!compact && <AskTiles field={field} />}
      <div className="relative px-2" style={{ paddingTop: compact ? 12 : field.greetingAt }}>
        <AskGreeting
          variant="new-chat"
          mark={false}
          className={cn('text-balance', phone ? 'text-[29px] leading-[35px]' : 'text-[27px] leading-[33px]')}
        />
      </div>
    </div>
  );
}

/** The tiles' grid, px. */
const PITCH = 20;

type Tile = { x: number; y: number; size: number; t: number; strength: number };
type Field = { width: number; height: number; top: number; greetingAt: number; tiles: Tile[] };

/**
 * A diagonal band, low left to high right as in the app icon, `rx` thick:
 * tiles shrink and pale toward its edges, with a fixed jitter so it reads as
 * grain, not a gradient. Fixed numbers, so the server and the browser agree.
 */
function band(width: number, height: number, rx: number): Tile[] {
  const tiles: Tile[] = [];
  for (let row = 0; row * PITCH < height; row++) {
    for (let col = 0; col * PITCH < width; col++) {
      const cx = col * PITCH + PITCH / 2;
      const cy = row * PITCH + PITCH / 2;
      const dx = cx - width / 2;
      const dy = cy - height / 2;
      const across = Math.abs(dx * 0.72 + dy) / rx;
      const along = Math.abs(dx - dy * 0.72) / (width * 0.56);
      const grain = Math.abs(Math.sin(col * 12.9898 + row * 78.233) * 43758.5453) % 1;
      const v = Math.max(0, 1 - across) * Math.max(0, 1 - along ** 2.4) * (0.45 + 0.55 * grain);
      if (v < 0.05) continue;
      const size = Math.round((5 + 11 * v) * 10) / 10;
      tiles.push({
        x: Math.round((cx - size / 2) * 10) / 10,
        y: Math.round((cy - size / 2) * 10) / 10,
        size,
        t: Math.min(1, Math.max(0, (cx / width - 0.24) / 0.52)),
        strength: Math.min(1, v * 1.15),
      });
    }
  }
  return tiles;
}

const PHONE: Field = { width: 375, height: 380, top: -46, greetingAt: 262, tiles: band(375, 380, 108) };
const RAIL: Field = { width: 420, height: 360, top: -33, greetingAt: 270, tiles: band(420, 360, 100) };

/**
 * Each tile is a solid mix of its colour with the page (`--ask-tiles-ground`),
 * never a lime at half opacity (CLAUDE.md, the lime accent). The two ends are
 * the look's own accent and its aurora partner (globals.css `--ask-icon-*`).
 */
function AskTiles({ field }: { field: Field }) {
  return (
    <svg
      data-ask-tiles=""
      aria-hidden
      width={field.width}
      height={field.height}
      viewBox={`0 0 ${field.width} ${field.height}`}
      className="pointer-events-none absolute left-1/2 max-w-none -translate-x-1/2"
      style={{ top: field.top }}
    >
      {field.tiles.map((tile) => (
        <rect
          key={`${tile.x}:${tile.y}`}
          x={tile.x}
          y={tile.y}
          width={tile.size}
          height={tile.size}
          rx={Math.round(tile.size * 2.6) / 10}
          style={{
            fill: `color-mix(in oklab, color-mix(in oklch, var(--ask-icon-accent), var(--ask-icon-pair) ${Math.round(tile.t * 100)}%) ${Math.round(tile.strength * 100)}%, var(--ask-tiles-ground, var(--background)))`,
          }}
        />
      ))}
    </svg>
  );
}
