'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button, ButtonKey } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ModalUnsaved,
  ResponsiveModalDescription,
  ResponsiveModalTitle,
} from '@/components/ui/responsive-modal';
import { IconPicker } from '@/components/primitives/icon-picker';
import { PropertyChip, PropertyChipCompact } from '@/components/primitives/property-chip';
import { ColorChip } from '@/components/primitives/organizer-chips';
import { NotesField } from '@/components/planner/organize/detail-parts';
import {
  ADD_MODAL_CLASS,
  NewTypeMenu,
  ORGANIZER_SECTION,
  SERIF_TITLE_CLASS,
  SurfaceA11yHeader,
  SurfaceContent,
  SurfaceRoot,
  useNewSurfaceHandoff,
  OrganizerGlyph,
} from '@/components/planner/surface';
import { heldByTrash, useTrashedNames } from '@/components/planner/organize/use-trashed-names';
import { useEscapeLadder } from '@/components/planner/organize/escape-ladder';
import {
  ContainerDraftChips,
  ContainerDraftFields,
  createFromDraft,
  initialDraft,
  type ContainerDraft,
} from '@/components/planner/organize/container-fields';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePlannerStore } from '@/lib/planner-store';
import { canBulkCollect, canBulkSetProject } from '@/lib/bulk-edit';
import { useOrganizeEnabled } from '@/lib/extension-gates';
import { useOpenConsole } from '@/lib/console-door';
import { CONTAINER_KINDS, sameContainerName } from '@/lib/container-registry';
import { useToday } from '@/lib/collections';
import { makeIconToken } from '@/lib/category-icons';
import { openAddDialog, openNewContainer, type NewContainerKind } from '@/lib/ui-store';
import { cn } from '@/lib/utils';

/**
 * The "new" dialog, making an organizer — a goal, routine, season or project —
 * instead of an item (Kirby, 2026-09-25).
 *
 * The SAME dialog to the eye: ItemDialog's shell, add-modal geometry, Zone-0
 * type chip (whose menu is shared, see NewTypeMenu), serif title and notes,
 * and on desktop the deck: the recessed foot where the properties (icon,
 * status, dates, colour) rest as bare icons beside the ↵ key, as the task
 * dialog's do (Kirby, 2026-12-04). The phone's drawer keeps them in the body. A separate component to the
 * code, because everything ItemDialog does below the title is item-shaped —
 * per-type drafts, getItemTypeConfig (which would quietly synthesize a custom
 * type called "goal"), the property chips, the save adapters. A container kind
 * never reaches any of it; this body is its sibling, not a branch inside it.
 *
 * One create call per kind, with everything the dialog asked for in it, so the
 * arrival is one ⌘Z. After ↵ the dialog closes and a toast offers "Open";
 * "Add & open" closes FIRST and then opens the console on the new object —
 * never a dialog stacked on a dialog (the single slot would swap anyway, but
 * closing first keeps the order honest for the console's own guard).
 */

export interface ContainerDialogState {
  kind: NewContainerKind;
  title?: string;
  notes?: string;
  /** Items it starts with — the right-click menu's "New routine…". */
  itemIds?: string[];
}

/** See ItemDialog's CLOSE_ANIMATION_GRACE_MS — the same exit, the same grace. */
const CLOSE_ANIMATION_GRACE_MS = 600;

/** The glyph a new one starts with — the console's CreateForm defaults. */
const DEFAULT_ICON: Record<NewContainerKind, string | undefined> = {
  goal: makeIconToken('Target'),
  routine: makeIconToken('Repeat'),
  // CalendarRange is not in the icon library, so it fell back to a name hash.
  season: makeIconToken('CalendarDays'),
  // None: create.project's rule — resolveCategoryIcon derives one from the name
  // ("Gym" → dumbbell), where a fixed token would give every project the same
  // wrong icon.
  project: undefined,
};

