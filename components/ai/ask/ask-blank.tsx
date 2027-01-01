import { AskGreeting } from '@/components/ai/ask/ask-greeting';
import { AskTiles, type AskTileField } from '@/components/ai/ask/ask-tiles';
import { askTileBand } from '@/lib/ask-tiles';
import { cn } from '@/lib/utils';

/**
 * A blank chat's page (Kirby's pick, 2026-12-31): the app icon's band of tiles
 * in the aurora, moving slowly, "Morning, Kirby" under it, and nothing else. Ask
 * home and a new chat pushed over a conversation both draw it, so Ask always
 * opens on the same page. Suggestions and the box are the foot's (blank-foot.tsx).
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

const PHONE: AskTileField = { width: 375, height: 380, top: -46, greetingAt: 262, tiles: askTileBand(375, 380, 108) };
const RAIL: AskTileField = { width: 420, height: 360, top: -33, greetingAt: 270, tiles: askTileBand(420, 360, 100) };
