'use client';

import { createContext, useContext, useEffect, useRef } from 'react';
import { ChatComposer } from '@/components/ai/chat-composer';
import { useBoxAnswersAgent, useItemAgent } from '@/lib/agent-question';
import { useAICapabilities, useAIConnectionStore } from '@/lib/ai-connection-store';
import { modelName } from '@/lib/ai-model-names';
import { chatAssistantLabel } from '@/lib/chat-utils';
import { bindingKey, useRailStore, type AskSurface, type ComposerBinding } from '@/lib/rail-store';
import { chooseChatTarget } from '@/lib/chat-target';
import { useDraftRedo } from '@/lib/drafted-steps-redo';
import type { AskWaitStep } from '@/lib/ask-wait';
import { cn } from '@/lib/utils';

/**
 * False inside a RightRail that is hidden under an item (components/ai/rail/
 * right-rail.tsx). Ask stays mounted there so its views keep their text and
 * scroll, but a composer nobody can see must never take a focus request: the
 * item's own composer, or the next view to show, is the one it was for. Nor
 * can it measure itself, so its auto-grow waits for this to turn true.
 */
export const ComposerAwakeContext = createContext(true);

/**
 * The box under every Ask view and the item's conversation, and the phone's
 * dock bar on the Ask tab: ChatComposer, bound to where its text goes
 * (lib/open-chat.ts `sendFrom` decides what a binding means), with three
 * things every Ask composer needs:
 *
 *  - ITS TEXT LIVES IN rail-store (`drafts`, by binding key), so a half-typed
 *    message survives the view unmounting: a push, a Back, an item opened over
 *    it. A draft and the conversation it becomes share one key.
 *  - FOCUS ONLY ON REQUEST. It takes focus when a pending request names it, or
 *    names no composer (Ctrl+J, `?`, "Ask AI"), and never because it mounted:
 *    the item's composer mounts on every row click, and stealing the caret each
 *    time would fight the canvas. Deferred past the commit with setTimeout(0),
 *    as Radix's FocusScope defers its own restore, which would otherwise win.
 *  - ESCAPE WITH TEXT ONLY BLURS. It is consumed (preventDefault), so the
 *    rail's Escape and the item panel's (both honour defaultPrevented) do not
 *    also go back, park or close the item over a draft. A second Escape, on
 *    the now-unfocused rail or an empty box, does that.
 *
 * `data-sub-input` is load-bearing in the item panel: the panel spreads its
 * Enter-to-submit onto the whole aside, and the composer leaves an IME's
 * commit Enter alone on purpose (chat-composer.tsx), so without it that Enter
 * would save and close the item.
 *
 * Under an item's box a connected model is not named again: its name is
 * already in the box (ChatModelChip), and a second copy under it only
 * repeated it (the item panel tidy, round 3). OpenClaw, which has no chip,
 * still is, and an open agent question says who it goes to.
 *
 * The phone's dock (`variant="dock"`, `surface="phone"`) puts it inside the
 * field instead (`label={false} labelInField`), shown only while typing.
 */