/**
 * Thin permanent wrapper, ItemDialog's pattern: the body mounts on open and
 * lingers through the exit animation on the latched payload, so a closed
 * dialog costs no store subscription.
 *
 * `useOpenConsole` is called HERE, not in the body, because the toast's "Open"
 * fires after the body has unmounted.
 */
export function ContainerDialog({
  state,
  onOpenChange,
}: {
  /** null = closed. Referentially stable per open (the ui-store slot itself). */
  state: ContainerDialogState | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [present, setPresent] = useState(!!state);
  if (state && !present) setPresent(true);
  const { instant, skipExit } = useNewSurfaceHandoff(!!state);
  if (skipExit && present) setPresent(false);
  const isMobile = useIsMobile();
  const openConsole = useOpenConsole();
  // The member pickers, the why and the resume chip each claim Escape before
  // the dialog does — the console's ladder, owned here for the same reason.
  const { register, consume, Ladder } = useEscapeLadder();

  // A new payload — a fresh open, or the type menu switching kind — remounts
  // the form (via `seq`) without remounting the modal around it.
  const [last, setLast] = useState<ContainerDialogState | null>(state);
  const [seq, setSeq] = useState(0);
  if (state && state !== last) {
    setLast(state);
    setSeq((n) => n + 1);
  }

  useEffect(() => {
    if (state || !present) return;
    const t = setTimeout(() => setPresent(false), CLOSE_ANIMATION_GRACE_MS);
    return () => clearTimeout(t);
  }, [state, present]);

  if (!present || !last) return null;
  const open = !!state;
  const { label } = CONTAINER_KINDS[last.kind];

  return (
    <SurfaceRoot panel={false} open={open} onOpenChange={onOpenChange} isMobile={isMobile}>
      <SurfaceContent
        panel={false}
        open={open}
        flat={false}
        panelLabel={`New ${label.toLowerCase()}`}
        instant={instant}
        data-testid="container-dialog"
        data-kind={last.kind}
        onEscapeKeyDown={(event) => {
          if (consume()) event.preventDefault();
        }}
        // The item dialog's own geometry: the quiet sheet (2026-10-03) opens
        // as name, chips and a note, so switching task ↔ goal in the type menu
        // changes the body and never the frame.
        // A routine's builder table widens the frame while it has rows
        // (data-routine-table), and only then: an empty routine opens at the
        // item dialog's width like every other kind.
        className={cn(ADD_MODAL_CLASS, 'sm:has-[[data-routine-table]]:max-w-[800px]')}
      >
        <SurfaceA11yHeader panel={false}>
          <ResponsiveModalTitle>New {label.toLowerCase()}</ResponsiveModalTitle>
          <ResponsiveModalDescription className="sr-only">
            Add a new {label.toLowerCase()} to organize your planner.
          </ResponsiveModalDescription>
        </SurfaceA11yHeader>
        <Ladder value={register}>
          <ContainerForm
            key={seq}
            payload={last}
            isMobile={isMobile}
            close={() => onOpenChange(false)}
            openConsole={openConsole}
          />
        </Ladder>
      </SurfaceContent>
    </SurfaceRoot>
  );
}

/** "Files “Water the plants” into it." — or a count, for a selection. */
function seededLine(ids: string[]): string {
  if (ids.length > 1) return `Files ${ids.length} items into it.`;
  const title = usePlannerStore.getState().items.find((i) => i.id === ids[0])?.title;
  return title ? `Files “${title}” into it.` : 'Files 1 item into it.';
}

// Moved to the shared body; re-exported for the callers that import it here.
export { seasonRunsCopy } from '@/components/planner/organize/container-fields';

function ContainerForm({
  payload,
  isMobile,
  close,
  openConsole,
}: {
  payload: ContainerDialogState;
  isMobile: boolean;
  close: () => void;
  openConsole: ReturnType<typeof useOpenConsole>;
}) {
  const { kind } = payload;
  const config = CONTAINER_KINDS[kind];
  const noun = config.label.toLowerCase();

  const userId = usePlannerStore((s) => s.userId);
  const isLoading = usePlannerStore((s) => s.isLoading);
  const goalsAvailable = usePlannerStore((s) => s.goalsAvailable);
  const collectionsAvailable = usePlannerStore((s) => s.collectionsAvailable);
  const projects = usePlannerStore((s) => s.projects);
  const addProject = usePlannerStore((s) => s.addProject);
  const setItemsProject = usePlannerStore((s) => s.setItemsProject);
  const organizeOn = useOrganizeEnabled();
  const { todayStr, tz } = useToday();
  // Only a project name can be held by the bin (projects_user_id_name_key is
  // the one plain unique index), so only the project body asks.
  const trashed = useTrashedNames({ enabled: kind === 'project' });

  const [name, setName] = useState(payload.title ?? '');
  const [icon, setIcon] = useState<string | undefined>(DEFAULT_ICON[kind]);
  // A project's one extra field. The other kinds keep everything in the draft.
  const [color, setColor] = useState<string | undefined>(undefined);
  // Every field the kind has, with its defaults: Active, a goal's window opening
  // today, a season on its (absent) dates. The shared body renders it; see
  // organize/container-fields.tsx.
  // The items it was opened with, as far as this kind can hold them: the same
  // eligibility the menu that sent them filters by, re-asked here because a
  // trip through the type menu carries a project's list to a routine.
  const [seeded] = useState<string[]>(() => {
    const byId = new Map(usePlannerStore.getState().items.map((i) => [i.id, i]));
    const fits = kind === 'project' ? canBulkSetProject : canBulkCollect;
    return (payload.itemIds ?? []).filter((id) => {
      const item = byId.get(id);
      return !!item && fits(item);
    });
  });
  const [draft, setDraft] = useState<ContainerDraft>(() => {
    const d = initialDraft(kind === 'project' ? 'goal' : kind, todayStr, payload.notes);
    // A goal holds them as members; a routine or season as its items.
    if (kind === 'goal') return { ...d, memberIds: seeded };
    if (kind !== 'project') return { ...d, itemIds: seeded };
    return d;
  });
  const nameRef = useRef<HTMLInputElement>(null);

  const trimmed = name.trim();

  /**
   * Why the button waits, or null. The same guards the console's create rows
   * answer to: a table that isn't there, and the load window — creating before
   * initializeStore's fetch lands lets its set() overwrite the row just made
   * while the INSERT usually succeeds, so the user makes it again and owns two.
   * Then the project's name rules, because addProject refuses a case-folded
   * duplicate silently, and a name the bin holds fails its insert a round trip
   * later (see useTrashedNames).
   */
  const problem: string | null = (() => {
    if (kind === 'goal' && !goalsAvailable) return 'Goals aren’t available on this account yet.';
    if ((kind === 'routine' || kind === 'season') && !collectionsAvailable) {
      return 'Routines and seasons aren’t available on this account yet.';
    }
    if (!userId) return `Sign in to add a ${noun}.`;
    if (isLoading) return 'Still loading your planner…';
    if (kind === 'project' && trimmed) {
      const clash = projects.find((p) => sameContainerName('project', p.name, trimmed));
      if (clash) return `You already have a ${noun} called ${clash.name}.`;
      return heldByTrash(trashed.projects, trimmed, noun);
    }
    return null;
  })();
  const canAdd = !!trimmed && !problem;
  // A project is openable only where its console section exists.
  const canOpen = kind !== 'project' || organizeOn;

  const create = (): string | null => {
    // One ⌘Z per kind, with everything the dialog asked for in it — new
    // member items included, created first and linked in order.
    if (kind === 'project') {
      const notes = draft.why.trim();
      const extra = { ...(color ? { color } : {}), ...(notes ? { notes } : {}) };
      const id = addProject(trimmed, icon ?? '', Object.keys(extra).length ? extra : undefined);
      // Filed as its own step, not folded into the create's ⌘Z: addProject
      // pins its history entry at set() time for a refused insert to rename,
      // and inside a batch that entry would be the user's previous action.
      // The store holds the items' writes until the project's row exists.
      if (id && seeded.length > 0) setItemsProject(seeded, trimmed);
      return id;
    }
    return createFromDraft(kind, trimmed, icon, draft, todayStr, tz);
  };

  const submit = (andOpen = false) => {
    if (!canAdd) return;
    const id = create();
    if (!id) {
      toast.error(`Couldn't create “${trimmed}”. Nothing was saved.`);
      return;
    }
    const target = { section: ORGANIZER_SECTION[kind], focusId: id };
    // Closed first either way: the console door swaps the single slot, and a
    // close landing after it would shut the console it just opened.
    close();
    if (andOpen && canOpen) {
      openConsole(target);
      return;
    }
    toast(`${config.label} added`, {
      description: trimmed,
      action: canOpen ? { label: 'Open', onClick: () => openConsole(target) } : undefined,
    });
  };

  // The deck is the desktop modal's; the phone's drawer keeps the old foot.
  const deck = !isMobile;
  const keys = (
    <div className={cn('flex shrink-0 items-center gap-2', !deck && 'max-sm:w-full')}>
      {canOpen && (
        // A flat key, a step down from the lime one: it adds too, then goes
        // where the new one lives.
        <Button
          variant="outline"
          onClick={() => submit(true)}
          disabled={!canAdd}
          data-testid={`${kind}-dialog-add-open`}
          className="max-sm:flex-1"
        >
          Add &amp; open
        </Button>
      )}
      <Button
        variant="key"
        onClick={() => submit()}
        disabled={!canAdd}
        data-testid={`${kind}-dialog-add`}
        aria-keyshortcuts="Enter"
        className="max-sm:flex-1"
      >
        Add {noun}
        <ButtonKey />
      </Button>
    </div>
  );

  return (
    <div
      // min-w-0: this is a grid item of the dialog, and a grid item's floor is
      // its min-content — one long member title then pushed the whole body
      // past the plate and clipped its right edge.
      className="flex min-w-0 flex-col gap-4"
      onKeyDown={(e) => {
        // ItemDialog's Enter rule, plus two clauses. The event must come from
        // inside this dialog's own DOM: the IconPicker's search field is
        // portalled, and its Enter bubbles here through React's tree. And a
        // plain Enter only submits from the NAME — the why is a textarea and
        // the member pickers' search boxes own Enter (with nothing to add, an
        // Enter there must not create the container). ⌘/Ctrl-Enter submits from
        // the why; in a member search box with a row highlighted, the picker
        // takes it first (it adds the row), as it does without the modifier.
        const target = e.target as HTMLElement;
        const field = target.closest('input, textarea, [contenteditable="true"]');
        const fromOtherField = !!field && field !== nameRef.current;
        if (
          e.key === 'Enter' &&
          !e.shiftKey &&
          !e.defaultPrevented &&
          e.currentTarget.contains(target) &&
          !target.closest('[data-sub-input]') &&
          !target.closest('button') &&
          (!fromOtherField || e.metaKey || e.ctrlKey)
        ) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <ModalUnsaved when={!!trimmed || !!draft.why.trim()} />
      <div className="flex flex-col gap-3">
        {/* Zone 0 — the same type chip as ItemDialog's, wearing the kind's
            glyph; its menu can switch back to any item type. pr-8 clears
            Radix's close X on desktop, as there. */}
        <div className={isMobile ? 'flex items-center gap-2' : 'flex items-center gap-2 pr-8'}>
          <PropertyChip
            glyph={<OrganizerGlyph kind={kind} className="size-3" />}
            label={config.label}
            value={config.label}
            testId="container-dialog-type-chip"
            alwaysChevron
            className="font-medium"
            contentClassName="w-60"
          >
            {(closeMenu) => (
              <NewTypeMenu
                active={`container:${kind}`}
                showOrganizers
                // The title travels back; the why does not, by the spec — the
                // add slot seeds a title only, and a goal's reason is not an
                // item's notes. What's lost is one sentence the user just wrote
                // for a different kind of thing.
                onPickType={(type) => openAddDialog(type, undefined, undefined, trimmed || undefined)}
                onPickOrganizer={(next) => {
                  const why = draft.why.trim();
                  if (next !== kind) {
                    openNewContainer(next, trimmed || undefined, why || undefined, payload.itemIds);
                  }
                }}
                close={closeMenu}
              />
            )}
          </PropertyChip>
        </div>
        {/* Zone 1 — the serif title, with its icon beside it on the phone (on
            desktop the icon is the deck's first property). */}
        <div className="flex items-center gap-2.5">
          {!deck && (
            <IconPicker value={icon} name={trimmed} onSelect={setIcon} className="size-7 [&_svg]:size-4" />
          )}
          <Input
            ref={nameRef}
            autoFocus
            data-testid={`${kind}-dialog-name`}
            placeholder={`Name this ${noun}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            // The item dialog's serif title, unchanged, so the one dialog keeps
            // one voice whichever kind it is making (Kirby, 2026-10-03).
            className={SERIF_TITLE_CLASS}
          />
        </div>
      </div>

      {kind === 'project' ? (
        <>
          {!deck && (
            <div className="flex flex-wrap items-center gap-1.5">
              <ColorChip value={color} onChange={setColor} testId="project-dialog-color" />
            </div>
          )}
          {/* A routine or goal shows what it starts with in its member list; a
              project has none, so it says so in a line. */}
          {seeded.length > 0 && (
            <p className="text-muted-foreground text-xs" data-testid="project-dialog-seeded">
              {seededLine(seeded)}
            </p>
          )}
          {/* Shown, not just carried: converting an item brings its notes. */}
          <NotesField
            value={draft.why}
            onChange={(why) => setDraft((d) => ({ ...d, why }))}
            placeholder="Add a note…"
            ariaLabel="Project note"
            testId="project-dialog-note-field"
          />
        </>
      ) : (
        <ContainerDraftFields
          kind={kind}
          draft={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          testPrefix={`${kind}-dialog`}
          chips={!deck}
          // The builder table wants the desktop modal's width; the phone keeps the list.
          itemsTable={deck}
          ownerName={trimmed || `this ${noun}`}
          todayStr={todayStr}
          tz={tz}
        />
      )}

      {problem && (
        <p className="text-muted-foreground text-xs" data-testid="container-dialog-problem">
          {problem}
        </p>
      )}

      {/* Pinned to the dialog's foot on desktop: a goal with every section in
          use outgrows the 80vh cap, and the keys scrolled away with it. The
          -mb-6 carries the bar over the dialog's bottom padding so nothing
          scrolls under it, and -bottom-6 because a sticky box measures from
          inside the scroller's padding: at bottom-0 it rode 24px high, over
          the last row of the form.

          On desktop it is the deck (the task dialog's [data-item-deck]): the
          properties on its left as bare icons that grow their words once they
          hold a value, then the quiet Add & open, then the one lime key. */}
      {deck ? (
        <div
          data-item-deck=""
          data-testid="container-dialog-deck"
          className="sticky -bottom-6 z-10 -mx-6 -mb-6 flex items-center gap-3 px-4 py-3"
        >
          <PropertyChipCompact value>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <IconPicker
                value={icon}
                name={trimmed}
                onSelect={setIcon}
                variant="ghost"
                label="Icon"
                className="text-muted-foreground hover:text-foreground size-7 rounded-sm [&_svg]:size-3.5"
              />
              {kind === 'project' ? (
                <ColorChip value={color} onChange={setColor} testId="project-dialog-color" />
              ) : (
                <ContainerDraftChips
                  kind={kind}
                  draft={draft}
                  onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
                  testPrefix={`${kind}-dialog`}
                  todayStr={todayStr}
                />
              )}
            </div>
          </PropertyChipCompact>
          {keys}
        </div>
      ) : (
        <div className="bg-modal flex items-center justify-end gap-3 border-t pt-3">{keys}</div>
      )}
    </div>
  );
}
