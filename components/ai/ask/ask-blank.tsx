import { AskGreeting } from '@/components/ai/ask/ask-greeting';
import { cn } from '@/lib/utils';

/**
 * A blank chat's page (Kirby's pick, 2026-12-31): "Morning, Kirby" under the
 * frosted relay field (ask-glow.tsx, drawn by the view), and nothing else. Ask
 * home and a new chat pushed over a conversation both draw it, so Ask always
 * opens on the same page. Suggestions and the box are the foot's (blank-foot.tsx).
 *
 * `compact` is for when a card has something to say first ("It works.", the
 * catch-up card): the field stands down and the greeting closes up over it.
 */
export function AskBlank({ phone, compact = false }: { phone: boolean; compact?: boolean }) {
  return (
    <div data-ask-blank={compact ? 'compact' : ''} className="relative shrink-0">
      <div className="relative px-2" style={{ paddingTop: compact ? 12 : phone ? 262 : 270 }}>
        <AskGreeting
          variant="new-chat"
          mark={false}
          className={cn('text-balance', phone ? 'text-[29px] leading-[35px]' : 'text-[27px] leading-[33px]')}
        />
      </div>
    </div>
  );
}