export function BoundComposer({
  binding,
  className,
  placeholder,
  variant = 'panel',
  surface,
  label = true,
  labelInField = false,
  waiting = null,
}: {
  binding: ComposerBinding;
  className?: string;
  /** The box's own wording, where the default would mislead ("Reply…" under a conversation). */
  placeholder?: string;
  /** ChatComposer's shape: the rail's tray, or the phone dock's pill. */
  variant?: 'panel' | 'dock';
  /** The Ask stack a send that starts a conversation pushes it on. Absent: the desktop rail's. */
  surface?: AskSurface;
  /** The static model label under the box (AnswererLabel). */
  label?: boolean;
  /**
   * The phone dock's: who answers goes inside the field, shown only while it
   * has the caret (Kirby, 2026-12-21), the switch on Ask's home.
   */
  labelInField?: boolean;
  /** The phone's: the AI gate still owes an answer (ChatComposer's `waiting`). */
  waiting?: AskWaitStep | null;
}) {
  const key = bindingKey(binding);
  const text = useRailStore((s) => s.drafts[key] ?? '');
  const { target } = useAICapabilities();
  const pending = useRailStore((s) => s.pendingFocus);
  const awake = useContext(ComposerAwakeContext);
  // While an agent holds the item, the box's own who chip says who it talks to.
  const itemAgent = useItemAgent(binding.kind === 'item' ? binding.itemId : null);
  // Drafted subtasks are up: the phone's field says what to change about them,
  // unless it is an agent's to answer.
  const itemId = binding.kind === 'item' ? binding.itemId : null;
  const toAgent = useBoxAnswersAgent(itemId) !== null;
  const offered = useDraftRedo(variant === 'dock' ? itemId : null);
  const redo = toAgent ? null : offered;
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!awake || pending?.target !== 'composer') return;
    if (!useRailStore.getState().consumeFocus('composer', binding)) return;
    // No cleanup clearing this: consuming the request re-runs the effect, and
    // that must not cancel the focus it just claimed.
    setTimeout(() => {
      // The phone's box is an <input> until its words wrap (chat-composer.tsx).
      const field = wrapperRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input[data-chat-line]');
      if (!field?.isConnected) return;
      field.focus({ preventScroll: true });
      // After what is there, so text put in for the user ("Help me start ")
      // is carried on, not typed in front of.
      const end = field.value.length;
      field.setSelectionRange(end, end);
    }, 0);
  }, [awake, pending, binding]);

  return (
    <div
      ref={wrapperRef}
      data-sub-input
      data-ask-composer=""
      className={cn('flex flex-col gap-1', className)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        const field = e.target;
        if (!(field instanceof HTMLTextAreaElement) || !field.value.trim()) return;
        e.preventDefault();
        field.blur();
      }}
    >
      <ChatComposer
        variant={variant}
        binding={binding}
        surface={surface}
        value={text}
        onValueChange={(next) => useRailStore.getState().setDraft(key, next)}
        awake={awake}
        placeholder={redo ? 'Say what to change' : placeholder}
        onSubmit={redo}
        waiting={waiting}
        fieldMeta={labelInField ? <AnswererLabel switchable={binding.kind === 'home'} /> : undefined}
      />
      {label &&
        (binding.kind === 'item' && (itemAgent || target === 'model') ? null : (
          <AnswererLabel className="px-2" switchable={binding.kind === 'home'} />
        ))}
    </div>
  );
}

/**
 * Who answers, under the box: the connected model by name ("GPT-4o mini",
 * lib/ai-model-names.ts: the catalog, an id's shape, or the name the provider
 * listed it under when it was saved; the raw id only when none of those names
 * it) or the paired agent ("OpenClaw · kirby-1"). Plain text, not a control,
 * except on Ask's home (`switchable`) while BOTH answer: there it is the two
 * names side by side, and picking the other one is `chooseChatTarget`, the
 * same choice as Settings → AI's "Who answers in chat". Only on home, because
 * a choice starts the next conversation with the new answerer and returns Ask
 * home, which under a conversation would take it away. Nothing when nothing
 * answers, which is never, since every composer it sits under mounts behind
 * the gate.
 */
export function AnswererLabel({ className, switchable = false }: { className?: string; switchable?: boolean }) {
  const { target, agentId, modelUsable, openclawUsable } = useAICapabilities();
  const provider = useAIConnectionStore((s) => s.model?.provider ?? null);
  const model = useAIConnectionStore((s) => s.model?.model ?? null);
  const listed = useAIConnectionStore((s) => s.model?.modelLabel ?? null);
  const modelLabel = provider && model ? modelName(provider, model, listed).name : null;
  const openclawLabel = chatAssistantLabel('openclaw', agentId);
  if (switchable && modelUsable && openclawUsable && modelLabel && target !== 'none') {
    const options = [
      { value: 'model' as const, label: modelLabel },
      { value: 'openclaw' as const, label: openclawLabel },
    ];
    return (
      <div
        role="group"
        aria-label="Who answers"
        data-testid="answerer-switch"
        className={cn('flex min-w-0 items-center gap-0.5 text-(length:--text-xs)', className)}
      >
        {options.map((o) => {
          const on = target === o.value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              data-testid={`answerer-switch-${o.value}`}
              title={on ? `${o.label} answers` : `Ask ${o.label} instead`}
              onClick={() => chooseChatTarget(o.value)}
              className={cn(
                'min-w-0 truncate rounded-full px-2 py-0.5 transition-colors',
                on ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    );
  }
  const label = target === 'openclaw' ? openclawLabel : target === 'model' ? modelLabel : null;
  if (!label) return null;
  return (
    <p data-testid="answerer-label" className={cn('truncate text-(length:--text-xs) text-muted-foreground', className)}>
      {label}
    </p>
  );
}
