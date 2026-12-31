'use client';

import { useId, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { OWN_WORDS_FIELD, OwnWords, QUESTION_TEXT, SendAnswer, optionKeyClass, optionRowClass } from '@/components/ai/option-rows';
import { useAgentQuestion } from '@/hooks/use-agent-question';
import { openItemFromAsk } from '@/lib/open-chat';
import { askerInitial, choiceLetter, type Asker } from '@/lib/needs-you';
import { useNeedsYouStore } from '@/lib/needs-you-store';
import type { AgentItem } from '@/lib/ask-home';

/** A card's room inside whatever frames it (a popover, the phone's sheet): there is never a card inside a card. */
export const QUESTION_PAD = 'flex flex-col px-4 pt-3.5 pb-3.5 max-md:pt-3';

/**
 * Who asked, about which item, and "1 of 2" with its arrows. On the phone the
 * line is as tall as the sheet's close key, which stands at its end.
 */
export function AskerHead({
  avatar,
  label,
  title,
  onTitle,
  titleTestId,
  pageTestId,
  at,
  count,
  onPage,
}: {
  avatar: ReactNode;
  label: string;
  /** The item's title, a button that opens it; absent once every question is answered. */
  title?: string;
  onTitle: () => void;
  titleTestId: string;
  pageTestId: string;
  at: number;
  count: number;
  onPage: (to: number) => void;
}) {
  const arrow =
    'rounded p-0.5 text-muted-foreground hover:text-foreground max-md:grid max-md:h-11 max-md:w-8 max-md:place-items-center max-md:p-0';
  return (
    <div className="flex items-center gap-2 max-md:h-11 max-md:pr-12 max-md:pl-1.5">
      {avatar}
      {/* A row, not one cut line: a long title is cut inside its own button, so
          all of the button that is there to press is on screen. */}
      <p className="flex min-w-0 flex-1 whitespace-pre text-xs text-muted-foreground max-md:text-[14px] max-md:leading-5">
        <span className="max-w-[60%] shrink-0 truncate font-medium text-foreground">{label}</span>
        {title !== undefined && (
          <>
            <span className="shrink-0">{' · about '}</span>
            <button
              type="button"
              data-testid={titleTestId}
              onClick={() => {
                // The item takes over: the questions do not stay up over it.
                useNeedsYouStore.getState().closeInbox();
                // Where Back returns to, over Ask: the line that opened them.
                document.querySelector<HTMLElement>('[data-ask-focus="needs-you"]')?.focus({ preventScroll: true });
                onTitle();
              }}
              className="min-w-0 truncate rounded-sm text-left text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {title}
            </button>
          </>
        )}
      </p>
      {count > 1 && (
        <span className="flex shrink-0 items-center gap-0.5">
          <span className="text-2xs tabular-nums text-muted-foreground max-md:text-[13px]" data-testid={pageTestId}>
            {at + 1} of {count}
          </span>
          <button type="button" aria-label="Previous question" onClick={() => onPage(at - 1)} className={arrow}>
            <ChevronLeft className="size-3.5 max-md:size-4" aria-hidden />
          </button>
          <button type="button" aria-label="Next question" onClick={() => onPage(at + 1)} className={arrow}>
            <ChevronRight className="size-3.5 max-md:size-4" aria-hidden />
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * One asker's questions, on the app's one question card
 * (components/ai/option-rows.tsx): who asked and about which item, the
 * question, lettered choices, and a white box for the user's own words with
 * the send key in it. An asker with several open questions pages through
 * them ("1 of 2"). A sent answer folds to one line with Undo, and goes to the
 * agent when the undo window closes (lib/needs-you-store.ts).
 *
 * Keys, while focus is in the card and not in the field: A to H pick a
 * choice, ← → page, Enter sends.
 */
export function AskerCard({
  asker,
  focusItemId,
}: {
  asker: Asker;
  focusItemId?: string | null;
}) {
  const pending = useNeedsYouStore((s) => s.pending);
  const undo = useNeedsYouStore((s) => s.undo);
  const open = asker.items.filter((i) => !pending[i.id]);
  const held = asker.items.filter((i) => pending[i.id]);
  const [atId, setAtId] = useState<string | null>(focusItemId ?? null);
  const index = Math.max(
    0,
    open.findIndex((i) => i.id === atId)
  );
  const current = open[index] ?? null;
  const page = (to: number) => setAtId(open[(to + open.length) % open.length]?.id ?? null);

  return (
    <div
      data-testid="asker-card"
      data-asker={asker.assignee}
      className={QUESTION_PAD}
    >
      <AskerHead
        avatar={<AskerAvatar asker={asker} className="max-md:size-[26px] max-md:text-xs" />}
        label={asker.label}
        title={current?.title}
        onTitle={() => current && openItemFromAsk(current)}
        titleTestId="asker-card-item"
        pageTestId="asker-card-page"
        at={index}
        count={open.length}
        onPage={page}
      />

      {held.map((item) => (
        <div
          key={item.id}
          data-testid="asker-card-answered"
          data-item-id={item.id}
          className="mt-2 flex items-center gap-2 rounded-lg bg-[var(--paper-3)] px-2.5 py-1.5 text-sm max-md:min-h-11"
        >
          <Check className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-foreground">
            “{pending[item.id]?.text}”
            {held.length + open.length > 1 && <span className="text-muted-foreground"> · {item.title}</span>}
          </span>
          <button
            type="button"
            data-testid="asker-card-undo"
            onClick={() => {
              undo(item.id);
              setAtId(item.id);
            }}
            className="shrink-0 rounded px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Undo
          </button>
        </div>
      ))}

      {current && (
        <Question
          key={`${current.id}\u0000${current.aiResult ?? ''}`}
          item={current}
          onPage={open.length > 1 ? (d) => page(index + d) : undefined}
        />
      )}
    </div>
  );
}

/** The asker's mark: their initial in a ring, AI-toned. */
export function AskerAvatar({ asker, className }: { asker: Pick<Asker, 'label'>; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-5 shrink-0 place-items-center rounded-full bg-ai/15 text-(length:--text-2xs) font-semibold text-ai ring-2 ring-transparent',
        className
      )}
    >
      {askerInitial(asker)}
    </span>
  );
}

function Question({ item, onPage }: { item: AgentItem; onPage?: (delta: number) => void }) {
  const answer = useNeedsYouStore((s) => s.answer);
  const { options } = useAgentQuestion(item);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const fieldId = useId();
  const question = item.aiResult?.trim();
  const value = typed.trim() || picked || '';

  const submit = () => {
    if (!value) return;
    answer(item, value);
  };

  return (
    <div
      className="flex flex-col"
      data-testid="asker-card-question"
      data-item-id={item.id}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
        const inField = e.target instanceof HTMLInputElement;
        if (e.key === 'Enter' && value && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          submit();
          return;
        }
        if (inField) return;
        if (onPage && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          onPage(e.key === 'ArrowLeft' ? -1 : 1);
          return;
        }
        const at = e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) - 65 : -1;
        if (at >= 0 && at < options.length) {
          e.preventDefault();
          setTyped('');
          setPicked(options[at]);
        }
      }}
    >
      {question && <p className={cn(QUESTION_TEXT, 'px-1 pt-3 pb-2 max-md:px-1.5 max-md:pt-2 max-md:pb-3')}>{question}</p>}
      {options.length > 0 && (
        <ul className="q-rows mb-2.5 max-md:mb-3" aria-label={question ?? 'Choices'}>
          {options.map((option, i) => {
            const on = picked === option && !typed.trim();
            return (
              <li key={`${option}-${i}`}>
                <button
                  type="button"
                  data-testid="asker-card-option"
                  aria-pressed={on}
                  onClick={() => {
                    setTyped('');
                    setPicked(on ? null : option);
                  }}
                  className={optionRowClass(on)}
                >
                  <span aria-hidden className={optionKeyClass(on)}>
                    {choiceLetter(i)}
                  </span>
                  <span className="min-w-0 break-words">{option}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <OwnWords send={<SendAnswer testId="asker-card-submit" ready={!!value} onClick={submit} />}>
        <label htmlFor={fieldId} className="sr-only">
          Your own words
        </label>
        <input
          id={fieldId}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && typed) {
              // Consumed, so the popover's own Escape does not close it and lose the words.
              e.preventDefault();
              e.stopPropagation();
              setTyped('');
            }
          }}
          placeholder="Your own words…"
          data-testid="asker-card-input"
          className={cn(OWN_WORDS_FIELD, '-mx-1 px-1 h-[38px] max-md:h-12')}
        />
      </OwnWords>
    </div>
  );
}
