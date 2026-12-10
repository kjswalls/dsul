'use client';

import type { ReactElement, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { LayoutGrid, Link2, Maximize2, MessageSquare, PanelRight, Power, PowerOff, Split, Sprout } from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { AiSubmenu, ItemMenuRow as Row } from '@/components/planner/item-context-menu';
import { PANEL } from '@/components/shell/bulk-edit-menu';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useOpenConsole } from '@/lib/console-door';
import { openContainer } from '@/lib/open-container';
import { useGoalsEnabled, useOrganizeEnabled } from '@/lib/extension-gates';
import { isSeasonActiveOn, routineStandingOn } from '@/lib/active';
import { setGateOn } from '@/lib/gate-toggle';
import { usePlannerStore } from '@/lib/planner-store';
import { useAICapabilities } from '@/lib/ai-connection-store';
import {
  containerAskSubject,
  containerAsksFor,
  type AskableContainer,
  type ContainerAsk,
  type ContainerAskSubject,
} from '@/lib/container-asks';
import { askNewFromContainer, composeNew } from '@/lib/open-chat';
import type { Item } from '@/lib/planner-types';
import { toDateStr } from '@/lib/recurrence';

/**
 * THE RIGHT-CLICK MENU ON A CONTAINER — a project, routine, season or goal,
 * wherever one is drawn as a thing of its own: a canvas or braindump group
 * heading, a project's time block on the grid, an Organize list row.
 *
 * Deliberately small, and every row is a door to something that already
 * exists: the Organize pane (through useOpenConsole, the one sanctioned way to
 * arm that slot — lib/console-door.ts), the container's page, and the gate
 * switch's own write (lib/gate-toggle.ts). Delete is NOT here: each pane
 * words its own consequence sentence from what it holds, and a second copy of
 * those sentences is exactly the kind that drifts. It stays in the pane's ⋯.
 *
 * "AI ▸" holds what can be asked about the container (lib/container-asks.ts):
 * "Ask about this…" and "Break it down" / "Help me plan this", each a new
 * conversation in Ask. It is not there while nothing can answer.
 *
 * Pointer only, like the item menu.
 */

export type ContainerMenuKind = 'project' | 'routine' | 'season' | 'goal';

