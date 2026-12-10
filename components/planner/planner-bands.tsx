"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { Target } from "lucide-react";
import { ContainerContextMenu } from "@/components/planner/container-context-menu";
import { CategoryIcon } from "@/lib/category-icons";
import { accentColorForName } from "@/lib/accent-colors";
import { formatDay } from "@/lib/active";
import { openContainer } from "@/lib/open-container";
import { usePlannerStore } from "@/lib/planner-store";
import {
  goalsDueInWeek,
  seasonsOn,
  usePlannerShows,
  weekOf,
} from "@/lib/planner-shows";
import { cn } from "@/lib/utils";

/**
 * The containers a day view draws above its rows (Display › On the planner;
 * Kirby, 2026-12-09), both off until switched on:
 *
 * - Seasons: one quiet band naming the seasons on today, each opening in the
 *   right rail. A statement of where you are, never a count to clear.
 * - Goals: one row per active goal with something of its own due this week
 *   (lib/planner-shows.ts `goalsDueInWeek`), naming the first thing due.
 *
 * Draws nothing when neither has anything to say, so a day with no season and
 * no goal due looks exactly as it did.
 */
export function PlannerBands({
  dateStr,
  className,
}: {
  dateStr: string;
  className?: string;
}) {
  const shows = usePlannerShows();
  const seasons = usePlannerStore((s) => s.seasons);
  const goals = usePlannerStore((s) => s.goals);
  const items = usePlannerStore((s) => s.items);
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);
  const routines = usePlannerStore((s) => s.routines);
  const userTimezone = usePlannerStore((s) => s.userTimezone);

  const onToday = useMemo(
    () => (shows.seasons ? seasonsOn(seasons, dateStr) : []),
    [shows.seasons, seasons, dateStr],
  );
  const due = useMemo(
    () =>
      shows.goals
        ? goalsDueInWeek(goals, items, weekOf(dateStr, weekStartDay), {
            userTimezone:
              userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
            routines,
            seasons,
          })
        : [],
    [
      shows.goals,
      goals,
      items,
      dateStr,
      weekStartDay,
      userTimezone,
      routines,
      seasons,
    ],
  );
  if (onToday.length === 0 && due.length === 0) return null;
  return <Bands onToday={onToday} due={due} className={className} />;
}

/** Split out so the router is asked for only when a band draws. */
function Bands({
  onToday,
  due,
  className,
}: {
  onToday: ReturnType<typeof seasonsOn>;
  due: ReturnType<typeof goalsDueInWeek>;
  className?: string;
}) {
  const router = useRouter();
  // The phone opens the container's page (no rail there yet), in-app.
  const go = (h: string) => router.push(h);
  return (
    <div data-testid="planner-bands" className={cn("space-y-1", className)}>
      {onToday.length > 0 && (
        <div
          data-testid="season-band"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] bg-surface-2 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <span className="text-2xs font-semibold uppercase tracking-[0.06em]">
            {onToday.length === 1 ? "Season" : "Seasons"}
          </span>
          {onToday.map((s) => {
            const color = s.color ?? accentColorForName(s.name);
            return (
              <ContainerContextMenu key={s.id} kind="season" id={s.id}>
                <button
                  type="button"
                  data-testid="season-band-open"
                  data-container-opener={`season:${s.id}`}
                  onClick={() =>
                    openContainer({ kind: "season", id: s.id }, go)
                  }
                  className="flex min-w-0 items-center gap-1.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span aria-hidden style={{ color }}>
                    <CategoryIcon
                      glyph={s.icon}
                      name={s.name}
                      className="h-3 w-3 text-current"
                    />
                  </span>
                  <span className="truncate font-medium text-foreground/80">
                    {s.name}
                  </span>
                  {s.state === "auto" && s.endsOn && (
                    <span className="text-muted-foreground/70">
                      until {formatDay(s.endsOn)}
                    </span>
                  )}
                </button>
              </ContainerContextMenu>
            );
          })}
        </div>
      )}
      {due.map(({ goal, due: list }) => {
        const color = goal.color ?? accentColorForName(goal.name);
        const first = list[0];
        const when = (first as { startDate?: string }).startDate?.slice(0, 10);
        return (
          <ContainerContextMenu key={goal.id} kind="goal" id={goal.id}>
            <button
              type="button"
              data-testid="goal-row-open"
              data-container-opener={`goal:${goal.id}`}
              onClick={() => openContainer({ kind: "goal", id: goal.id }, go)}
              className="flex w-full min-w-0 items-center gap-2 rounded-[5px] px-2 py-1 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden className="flex shrink-0" style={{ color }}>
                {goal.icon ? (
                  <CategoryIcon
                    glyph={goal.icon}
                    name={goal.name}
                    className="h-3.5 w-3.5 text-current"
                  />
                ) : (
                  <Target className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 truncate font-medium text-foreground">
                {goal.name}
              </span>
              <span className="min-w-0 truncate text-muted-foreground">
                {first.title}
                {when ? ` · ${formatDay(when)}` : ""}
                {list.length > 1 ? ` · ${list.length - 1} more this week` : ""}
              </span>
            </button>
          </ContainerContextMenu>
        );
      })}
    </div>
  );
}
