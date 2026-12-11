"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Check, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A yes or no asked in place, without a dialog (Kirby's "B Soft well",
 * 2026-12-11, mocks at /mnt/project-files/inline-prompts/): a soft grey well
 * with no border, a small square badge, what happened in ink with the
 * question under it, then the way out in words and the answer as a flat key
 * (the button rule, #711: never the lime keycap, never an ink fill).
 *
 * One shape for the whole family: the subtask and habit step finish offers,
 * and the delete, revoke and disconnect confirms. `tone="danger"` swaps the
 * badge for a trash can and the key for a red flat key. It rises 4px into
 * place (off under reduced motion); a caller keeps its own focus and Escape.
 */
export function InlinePrompt({
  title,
  detail,
  tone = "offer",
  noLabel,
  onNo,
  focusNo,
  yesLabel,
  onYes,
  yesDisabled,
  className,
  testId,
  yesTestId,
  noTestId,
}: {
  title: ReactNode;
  detail?: ReactNode;
  tone?: "offer" | "danger";
  noLabel: string;
  onNo: () => void;
  /** Put focus on the way out when it appears (a confirm whose opener just went away). */
  focusNo?: boolean;
  yesLabel: string;
  onYes: () => void;
  yesDisabled?: boolean;
  className?: string;
  testId?: string;
  yesTestId?: string;
  noTestId?: string;
}) {
  const danger = tone === "danger";
  const ownNo = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusNo) ownNo.current?.focus({ preventScroll: true });
    // Once, as it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const Badge = danger ? Trash2 : Check;
  return (
    <div
      data-testid={testId}
      data-inline-prompt={tone}
      className={cn(
        "inline-prompt bg-muted/70 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] py-2.5 pr-2.5 pl-3",
        className,
      )}
    >
      <span
        aria-hidden
        className="bg-background ring-border grid size-6 shrink-0 place-items-center rounded-[7px] ring-1 ring-inset"
      >
        <Badge
          className={cn(
            "size-3.5",
            danger ? "text-destructive-text" : "text-foreground",
          )}
          strokeWidth={danger ? 1.75 : 2.25}
        />
      </span>
      <span className="flex min-w-0 flex-[1_1_10rem] flex-col leading-snug">
        <span className="text-foreground text-[13px] font-semibold">
          {title}
        </span>
        {detail && (
          <span className="text-muted-foreground text-[12.5px]">{detail}</span>
        )}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <Button
          ref={ownNo}
          type="button"
          size="sm"
          variant="words"
          onClick={onNo}
          data-testid={noTestId}
        >
          {noLabel}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={danger ? "destructive" : "default"}
          onClick={onYes}
          disabled={yesDisabled}
          data-testid={yesTestId}
        >
          {!danger && (
            <Check className="size-3.5" strokeWidth={2.25} aria-hidden />
          )}
          {yesLabel}
        </Button>
      </span>
    </div>
  );
}