export function ContainerContextMenu({
  kind,
  id,
  inConsole,
  extra,
  children,
}: {
  kind: ContainerMenuKind;
  id: string;
  /** Inside the console already: no "Open in Organize" — the row's click is that. */
  inConsole?: boolean;
  /**
   * Rows the surface owns, after "Open as page" (Atlas's "Center here"). Built
   * from `ItemMenuRow`, like every other row here.
   */
  extra?: ReactNode;
  children: ReactElement;
}) {
  const isMobile = useIsMobile();
  const coarse = useMediaQuery('(pointer: coarse)');
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={isMobile || coarse}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className={PANEL} data-testid="container-context-menu" data-container-kind={kind}>
        <Body kind={kind} id={id} inConsole={inConsole} extra={extra} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

const SECTION: Record<ContainerMenuKind, string> = {
  project: 'projects',
  routine: 'routines',
  season: 'seasons',
  goal: 'goals',
};

function Body({
  kind,
  id,
  inConsole,
  extra,
}: {
  kind: ContainerMenuKind;
  id: string;
  inConsole?: boolean;
  extra?: ReactNode;
}) {
  const router = useRouter();
  const openConsole = useOpenConsole();
  const organizeOn = useOrganizeEnabled();
  const goalsOn = useGoalsEnabled();
  const projects = usePlannerStore((s) => s.projects);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const goals = usePlannerStore((s) => s.goals);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const items = usePlannerStore((s) => s.items);
  const { canChat } = useAICapabilities();

  const list: readonly AskableContainer[] =
    kind === 'project' ? projects : kind === 'routine' ? routines : kind === 'season' ? seasons : (goals ?? []);
  const container = list.find((c) => c.id === id);
  if (!container) return null;

  // Pausing is dateless: the switch is read and written at wall-clock today.
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = toDateStr(new Date(), tz);
  const gateOn =
    kind === 'routine'
      ? routineStandingOn(routines.find((r) => r.id === id)!, seasons, today, tz).localOn
      : kind === 'season'
        ? isSeasonActiveOn(seasons.find((s) => s.id === id)!, today)
        : undefined;

  // The console's own gates: goals ride a second switch on top of Organize.
  const consoleDoor = !inConsole && organizeOn && (kind !== 'goal' || goalsOn);
  const href = `/${kind}/${id}`;
  // The right rail (lib/open-container.ts): what the panel can show is what
  // Atlas can, so routines and seasons need Organize and goals need Goals too.
  // Never from inside the console, a modal the rail would open behind.
  const railDoor = !inConsole && (kind === 'project' || (organizeOn && (kind !== 'goal' || goalsOn)));

  return (
    <>
      <ContextMenuLabel className="text-muted-foreground max-w-60 truncate px-2 py-1 text-2xs font-normal">
        {container.name}
      </ContextMenuLabel>
      {railDoor && (
        <Row
          icon={<PanelRight className="size-3.5" />}
          label="Open"
          testId="container-menu-open-rail"
          onSelect={() => openContainer({ kind, id }, (h) => router.push(h))}
        />
      )}
      {consoleDoor && (
        <Row
          icon={<LayoutGrid className="size-3.5" />}
          label="Open in Organize"
          testId="container-menu-open"
          onSelect={() => openConsole({ section: SECTION[kind], focusId: id })}
        />
      )}
      <Row
        icon={<Maximize2 className="size-3.5" />}
        label="Open as page"
        testId="container-menu-open-page"
        onSelect={() => router.push(href)}
      />
      {extra}
      <ContainerAskSection kind={kind} container={container} items={items} canChat={canChat} />
      {gateOn !== undefined && (
        <>
          <ContextMenuSeparator />
          <Row
            icon={gateOn ? <PowerOff className="size-3.5" /> : <Power className="size-3.5" />}
            label={gateOn ? 'Turn off' : 'Turn on'}
            testId="container-menu-gate"
            onSelect={() => setGateOn(kind as 'routine' | 'season', id, !gateOn)}
          />
        </>
      )}
      <ContextMenuSeparator />
      <Row
        icon={<Link2 className="size-3.5" />}
        label="Copy link"
        testId="container-menu-copy-link"
        onSelect={() => {
          void navigator.clipboard?.writeText(`${window.location.origin}${href}`).then(
            () => toast('Link copied'),
            () => toast.error('Couldn’t copy the link')
          );
        }}
      />
    </>
  );
}

const ASK_ICON: Record<ContainerAsk['id'], (s: ContainerAskSubject) => ReactElement> = {
  ask: () => <MessageSquare className="size-3.5" />,
  plan: (s) => (s.kind === 'project' || s.kind === 'goal' ? <Split className="size-3.5" /> : <Sprout className="size-3.5" />),
};

function ContainerAskSection({
  kind,
  container,
  items,
  canChat,
}: {
  kind: ContainerMenuKind;
  container: AskableContainer;
  items: readonly Item[];
  canChat: boolean;
}) {
  const isMobile = useIsMobile();
  const asks = containerAsksFor({ canChat });
  if (asks.length === 0) return null;
  const subject = containerAskSubject(kind, container, items);
  const run = (ask: ContainerAsk) => () => {
    const text = ask.text(subject);
    if (ask.kind === 'compose') composeNew(text, isMobile);
    else askNewFromContainer(text, { title: subject.name, isMobile });
  };
  return (
    <>
      <ContextMenuSeparator />
      <AiSubmenu testId="container-menu-ask">
        {asks.map((ask) => (
          <Row
            key={ask.id}
            icon={ASK_ICON[ask.id](subject)}
            label={ask.label(subject)}
            testId={`container-menu-ask-${ask.id}`}
            onSelect={run(ask)}
          />
        ))}
      </AiSubmenu>
    </>
  );
}
