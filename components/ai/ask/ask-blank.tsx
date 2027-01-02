import { AskGreeting } from '@/components/ai/ask/ask-greeting';
import { Mascot } from '@/components/primitives/mascot';
import { cn } from '@/lib/utils';

/** The mascot's size, sign-in's own (Kirby, 2027-01-02), and its gap over the greeting. */
const MASCOT = 60;
const MASCOT_GAP = 18;

/**
 * A blank chat's page (Kirby's pick, 2026-12-31): "Morning, Kirby" under the
 * frosted relay field (ask-glow.tsx, drawn by the view), the mascot standing over it, and nothing else. Ask
 * home and a new chat pushed over a conversation both draw it, so Ask always
 * opens on the same page. Suggestions and the box are the foot's (blank-foot.tsx).
 *
 * `compact` is for when a card has something to say first ("It works.", the
 * catch-up card): the field and the mascot stand down and the greeting closes up over it.
 */
export function AskBlank({ phone, compact = false }: { phone: boolean; compact?: boolean }) {
  const top = phone ? 262 : 270;
  return (
    <div data-ask-blank={compact ? 'compact' : ''} className="relative shrink-0">
      <div className="relative px-2" style={{ paddingTop: compact ? 12 : top }}>
        {!compact && (
          <div
            data-ask-mascot=""
            className="absolute inset-x-0 flex justify-center"
            style={{ top: top - MASCOT - MASCOT_GAP }}
          >
            <Mascot look="frost" size={MASCOT} playful />
          </div>
        )}
        <AskGreeting
          variant="new-chat"
          mark={false}
          className={cn('text-balance', phone ? 'text-[29px] leading-[35px]' : 'text-[27px] leading-[33px]')}
        />
      </div>
    </div>
  );
}
