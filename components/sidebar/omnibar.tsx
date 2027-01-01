'use client';

import { useShallow } from 'zustand/react/shallow';
import { useRouter } from 'next/navigation';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Plus, SlashSquare, X,
  Target, Search, CornerDownLeft, Check, Trash2, MessageSquare,
} from 'lucide-react';
import { Command as CommandPrimitive } from 'cmdk';
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { RelayField } from '@/components/primitives/relay-field';
import { AskMark, AskMarkUnlitIcon } from '@/components/ai/ask-mark';
import { usePlannerStore } from '@/lib/planner-store';
import { useAwayStore } from '@/lib/away-store';
import { captureTask, captureWithDetails } from '@/lib/held-captures';
import { hasDetails, type AddDetails } from '@/lib/add-details';
import { selectPlannerSettled } from '@/lib/planner-ready';
import { useUIStore, openEditFor, openAddDialog, openBulkAdd } from '@/lib/ui-store';
import { openPhonePage } from '@/lib/phone-pages';
import { useKeptScroll } from '@/hooks/use-kept-scroll';
import { isBulkPaste } from '@/lib/bulk-add';
import { isParagraphPaste, splitterFor } from '@/lib/braindump-split';
import { askFromCommandBar, openConversation, openSetup } from '@/lib/open-chat';
import { keepQuestion } from '@/lib/ask-pending';
import { getAICapabilities, useAICapabilities } from '@/lib/ai-connection-store';
import {
  groupResults,
  searchBin,
  searchContainers,
  searchGoals,
  searchItems,
  type ContainerHit,
  type SearchGroup,
} from '@/lib/search';
import { listDeleted, type TrashEntry } from '@/lib/db';
import { useOpenConsole } from '@/lib/console-door';
import { useConversationsStore } from '@/lib/conversations-store';
import { CHAT_LIMITS } from '@/lib/conversation-types';
import type { Task } from '@/lib/planner-types';
import { sortGoalsForDisplay } from '@/lib/goals';
import { useGoalsEnabled } from '@/lib/extension-gates';
import { getItemTypeConfig } from '@/lib/item-registry';
import { suppressionReason } from '@/lib/active';
import { toDateStr } from '@/lib/recurrence';
import { CategoryIcon } from '@/lib/category-icons';
import { RELAY } from '@/lib/relay-config';
import { cn } from '@/lib/utils';
import { CommandsChip, SlashKey } from '@/components/sidebar/commands-key';
import { CommandName, useNameUnderline } from './command-name';
import { rowName, typedCommandName, typedNamesFirst } from '@/lib/commands/names';
import { ButtonKey, buttonVariants } from '@/components/ui/button';
import {
  findCommand,
  formatKeys,
  groupRows,
  isAvailable,
  isHidden,
  matchArgOptions,
  matchCommands,
  matchEntityOptions,
  itemContainer,
  itemIcon,
  recentRows,
  resolveLabel,
  RECENT_HEADING,
  type Command as DsulCommand,
  type CommandArgOption,
  type CommandEntityOption,
  type CommandRow,
} from '@/lib/commands';
import { useCommandUsageStore } from '@/lib/command-usage-store';
import { useShortcutBindings } from '@/lib/keyboard-shortcuts-store';
import { useCommandContext } from '@/hooks/use-command-context';
import { useAskToStore } from '@/lib/ask-to-store';
import { useAgentsStore } from '@/lib/agents-store';
import { readKbTry } from '@/lib/kb-try';

/** The kind word beside a container search row. */
const CONTAINER_KIND_WORD: Record<ContainerHit['kind'], string> = {
  project: 'Project',
  routine: 'Routine',
  season: 'Season',
};

/** The kind word beside a bin search row. */
const BIN_KIND_WORD: Record<TrashEntry['kind'], string> = {
  item: 'Item',
  project: 'Project',
  routine: 'Routine',
  season: 'Season',
  goal: 'Goal',
};

/**
 * The omnibar: search, quick-add, /commands and chat from one input. Prefixes:
 * '+' add, '/' command, '?' chat (or, with nothing to answer yet, the door
 * into setup that keeps the question).
 *
 * ONE COMPONENT, TWO SHELLS (`variant`). The same input logic renders in two
 * chromes: the resting `dock` bar at the bottom of the sidebar, and the
 * summoned `launcher` modal. All four modes work in both — the shells differ
 * only in emphasis, default state, Enter semantics, and copy. Every difference
 * reads off `variant`; everything else is shared, which is the whole reason
 * this is a prop and not two components.
 *
 * Commands AND their keyboard bindings are NOT declared here — they come from
 * lib/commands/registry.ts, so this component only knows how to render and run
 * whatever the registry exposes (and focuses on ui-store's focus token).
 */

/** Mobile has ~320px of panel above a docked input; desktop can scroll. */
const MOBILE_ROW_LIMIT = 8;
const FREE_TEXT_COMMAND_LIMIT = 4;

/** Which shell is hosting the shared input. See the component doc-comment. */
export type OmnibarVariant = 'dock' | 'launcher';

/**
 * The launcher's resting line (and, with a full stop, the ⌘K dialog's
 * screen-reader description). It offers to ask only when something will
 * answer, and names who: a model is "AI", OpenClaw keeps its own name.
 */
export function launcherDescription(
  canChat: boolean,
  answererName: 'AI' | 'OpenClaw' | null
): string {
  return canChat
    ? `Search, add a task, run a command, or ask ${answererName === 'OpenClaw' ? 'OpenClaw' : 'AI'}`
    : 'Search, add a task, or run a command';
}

/**
 * How long the capture relay's brightness window stays open, in ms.
 *
 * The field rests at zero intensity, so this — not `burstDecay` — is what makes
 * the strike visible at all: the restarted ripple is multiplied by the settled
 * level, and a field settled at 0 renders nothing however hard it is struck. It
 * outlasts the ring's trip across the bar and then closes, and RelayField's
 * settle lerp fades the last of it over ~300ms more.
 */
const CAPTURE_SWELL_MS = 700;

/**
 * The results panel's outer chrome. Dock: the floating card above the pill,
 * holding the scrolling list AND the multiselect run bar, so the bar stays
 * pinned under the list instead of scrolling with it. Launcher: nothing — the
 * card is the whole Command, and `order` places the list and bar inside it.
 */
function PanelShell({ isLauncher, children }: { isLauncher: boolean; children: ReactNode }) {
  if (isLauncher) return <>{children}</>;
  return (
    <div className="absolute left-0 right-0 bottom-full z-50 mb-2 flex flex-col overflow-hidden rounded-card border border-border bg-popover shadow-soft-lg">
      {children}
    </div>
  );
}

/**
 * @param variant which shell is hosting this instance — 'dock' (sidebar,
 *   default) or 'launcher' (the summoned command modal). Exposed as
 *   `data-omnibar-variant` so tests can target one shell unambiguously when
 *   both are mounted.
 * @param initialQuery seeds the input on mount (launcher only) — e.g. the `/`
 *   binding opens the launcher already in command mode.
 * @param initialCommandId opens the launcher with that command already picked
 *   (the chip state), when it takes a value and can run. The chat box's / list
 *   hands such a command over here, where its picker lives.
 * @param onAskBeacon overrides where "Ask AI" opens the chat. By default it
 *   summons Ask in the right rail on desktop, and switches to the Chat tab on
 *   mobile. Either way the omnibar only calls it while the AI gate says
 *   something answers.
 * @param onFocusChange reports the input's focus state to the parent (the dock
 *   drives its ambient relay from this — a stable signal, unlike container
 *   focus-within which sticks when a menu returns focus or a child unmounts).
 * @param onPulse fires on the INSTANT focus arrives (and on every ⌘K), for a
 *   one-shot flourish. Not derivable from onFocusChange: ⌘K on an already
 *   focused input fires no focus event but should still register.
 * @param captureRelay moves the relay INSIDE the pill and re-strikes it each
 *   time an item files itself. Off by default, which is desktop: there the
 *   field is a halo around the pill and the dock behind it carries the ambient
 *   one, so a second lit surface in the same 48px would be two fields arguing.
 *   The phone's dock has no well behind the capture bar at all (round 3), so
 *   there the bar itself is the surface, and the one thing it lights for is
 *   the app's core verb. See memory/plans/mobile-redesign.md § Motion.
 *
 *   Dock-only, and ignored under variant="launcher": a summoned modal closes on
 *   the add it would be answering, so the field would unmount before the ripple
 *   had crossed the bar. The launcher carries NO relay at all — neither this
 *   in-pill one nor the outer halo — because it renders as a card, not a pill,
 *   and the card's own elevation is what lifts it off the scrim.
 */
export function Omnibar({
  variant = 'dock',
  initialQuery,
  initialCommandId,
  onAskBeacon,
  onFocusChange,
  onPulse,
  captureRelay = false,
  placeholder: placeholderOverride,
  capsule,
  page = false,
  pageTabsBelow = false,
  addTo,
  addDay,
  addDayWord = 'Today',
  panelOnType = false,
  addDetails,
  onDetailsUsed,
}: {
  variant?: OmnibarVariant;
  initialQuery?: string;
  initialCommandId?: string;
  onAskBeacon?: () => void;
  onFocusChange?: (focused: boolean) => void;
  onPulse?: () => void;
  captureRelay?: boolean;
  /** Dock only: a layout's own resting line ("write a line…"). Commands still name theirs. */
  placeholder?: string;
  /**
   * Dock only: draw the bar as the phone's capture field (the mobile
   * overhaul's bar D, the iPhone app's capture bar) rather than the desktop's
   * keycap: 50pt tall with 16pt corners, raised on the paper, with `leading`
   * in front of the text (the grey + key) and `trailing` after it. With
   * `enterKey`, a ↵ keycap on a lime skirt stands at the right while there is
   * text, its corners nested in the field's; a tap on it is Enter, so it does
   * whatever Enter would (add, open the highlighted row, run a command).
   * Behaviour is the dock's, unchanged.
   */
  capsule?: { leading?: ReactNode; mid?: ReactNode; trailing?: ReactNode; enterKey?: boolean };
  /**
   * Launcher only: drawn as the phone's Search page (mobile overhaul phase 5,
   * components/shell/omni-launcher.tsx) rather than a floating card. The
   * results fill the page, the field sits at its foot as bar D's field and
   * carries the relay field under thin frost, brighter while typing. A query
   * nothing answers says so ("Nothing matches “q”.") over the add row, which
   * here reads "Add q to today" and adds it to today. Behaviour is the
   * launcher's otherwise.
   */
  page?: boolean;
  /** The Search page draws bar D's tabs under the field, which then keeps no
   *  bottom inset of its own (components/shell/omni-launcher.tsx). */
  pageTabsBelow?: boolean;
  /**
   * Dock only, the phone's field (Kirby, 2026-12-21): where ↵ files the words,
   * the tab the field was opened on. `today` adds a task on today;
   * `braindump` files it in the braindump, as the dock always has. The
   * panel's Actions offer the other one under it. Unset (the desktop dock),
   * the add row is the plain capture it has always been.
   */
  addTo?: 'today' | 'braindump';
  /**
   * The phone field's day (`yyyy-MM-dd`) for `addTo: 'today'`: the day the
   * planner is showing (lib/field-day.ts), and the word that names it.
   * Unset, today.
   */
  addDay?: string;
  addDayWord?: string;
  /**
   * Dock only: the results panel waits for the first character (Kirby's P1,
   * 2026-12-21), so a focus raises only the keyboard and the field, and the
   * frame does not jump before anything is typed.
   */
  panelOnType?: boolean;
  /**
   * Dock only, the phone's field: what its + menu set for the next add
   * (lib/add-details.ts). ↵ files the item with them, then `onDetailsUsed`
   * tells the dock to clear them.
   */
  addDetails?: AddDetails;
  onDetailsUsed?: () => void;
} = {}) {
  const isLauncher = variant === 'launcher';
  const isPage = isLauncher && page;
  const {
    items: allItems,
    tasks,
    habits,
    userTimezone,
    userId,
    projects,
    routines,
    seasons,
    goals,
    animationsEnabled,
  } = usePlannerStore(useShallow((s) => ({ items: s.items, tasks: s.tasks, habits: s.habits, userTimezone: s.userTimezone, userId: s.userId, projects: s.projects, routines: s.routines, seasons: s.seasons, goals: s.goals, animationsEnabled: s.animationsEnabled })));
  const away = useAwayStore((s) => s.periods);
  const router = useRouter();
  // Today, not selectedDate — the omnibar carries no date of its own.
  const searchTz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const searchTodayStr = toDateStr(new Date(), searchTz);
  const focusToken = useUIStore((s) => s.omnibarFocusToken);

  // The launcher can be summoned pre-seeded (the `/` binding opens it in command
  // mode); the dock always starts empty.
  const [query, setQuery] = useState(initialQuery ?? '');
  // The launcher opens with its resting panel already showing (it's a summoned
  // modal); the dock starts closed and opens on focus. Derived at init rather
  // than set in an effect so no synchronous setState-in-effect is needed.
  const [open, setOpen] = useState(isLauncher);
  const [focused, setFocused] = useState(false);
  /** Set once a command needing an argument is picked — the "chip" state. */
  const [activeCommand, setActiveCommand] = useState<DsulCommand | null>(null);
  /**
   * Multiselect in an entity picker: the ids marked so far, in mark order.
   * Held as raw ids and re-resolved every render (`livePicked`), so an item that
   * stops qualifying mid-selection silently drops out of every count and run.
   */
  const [picked, setPicked] = useState<string[]>([]);
  /** What the sr-only live region says after a keyboard edit to the marks. */
  const [announce, setAnnounce] = useState('');
  // Whether the click now being dispatched on a picker row carried the
  // multiselect modifier. cmdk's onSelect gets no event, so the row's
  // capture-phase click handler (which runs first, in the same dispatch) sets
  // this and onSelect reads it. Read off the click itself, never remembered
  // from an earlier event: a held Ctrl auto-repeats keydown, so any flag a
  // keypress could clear is gone by the time a slow Ctrl-click lands.
  const modClickRef = useRef(false);
  // True from an unmarking Backspace until the key is released, so a HELD key
  // stops after one pick instead of walking the selection and popping the chip.
  const backspaceHoldRef = useRef(false);
  const [isMac, setIsMac] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Ask's tap shake, control trial 7 (lib/kb-try.ts): autocorrect ON in the
  // phone's capture field, to see whether the suggestion bar alone makes it
  // shake too. Set on the element: cmdk spreads its own 'off' after ours.
  useEffect(() => {
    const el = inputRef.current;
    if (!el || variant !== 'dock' || readKbTry() !== 7) return;
    el.setAttribute('autocorrect', 'on');
    el.setAttribute('spellcheck', 'true');
  }, [variant]);
  const containerRef = useRef<HTMLDivElement>(null);
  // The results list, whose offset the phone's Search page keeps while a
  // result's page is on top (hooks/use-kept-scroll.ts).
  const listRef = useRef<HTMLDivElement>(null);
  const { keep: keepListScroll, drop: dropListScroll } = useKeptScroll(listRef);

  /**
   * The capture relay's two halves (see `captureRelay`), and the switch that
   * decides whether either exists.
   *
   * `filed` is a token, not a count: every change re-strikes the ripple from the
   * middle of the bar. `filing` is the brightness window it travels in — held
   * separately because the field rests dark, so the wave needs something to be
   * multiplied by. The mount is gated on `animationsEnabled`, the store value
   * that stamps `[data-reduce-motion]` on <html>: that attribute only reaches
   * CSS animations and transitions, and this is a canvas running its own RAF
   * loop, so honouring the setting has to be done here.
   *
   * `!isLauncher` is the deliberate half: `captureRelay` is a DOCK affordance,
   * and the launcher would unmount the field on the very add it answers. This
   * is also the switch the halo below reads (inverted), so the launcher always
   * lands on the halo branch rather than on neither.
   */
  const inPillRelay = captureRelay && !isLauncher;
  const relayOnCapture = RELAY.omnibar && inPillRelay && animationsEnabled;
  const [filed, setFiled] = useState(0);
  const [filing, setFiling] = useState(false);
  const filingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only on unmount. Re-running this on every render would cancel the window
  // the render that opened it just started.
  useEffect(
    () => () => {
      if (filingTimer.current) clearTimeout(filingTimer.current);
    },
    []
  );

  const ctx = useCommandContext({ openChat: onAskBeacon });
  // A summon with a command already picked lands in its chip state, once, on
  // mount (set during render, React's pattern for state derived from a prop).
  const [seeded, setSeeded] = useState(!initialCommandId);
  if (!seeded) {
    setSeeded(true);
    const seed = findCommand(initialCommandId!, ctx);
    if (seed?.argument && isAvailable(seed, ctx)) setActiveCommand(seed);
  }
  // The AI gate (lib/ai-registry.ts). Every chat affordance below — the `?`
  // prefix, the Ask rows, the `? chat` hint, ⌘Enter, the launcher's copy and
  // footer — exists only while something can answer. Fails closed: while the
  // status is unknown, `?` is just search text. With nothing connected yet
  // (`askInvite`), `?` is setup's door instead, and Ctrl+K's AI row is "Set
  // up AI" (or "Fix AI" while a saved key needs attention, `askFix`).
  const { canChat, answererName, askInvite: invited, askFix } = useAICapabilities();
  // Not on the phone: with no model connected it stays quiet, so `?` is plain
  // search text there and no row offers to set AI up (Settings holds Connect a
  // model; mobile overhaul phase 5).
  const askInvite = invited && !ctx.isMobile;
  // `?` starts from Ask home, so it writes to whoever home's To chip names
  // (lib/ask-to-store.ts): "Ask Claude" when that is a connected app.
  const homeTo = useAskToStore((st) => st.home);
  const homeToName = useAgentsStore((st) =>
    homeTo ? (st.agents.find((a) => a.assignee.toLowerCase() === homeTo.toLowerCase())?.name ?? null) : null
  );
  const askLabel = `Ask ${homeToName ?? answererName ?? 'AI'}`;
  const usage = useCommandUsageStore((s) => s.usage);
  const bindings = useShortcutBindings();

  useEffect(() => {
    setIsMac(typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform));
  }, []);

  /** Resolved key hint per shortcut id, for the right-aligned label. */
  const keyHints = useMemo(() => {
    const map = new Map<string, string>();
    for (const binding of bindings) map.set(binding.id, formatKeys(binding.keys, isMac).join(' '));
    return map;
  }, [bindings, isMac]);

  // Held in a ref so it stays OUT of the focusToken effect's deps. That effect
  // fires a pulse on every run, and its `focusToken > 0` guard stays true once
  // tripped — so an unmemoised onPulse in the deps would re-fire the wave on
  // every parent render.
  const onPulseRef = useRef(onPulse);
  useEffect(() => {
    onPulseRef.current = onPulse;
  });

  // ⌘K (and friends) focus request. Pulses unconditionally: when the input is
  // already focused, .focus() fires no focus event, and the shortcut should
  // still register as *something* happening.
  useEffect(() => {
    if (focusToken > 0) {
      inputRef.current?.focus();
      setOpen(true);
      onPulseRef.current?.();
    }
  }, [focusToken]);

  // The launcher is a summoned modal: it must open already focused (its resting
  // panel is shown via the initial `open` state above). The dock instead grabs
  // focus on demand via the focus token; here focus arrives with the mount.
  // Radix autofocus usually lands on the first focusable, but cmdk's combobox
  // input makes that unreliable, so claim it explicitly. `variant` is stable
  // per instance, so this runs once, on mount.
  useEffect(() => {
    if (variant !== 'launcher') return;
    inputRef.current?.focus();
  }, [variant]);

  // Report focus up so the dock can light its relay off a reliable signal.
  useEffect(() => {
    onFocusChange?.(focused);
  }, [focused, onFocusChange]);

  // Click outside closes the panel
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const trimmed = query.trim();
  // Prefixes are suspended while a command is waiting for its argument — a
  // project called "/etc" has to be typeable.
  const isCommandMode = !activeCommand && trimmed.startsWith('/');
  const isAddMode = !activeCommand && trimmed.startsWith('+');
  // With no chat, `?` is not a chat at all: the text searches like any other,
  // unless the gate invites setup (below).
  const isChatMode = canChat && !activeCommand && trimmed.startsWith('?');
  // Nothing connected, and the gate inviting: `?` is the door into setup,
  // which keeps the question to ask once something answers (lib/ask-pending.ts).
  // Only with `askInvite`. No AI, an unknown gate and chat Off here have no
  // setup to open, and a key turned down keeps `?` as text too: the fix
  // home's paste checks at once, with no consent line to name where a kept
  // question would go.
  const isSetupMode = askInvite && !canChat && !activeCommand && trimmed.startsWith('?');
  // Either way `?` leads and owns the panel: everything search, recents,
  // commands, Actions and bulk paste do with free text stands aside for it.
  const isQuestionMode = isChatMode || isSetupMode;
  const commandQuery = isCommandMode ? trimmed.slice(1).trim() : '';
  const addTitle = isAddMode ? trimmed.slice(1).trim() : trimmed;
  // Every prefix is stripped, not just '?': ⌘Enter sends to the chat from any
  // mode, and it must not send the literal '+' or '/' along with the text.
  const chatText =
    isQuestionMode || isAddMode || isCommandMode ? trimmed.slice(1).trim() : trimmed;

  // Leaves with the first character. A layout with its own resting line
  // (Notebook's "write a line…") keeps the page bare.
  const showSlashKey = !isLauncher && !activeCommand && query === '' && (!!capsule || !placeholderOverride);
  /** The / key and the Commands chip: type the `/`, or take a command back out. */
  const toggleCommands = () => {
    setQuery(isCommandMode ? '' : '/');
    setOpen(true);
    inputRef.current?.focus();
  };

  /* ── argument mode ─────────────────────────────────────────────────── */

  const argument = activeCommand?.argument;

  const argOptions = useMemo(() => {
    if (!activeCommand || argument?.kind !== 'enum') return [];
    return matchArgOptions(activeCommand, query, ctx);
  }, [activeCommand, argument, query, ctx]);

  /**
   * Entity picker rows. `tasks`/`habits` are in the deps because the search
   * reads them off the store non-reactively — without them, completing an item
   * would leave it sitting in the list for the next pick.
   */
  const entityOptions = useMemo(() => {
    if (!activeCommand || argument?.kind !== 'entity') return [];
    return matchEntityOptions(activeCommand, query, ctx);
    // tasks/habits look unused to the linter and are not: the search reads the
    // store non-reactively, so these are what re-run it after a mutation.
    // Without them, completing an item leaves it in the list for the next pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCommand, argument, query, ctx, tasks, habits]);

  /**
   * Multiselect is a capability of the ARGUMENT (`runMany` present), never a
   * check on a command id — every itemCommand has it unless its spec opts out.
   */
  const canMulti = !!activeCommand && argument?.kind === 'entity' && !!argument.runMany;

  /**
   * The marks as live options. Resolved through the argument, not looked up in
   * `entityOptions`: the rows are capped and filtered by the query, and a mark
   * has to outlive the query that surfaced it. Same deps (and the same reason
   * for tasks/habits) as `entityOptions`.
   */
  const resolvedPicked = useMemo(() => {
    if (!activeCommand || argument?.kind !== 'entity' || !argument.runMany) return [];
    if (picked.length === 0) return [];
    return argument.resolve
      ? argument.resolve(picked, ctx)
      : entityOptions.filter((o) => picked.includes(o.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCommand, argument, picked, ctx, entityOptions, tasks, habits]);
  /** Every count, row state, key gate and run reads this, never `picked`. */
  const livePicked = useMemo(() => resolvedPicked.map((o) => o.value), [resolvedPicked]);
  /** Marked rows the current query hides — shown under "Also selected". */
  const hiddenPicked = useMemo(
    () => resolvedPicked.filter((o) => !entityOptions.some((e) => e.value === o.value)),
    [resolvedPicked, entityOptions],
  );
  const pickedCount = livePicked.length;

  const setMarks = (next: string[], message = '') => {
    setPicked(next);
    setAnnounce(message);
  };

  /** Marks or unmarks one row, pruning ids that no longer resolve on the way. */
  const toggle = (id: string) => {
    const live = picked.filter((x) => livePicked.includes(x));
    setMarks(live.includes(id) ? live.filter((x) => x !== id) : [...live, id]);
  };

  const argError = useMemo(() => {
    if (argument?.kind !== 'text' || !query.trim()) return null;
    return argument.validate?.(query) ?? null;
  }, [argument, query]);

  /* ── rows ──────────────────────────────────────────────────────────── */

  /**
   * Goals, resolved BESIDE the item sections rather than inside them — a goal
   * is not an Item, needs a navigate action rather than an edit, and the key
   * `goal` would collide with a custom item type of that name. See searchGoals.
   */
  const goalsOn = useGoalsEnabled();
  const goalHits = useMemo(() => {
    // The extension gate comes first. A hit here navigates to /goal/[id], which
    // is an inert page while Goals is off — so a channel that still answered
    // would be offering a door to a room the same switch has shut. The
    // extension stays findable in Settings, which is where "off" belongs.
    if (!goalsOn) return [];
    // Same four-mode gate the item results carry. Without it a `/`, `+` or `?`
    // prefix still ran a substring search — and since a goal's `why` is
    // paragraph-shaped, prose containing a slash meant pressing `/` could
    // render a Goals section above the command palette.
    if (activeCommand || isCommandMode || isAddMode || isQuestionMode) return [];
    const trimmed = query.trim();
    if (!trimmed) return [];
    // Ended goals sort last inside the cap. They stay findable — searching by
    // name is how you reach a record — but four achieved goals must not push
    // the one you are running off the list.
    return sortGoalsForDisplay(searchGoals(trimmed, goals)).slice(0, 4);
  }, [goalsOn, query, goals, activeCommand, isCommandMode, isAddMode, isQuestionMode]);

  /** Search hits as one section per item type; row caps live in groupResults. */
  // Subtasks sit outside the `tasks` projection, so search is handed them
  // separately and answers a hit with its parent (lib/search.ts).
  const subtasks = useMemo(
    () => allItems.filter((i) => i.type !== 'habit' && !!i.parentItemId) as unknown as Task[],
    [allItems]
  );
  const searchResults = useMemo(() => {
    if (activeCommand || isCommandMode || isAddMode || isQuestionMode || !trimmed) return null;
    return searchItems(trimmed, tasks, habits, subtasks);
  }, [trimmed, activeCommand, isCommandMode, isAddMode, isQuestionMode, tasks, habits, subtasks]);
  const results = useMemo<SearchGroup[]>(
    () => (searchResults ? groupResults(searchResults) : []),
    [searchResults]
  );
  const viaSubtask = searchResults?.viaSubtask;
  const viaNotes = searchResults?.viaNotes;

  /** Plain text search, no prefix and no picker: what the sections below answer. */
  const plainSearch =
    !activeCommand && !isCommandMode && !isAddMode && !isQuestionMode && !!trimmed;

  /** Projects, routines and seasons by name; each opens its own page. */
  const containerHits = useMemo<ContainerHit[]>(
    () => (plainSearch ? searchContainers(trimmed, { projects, routines, seasons }) : []),
    [plainSearch, trimmed, projects, routines, seasons]
  );

  /**
   * The bin (Trash in Organize), fetched once per search: when text first
   * goes in, kept while it is edited, dropped when the box empties. Local on purpose: the bin must never enter the
   * planner store (components/planner/organize/sections/trash.tsx). Opening a
   * result goes to Trash in Organize, which re-reads it, so a stale row here
   * costs at most one look at a thing already restored.
   */
  // Not gated on Organize: Trash rides no extension (console-rail.tsx), since
  // deleting isn't gated either and this is the only way back.
  const openConsoleAt = useOpenConsole();
  const [bin, setBin] = useState<{ userId: string; entries: TrashEntry[] } | null>(null);
  // Dropped when the box empties, so something deleted a minute ago is
  // findable next time. Adjusted during render (React's "state from a prop
  // change" pattern), not in an effect.
  const [binSession, setBinSession] = useState(plainSearch);
  if (binSession !== plainSearch) {
    setBinSession(plainSearch);
    if (!plainSearch) setBin(null);
  }
  const binWanted = plainSearch && !!userId;
  const binFetching = useRef<string | null>(null);
  useEffect(() => {
    if (!binWanted || !userId) return;
    if (bin?.userId === userId || binFetching.current === userId) return;
    binFetching.current = userId;
    listDeleted(userId)
      .then((entries) => {
        // Dropped if the account changed while it was out.
        if (usePlannerStore.getState().userId === userId) setBin({ userId, entries });
      })
      // Quiet on failure: Trash itself says so. Here a miss only means no
      // bin rows, and the next search tries again.
      .catch((error) => console.error('omnibar bin fetch failed', error))
      .finally(() => {
        if (binFetching.current === userId) binFetching.current = null;
      });
  }, [binWanted, userId, bin]);
  const binHits = useMemo(
    () => (binWanted && bin?.userId === userId ? searchBin(trimmed, bin.entries) : []),
    [binWanted, bin, userId, trimmed]
  );

  /**
   * Saved conversations, by title or by what was said, from the server's own
   * search (the one Ask's history uses, in a slot of its own). Debounced like
   * Ask's; nothing is asked until the text is long enough to be a search.
   */
  const runOmniSearch = useConversationsStore((s) => s.runOmniSearch);
  const omniSearch = useConversationsStore((s) => s.omniSearch);
  const chatQuery = plainSearch && canChat ? trimmed : '';
  useEffect(() => {
    if (Array.from(chatQuery).length < CHAT_LIMITS.searchMin) return;
    const timer = setTimeout(() => runOmniSearch(chatQuery), 250);
    return () => clearTimeout(timer);
  }, [chatQuery, runOmniSearch]);
  const chatHits = useMemo(
    () =>
      chatQuery && omniSearch.status === 'done' && omniSearch.q === Array.from(chatQuery).slice(0, CHAT_LIMITS.searchMax).join('')
        ? omniSearch.hits.slice(0, 3)
        : [],
    [chatQuery, omniSearch]
  );

  /**
   * Every command the typed free text reaches, ranked and uncapped. The flat
   * list below takes its slice, and the launcher's setup door asks it whether
   * the text names Set up AI or Fix AI.
   */
  const freeTextMatches = useMemo<CommandRow[]>(() => {
    if (activeCommand || isAddMode || isQuestionMode || isCommandMode || !trimmed) return [];
    return matchCommands(trimmed, ctx, { usage });
  }, [activeCommand, isAddMode, isQuestionMode, isCommandMode, trimmed, ctx, usage]);

  /**
   * Launcher only: Ctrl+K's one AI row while nothing answers. "Set up AI"
   * while the gate invites (`ai.setup`), "Fix AI" while a saved key needs
   * attention (`ai.fix`), drawn inline FIRST in Actions, above Add task, the
   * way the connected launcher carries "Ask AI" inline (F15). At rest it is
   * always there; with text, only when the text reaches the command (the
   * registry's own ranking, so "ai", "setup" or "connect" find it and "milk"
   * does not). Never in `/`, where it is an ordinary Rituals row, in `+`, or
   * under `?`, which has its own door. The dock leaves both as ordinary ranked
   * rows: it rests capture-first, and Enter there must still add the task.
   */
  const setupDoor = useMemo<DsulCommand | null>(() => {
    if (!isLauncher || activeCommand || isCommandMode || isAddMode || isQuestionMode) return null;
    const id = askInvite ? 'ai.setup' : askFix ? 'ai.fix' : null;
    if (!id) return null;
    if (!trimmed) {
      const command = findCommand(id, ctx);
      return command && !isHidden(command, ctx) ? command : null;
    }
    return freeTextMatches.find((row) => row.command.id === id)?.command ?? null;
  }, [isLauncher, activeCommand, isCommandMode, isAddMode, isQuestionMode, askInvite, askFix, trimmed, ctx, freeTextMatches]);

  /**
   * The "Recently used" rows, kept out of `commandRows` so they render as
   * their own labelled section rather than blending into the actions that are
   * always on offer. Only shown when you have not typed a query — once you are
   * searching, relevance is the only ordering that makes sense.
   *
   * Add task and Ask AI are excluded: the inline rows below already are
   * those two commands, so a recent entry for either would render twice. So
   * is the launcher's setup door while it is drawn, for the same reason.
   */
  const recentCommandRows = useMemo<CommandRow[]>(() => {
    if (activeCommand || isAddMode || isQuestionMode) return [];
    if (trimmed && !(isCommandMode && !commandQuery)) return [];
    return recentRows(ctx, usage, 6)
      .filter(
        (row) =>
          row.command.id !== 'create.task' &&
          row.command.id !== 'rituals.chat' &&
          row.command.id !== setupDoor?.id,
      )
      .slice(0, ctx.isMobile ? 3 : 4);
  }, [activeCommand, isAddMode, isQuestionMode, isCommandMode, commandQuery, trimmed, ctx, usage, setupDoor]);

  /** Every match in "/" mode, before the phone's cap. */
  const commandMatches = useMemo<CommandRow[]>(
    () => (isCommandMode && !activeCommand ? typedNamesFirst(matchCommands(commandQuery, ctx, { usage }), commandQuery) : []),
    [activeCommand, isCommandMode, commandQuery, ctx, usage],
  );
  const typedName = isCommandMode ? typedCommandName(query, commandMatches) : null;
  useNameUnderline(inputRef, query, typedName);

  const commandRows = useMemo<CommandRow[]>(() => {
    if (activeCommand || isAddMode || isQuestionMode) return [];

    // Resting state: nothing but the recents section above and the inline
    // add / chat rows below.
    if (!trimmed) return [];

    if (isCommandMode) {
      return ctx.isMobile ? commandMatches.slice(0, MOBILE_ROW_LIMIT) : commandMatches;
    }

    // Free text: the inline quick-add and Ask AI rows below already ARE
    // those two commands, so drop the duplicates before capping. Per-goal
    // "Open X" commands go the same way and for the same reason — the Goals
    // section above is those rows, with the same destination — and leaving both
    // in also spent one of a capped four slots on a repeat. In COMMAND mode
    // they stay: the goal channel is gated off there, so the command row is the
    // only way to reach a goal by typing. The launcher's setup door is the
    // inline row above Add task while it is drawn, so it goes too.
    return freeTextMatches
      .filter(
        (row) =>
          row.command.id !== 'create.task' &&
          row.command.id !== 'rituals.chat' &&
          row.command.id !== setupDoor?.id &&
          !row.command.id.startsWith('goal.open.'),
      )
      .slice(0, ctx.isMobile ? 3 : FREE_TEXT_COMMAND_LIMIT);
  }, [activeCommand, isAddMode, isQuestionMode, isCommandMode, commandMatches, trimmed, ctx, freeTextMatches, setupDoor]);

  /**
   * Grouped headings only in the full palette on desktop. On mobile the panel
   * is 320px tall and nine group headings would eat most of it before a row
   * rendered, so it stays a flat ranked list there.
   */
  const grouped = useMemo(
    // commandRows.length matters: groupRows([]) is an empty ARRAY, which is
    // truthy, so `grouped?.map` would render nothing while `!grouped` also
    // skipped the fallback — leaving an empty popover for a query like "/zzz".
    () =>
      isCommandMode && !ctx.isMobile && commandRows.length > 0 ? groupRows(commandRows) : null,
    [isCommandMode, ctx.isMobile, commandRows]
  );

  /* ── actions ───────────────────────────────────────────────────────── */

  const closeAndClear = () => {
    setQuery('');
    setActiveCommand(null);
    setMarks([]);
    setOpen(false);
  };

  const clearArgument = () => {
    setActiveCommand(null);
    setMarks([]);
    setQuery('');
    inputRef.current?.focus();
  };

  // In the launcher, a terminal action closes the modal — UNLESS the action
  // itself opened another dialog (edit item, add, organize, bulk-add), which has
  // already replaced the launcher slot in ui-store; closing then would clobber
  // that new dialog. So only close while the launcher is still the active
  // dialog. No-op for the dock.
  const closeLauncher = () => {
    if (!isLauncher) return;
    const ui = useUIStore.getState();
    if (ui.activeDialog?.type === 'launcher') ui.closeDialog();
  };

  /**
   * The phone's Search page opens a result as a page (lib/phone-pages.ts) and
   * stays open beneath it, query and results as they were: the planner is
   * kept alive behind the page (PlannerKeeper's hidden Activity), so Back to
   * `/` shows Search again instead of the tab under it. True when it took the
   * open; anywhere else the launcher closes as it always has.
   */
  const openFromSearchPage = (href: string, value: string): boolean => {
    if (!isPage) return false;
    // Noted before the push: the hidden list loses its offset (display: none).
    keepRowScroll(value);
    if (openPhonePage(href)) return true;
    dropListScroll();
    return false;
  };

  /**
   * Notes the results list's offset and the row being opened (by its cmdk
   * value), so Back to Search lands where it was with that row in view.
   */
  const keepRowScroll = (value: string): void => {
    const row =
      Array.from(listRef.current?.querySelectorAll('[cmdk-item]') ?? []).find(
        (el) => el.getAttribute('data-value') === value,
      ) ?? null;
    keepListScroll(row);
  };

  const runCommand = (command: DsulCommand, arg?: string) => {
    if (!isAvailable(command, ctx)) return;

    // Needs a value and doesn't have one yet — chip it and wait.
    if (command.argument && arg === undefined) {
      setActiveCommand(command);
      setMarks([]);
      setQuery('');
      inputRef.current?.focus();
      return;
    }

    command.run(ctx, arg);
    useCommandUsageStore.getState().record(command.id);
    closeAndClear();
    closeLauncher();
  };

  /**
   * Runs the chip's command on every marked id as ONE undo step (the argument's
   * `runMany` owns the batching). Usage is recorded once, not per item, so a
   * batch doesn't inflate the command's ranking. The picker closes even on a
   * throw: a partially applied selection left open invites a retry that would
   * toggle the already-done items straight back.
   */
  const runPicked = (ids: string[]) => {
    if (!activeCommand || argument?.kind !== 'entity' || !argument.runMany) return;
    const unique = [...new Set(ids)];
    if (unique.length === 0 || !isAvailable(activeCommand, ctx)) {
      setMarks([], 'Nothing selected can take this now');
      return;
    }
    let ok = false;
    try {
      argument.runMany(ctx, unique);
      ok = true;
    } finally {
      if (ok) useCommandUsageStore.getState().record(activeCommand.id);
      closeAndClear();
      closeLauncher();
    }
  };

  /** The cmdk-highlighted picker row's id, read off the DOM (cmdk's value is uncontrolled). */
  const highlightedArg = () =>
    containerRef.current
      ?.querySelector('[cmdk-item][data-selected="true"]')
      ?.getAttribute('data-arg') ?? null;

  const quickAdd = () => {
    if (!addTitle) {
      // Nothing has been filed yet — the dialog is where that decision still
      // gets made, so there is nothing for the relay to answer.
      openAddDialog('task');
      useCommandUsageStore.getState().record('create.task');
      closeAndClear();
      // openAddDialog replaced the launcher slot, so this is a no-op — except
      // during the look-only preview, which DEFERS the dialog (lib/ui-store.ts)
      // and leaves the launcher in the slot. Its promotion at landing waits for
      // a free slot, so a launcher left open would cost the dialog.
      closeLauncher();
      return;
    }
    // Held while the planner's load is in flight (lib/held-captures.ts), so the text
    // is never lost to a cold load or the preview; everything below runs as for an add.
    if (!isLauncher && hasDetails(addDetails)) {
      captureWithDetails(addTitle, undefined, addDetails);
      onDetailsUsed?.();
    } else captureTask(addTitle);
    // The launcher is a one-shot command surface: close after the add. The dock
    // stays open and refocuses for rapid successive capture. Nothing to strike
    // on the way out — `relayOnCapture` is false here by construction (the field
    // is dock-only), and a modal that unmounts on the add has no bar to light.
    if (isLauncher) {
      closeAndClear();
      closeLauncher();
      return;
    }
    // Dock, phone: the bar answers the add it just filed. Desktop leaves this
    // off and keeps the halo instead.
    if (relayOnCapture) {
      setFiled((n) => n + 1);
      setFiling(true);
      if (filingTimer.current) clearTimeout(filingTimer.current);
      filingTimer.current = setTimeout(() => setFiling(false), CAPTURE_SWELL_MS);
    }
    setQuery('');
    inputRef.current?.focus();
  };

  /**
   * The Search page's add row: the words as a task on today, not the
   * braindump (the page names the day). Before the planner has settled it is
   * held as any capture is (lib/held-captures.ts), with its day.
   */
  const addToToday = () => {
    if (!addTitle) return quickAdd();
    const s = usePlannerStore.getState();
    if (selectPlannerSettled(s)) s.addTask({ title: addTitle, startDate: searchTodayStr });
    // Held through the load WITH its day, so it lands on today, not in the
    // braindump (Kirby, 2026-12-21: "Add to Today" filed to the Braindump
    // whenever the planner was still loading).
    else captureTask(addTitle, 'task', searchTodayStr);
    useCommandUsageStore.getState().record('create.task');
    closeAndClear();
    closeLauncher();
  };

  /**
   * The phone field's add to a day (`addTo`): the words as a task on the day
   * the planner is showing (`addDay`, today when unset), then the bar answers
   * as any dock add does (relay, cleared, caret kept). Before the planner has
   * settled it is held as any capture is, with its day.
   */
  const addTodayFromDock = () => {
    if (!addTitle) return quickAdd();
    const s = usePlannerStore.getState();
    const day = addDay ?? searchTodayStr;
    if (hasDetails(addDetails)) {
      captureWithDetails(addTitle, day, addDetails);
      onDetailsUsed?.();
    } else if (selectPlannerSettled(s)) s.addTask({ title: addTitle, startDate: day });
    // Held through the load WITH its day, so it lands on that day, not in the
    // braindump (Kirby, 2026-12-21: "Add to Today" filed to the Braindump
    // whenever the planner was still loading).
    else captureTask(addTitle, 'task', day);
    useCommandUsageStore.getState().record('create.task');
    if (relayOnCapture) {
      setFiled((n) => n + 1);
      setFiling(true);
      if (filingTimer.current) clearTimeout(filingTimer.current);
      filingTimer.current = setTimeout(() => setFiling(false), CAPTURE_SWELL_MS);
    }
    setQuery('');
    inputRef.current?.focus();
  };
  /** The field's ↵ on the phone: to the tab it was opened on. */
  const addHere = addTo === 'today' && !isLauncher ? addTodayFromDock : quickAdd;

  const askBeacon = () => {
    // Read fresh, not from the render: the gate can drop (a key rejected
    // mid-session) between the render that drew a row and the keypress on it.
    if (!getAICapabilities().canChat) return;
    // lib/open-chat.ts opens chat (Ask in the right rail on desktop, the chat
    // tab on the phone) and decides which conversation. Nothing opens it
    // first: that route reads whether Ask was already showing before it
    // reveals it.
    askFromCommandBar(chatText, ctx.isMobile);
    useCommandUsageStore.getState().record('rituals.chat');
    closeAndClear();
    inputRef.current?.blur();
    // Ask opens in the right rail (not a dialog), so the launcher is still
    // active — close it so the modal doesn't sit over the conversation.
    closeLauncher();
  };

  /**
   * `?` with nothing connected: keep the question, then open setup (the
   * column on desktop, the Ask tab's setup page on the phone), where it shows
   * as YOUR QUESTION and is asked once something answers. A bare `?` keeps
   * nothing and only opens.
   */
  const openSetupDoor = () => {
    // Read fresh, as askBeacon does: a press after the gate moved (AI hidden
    // from another device, a connection made elsewhere) must not keep a
    // question no setup page will show or offer to clear. The next render
    // drops the row, and `?` is text again.
    if (!getAICapabilities().askInvite) return;
    if (chatText) keepQuestion(chatText);
    openSetup(ctx.isMobile);
    closeAndClear();
    // Blurred, as for Ask: the setup column moves focus it finds lost to its
    // heading, and the phone's keyboard goes down over the setup page.
    inputRef.current?.blur();
    closeLauncher();
  };

  /* ── rendering ─────────────────────────────────────────────────────── */

  /**
   * Launcher only: a lime "↵ verb" pill previewing what Enter does on the
   * HIGHLIGHTED row. Hidden until the row is cmdk-selected (via group-data on the
   * CommandItem, which carries `group` + `data-selected`), so exactly one is ever
   * lit — the accent spent once, on the active row. Renders nothing in the dock,
   * which keeps its plain right-aligned key hints.
   *
   * The pill is always the LAST thing in the row, inside one `ml-auto` trailing
   * slot that also holds the row's hint (shortcut, "Paused", goal state). It
   * used to carry its own `ml-auto` beside the hint's, and flex splits free
   * space between auto margins — so the pill floated mid-row at a spot set by
   * the title's length. One auto margin pins its right edge to the row's.
   * `leading-none` keeps it shorter than the row's 17px line: with the inherited
   * line-height it measured 21px and grew the highlighted row by 4px on hover.
   */
  const trailing = (verb: string, hint?: ReactNode) =>
    !isLauncher && !hint ? null : (
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {hint}
        {isLauncher && (
          <span
            aria-hidden
            data-testid="omnibar-enter-pill"
            className="hidden items-center gap-1 rounded-[5px] border border-border bg-secondary px-1.5 py-0.5 text-(length:--text-xs) leading-none font-medium text-foreground group-data-[selected=true]:inline-flex"
          >
            <CornerDownLeft className="size-3" />
            {verb}
          </span>
        )}
      </span>
    );

  /**
   * What a text argument's row says for `value`: the command's preview when it
   * has one ("Vacation mode until Tue, Oct 20" and a line under it), else its
   * label and the value in quotes, or the error the value fails with.
   */
  const textArgBody = (command: DsulCommand, value: string) => {
    const arg = command.argument;
    if (arg?.kind !== 'text') return null;
    const error = value ? (arg.validate?.(value) ?? null) : null;
    if (error) return <span className="text-destructive">{error}</span>;
    if (!value) return <span className="text-muted-foreground">{arg.placeholder}</span>;
    const preview = arg.preview?.(value, ctx);
    if (preview) {
      return (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{preview.label}</span>
          {preview.detail && (
            <span className="truncate text-xs text-muted-foreground">{preview.detail}</span>
          )}
        </span>
      );
    }
    return (
      <>
        {resolveLabel(command, ctx)} <span className="font-content">“{value}”</span>
      </>
    );
  };

  /** A text argument's chip ("Change what's paused"), beside Enter. */
  const textArgChip = (command: DsulCommand, value: string) => {
    const arg = command.argument;
    if (arg?.kind !== 'text' || !arg.chip) return null;
    const chip = arg.chip;
    return (
      <button
        type="button"
        data-testid="omnibar-arg-chip"
        // Not a cmdk row: a pointer press must not also select the row under it.
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          chip.run(ctx, value);
          useCommandUsageStore.getState().record(command.id);
          closeAndClear();
          closeLauncher();
        }}
        className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
      >
        {chip.label}
      </button>
    );
  };

  /**
   * "vacation until tue" typed as one line: the row previews what Enter will
   * do and runs it in one step. A value that does not read yet opens the
   * command's own line with the value already in it, where its error shows.
   */
  const renderInlineArgRow = (row: CommandRow, value: string) => {
    const arg = row.command.argument;
    const valid = arg?.kind === 'text' && !arg.validate?.(value);
    return (
      <CommandItem
        key={row.value}
        value={row.value}
        disabled={row.disabled}
        data-testid="omnibar-row"
        className="group"
        data-command-id={row.command.id}
        data-arg={value}
        onSelect={() => {
          if (valid) {
            runCommand(row.command, value);
            return;
          }
          runCommand(row.command);
          setQuery(value);
        }}
      >
        {/* No name here, unlike the rows below: the preview needs the width, and
            the name is already underlined in the field. */}
        <row.command.icon className="h-4 w-4 text-muted-foreground" />
        <span className="min-w-0 flex-1">{textArgBody(row.command, value)}</span>
        {textArgChip(row.command, value)}
      </CommandItem>
    );
  };

  const renderCommandRow = (row: CommandRow) => {
    if (row.inlineArg !== undefined) return renderInlineArgRow(row, row.inlineArg);
    const Icon = row.arg?.icon ?? row.command.icon;
    const needsArgument = !!row.command.argument && !row.arg;

    // In "/" mode the list reads as things to type: the name leads the row and
    // what it does follows in grey, with no icon (Kirby, 2027-01-01). Only
    // there, since the slash form is not truthful anywhere else. A command with
    // no typed name keeps its words in ink.
    const name = isCommandMode ? rowName(row, commandQuery) : undefined;
    const keyHint =
      row.command.shortcut && !ctx.isMobile ? keyHints.get(row.command.shortcut.id) : undefined;

    return (
      <CommandItem
        key={row.value}
        value={row.value}
        disabled={row.disabled}
        data-testid="omnibar-row"
        className="group"
        // The command id, not the row copy. Row labels collide with their own
        // group headings ('Settings' is both a command and a group), so text
        // matching resolves by scoring accident and becomes a strict-mode
        // violation the moment keywords change.
        data-command-id={row.command.id}
        data-arg={row.arg?.value ?? ''}
        onSelect={() => runCommand(row.command, row.arg?.value)}
      >
        {!isCommandMode && <Icon className="h-4 w-4 text-muted-foreground" />}
        {/* One baseline for the two faces. */}
        <span className="flex min-w-0 items-baseline gap-2">
          <CommandName name={name} query={commandQuery} />
          <span className={cn('truncate', name && 'text-muted-foreground')}>
            {row.label}
            {needsArgument && <span className="text-muted-foreground">…</span>}
          </span>
        </span>
        {trailing(
          row.command.verb ?? 'run',
          keyHint && <CommandShortcut>{keyHint}</CommandShortcut>,
        )}
      </CommandItem>
    );
  };

  /**
   * Its own labelled section so a recent command never reads as one of the
   * fixed actions. Position differs by mode on purpose: at rest it sits BELOW
   * the actions, so Enter still means "add a task"; in /command mode it sits on
   * top, where it is the whole point and would otherwise be buried under
   * thirty rows nobody scrolls to.
   */
  /** The Search page's miss: plain text that nothing answers, commands included. */
  const noMatch =
    isPage &&
    plainSearch &&
    results.length === 0 &&
    goalHits.length === 0 &&
    containerHits.length === 0 &&
    chatHits.length === 0 &&
    binHits.length === 0 &&
    commandRows.length === 0;

  const recentGroup =
    recentCommandRows.length > 0 ? (
      <CommandGroup heading={RECENT_HEADING}>
        {recentCommandRows.map(renderCommandRow)}
      </CommandGroup>
    ) : null;

  /**
   * An item row inside the picker. Deliberately shaped like the search results
   * further down — same glyphs, same strikethrough for done, same container
   * icon — so picking "which item" looks the same wherever you are doing it.
   */
  const renderEntityOption = (option: CommandEntityOption) => {
    const Icon = option.icon;
    const id = option.value;
    const checked = canMulti && livePicked.includes(id);
    return (
      <CommandItem
        key={id}
        value={`arg:${id}`}
        className="group"
        data-testid="omnibar-entity-row"
        // Addressable for the same reason renderCommandRow is: an entity row's
        // only other handle is its label, and item titles are user data. The
        // command id rides along so a picker row is unambiguous about which
        // command it would run.
        data-command-id={activeCommand?.id}
        data-arg={id}
        // Its own attribute: data-selected / aria-selected are cmdk's CURSOR, and
        // a mark has to read differently from the highlighted row.
        data-checked={checked || undefined}
        aria-checked={canMulti ? checked : undefined}
        // cmdk overwrites a caller's onClick, but not onClickCapture. No Shift
        // (it reads as a range) and no Ctrl on a Mac (that's the context menu).
        onClickCapture={(e) => {
          modClickRef.current = isMac ? e.metaKey : e.metaKey || e.ctrlKey;
        }}
        onMouseDown={(e) => {
          const mod = isMac ? e.metaKey : e.metaKey || e.ctrlKey;
          // Keep focus (and the phone's keyboard) in the input while toggling.
          if (canMulti && (mod || pickedCount > 0)) e.preventDefault();
        }}
        onSelect={() => {
          if (!activeCommand) return;
          const mod = modClickRef.current;
          modClickRef.current = false;
          // Once anything is marked, a plain click or tap toggles too — nothing
          // marked, and it runs on this one item exactly as it always has.
          if (canMulti && (mod || pickedCount > 0)) toggle(id);
          else runCommand(activeCommand, id);
        }}
      >
        {canMulti && (
          <span
            aria-hidden="true"
            data-testid="omnibar-entity-check"
            // The hit area is the row's full height and wider than the square;
            // 44pt on the phone, where it is the only way into a selection.
            className={cn(
              '-my-1.5 -ml-2 flex shrink-0 cursor-pointer items-center justify-center self-stretch',
              ctx.isMobile ? 'w-11' : 'w-8',
            )}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              modClickRef.current = false;
              toggle(id);
            }}
          >
            {/* A square, so it never reads as the done glyph. Shown and hidden
                with visibility, never opacity — the checked fill is the lime
                accent, which must not fade (CLAUDE.md). */}
            <span
              className={cn(
                'flex size-4 items-center justify-center rounded-sm',
                checked
                  ? 'bg-primary text-primary-foreground'
                  : cn(
                      'border border-border',
                      ctx.isMobile || pickedCount > 0
                        ? 'visible'
                        : 'invisible group-hover:visible group-data-[selected=true]:visible',
                    ),
              )}
            >
              {checked && <Check className="size-3 text-primary-foreground" />}
            </span>
          </span>
        )}
        <Icon
          className={cn('h-4 w-4', option.done ? 'text-success' : 'text-muted-foreground/50')}
        />
        {option.container && (
          <CategoryIcon glyph={option.container.glyph} name={option.container.name} />
        )}
        <span
          className={cn(
            'truncate font-content text-content',
            option.done && 'text-muted-foreground line-through'
          )}
        >
          {option.label}
        </span>
        {option.detail && <CommandShortcut>{option.detail}</CommandShortcut>}
      </CommandItem>
    );
  };

  const renderArgOption = (option: CommandArgOption) => {
    const Icon = option.icon;
    return (
      <CommandItem
        key={option.value}
        value={`arg:${option.value}`}
        onSelect={() => activeCommand && runCommand(activeCommand, option.value)}
      >
        {Icon ? <Icon className="h-4 w-4 text-muted-foreground" /> : <span className="w-4" />}
        <span className="truncate">{option.label}</span>
        {option.active && <CommandShortcut>current</CommandShortcut>}
      </CommandItem>
    );
  };

  return (
    <div
      ref={containerRef}
      className={cn('relative', isPage && 'flex h-full min-h-0 flex-col')}
      data-tour="omnibar"
      data-omnibar-variant={variant}
      data-omnibar-page={isPage || undefined}
    >
      <Command
        shouldFilter={false}
        loop
        className={cn(
          // Launcher: ONE floating card. The input row and the results stack
          // inside it (Command is already flex-col; `order` puts the input on
          // top — see the input wrapper below). The card owns the border +
          // elevation, so its children carry no chrome of their own.
          // Dock: transparent; the pill and its floating panel are the surfaces.
          //
          // The radius/shadow use the bracket form on purpose: --radius-card is
          // an @theme token (so `rounded-card` mints), but the cmdk base Command
          // already carries `rounded-md`, and twMerge doesn't know `rounded-card`
          // is a radius — it would keep BOTH and let source order pick. The
          // arbitrary form IS recognised, so it drops the base rounded-md.
          // --shadow-elev-lg is declared OUTSIDE @theme, so `shadow-elev-lg`
          // mints nothing; the var form is how the rest of the app spends it.
          isPage
            ? 'min-h-0 flex-1 overflow-hidden rounded-none bg-transparent'
            : isLauncher
              ? 'h-auto overflow-hidden rounded-[var(--radius-card)] border border-border bg-popover shadow-[var(--shadow-elev-lg)]'
              : 'overflow-visible bg-transparent',
        )}
      >
        {/* Results panel. Dock: floats above the pill (absolute). Launcher: a
            flush section inside the card, below the input, divided by a hairline. */}
        {open && (!panelOnType || isLauncher || query !== '') && (
          <PanelShell isLauncher={isLauncher}>
            <CommandList
              ref={listRef}
              data-testid="omnibar-panel"
              className={cn(
                'overflow-y-auto p-1',
                isPage
                  ? 'order-1 max-h-none min-h-0 flex-1 px-2'
                  : isLauncher
                    ? 'order-2 max-h-[min(20rem,55vh)] border-t border-border'
                    : 'max-h-80',
              )}
            >
              {/* Argument mode owns the whole panel — nothing else is relevant
                  while a command is waiting for its value. */}
              {activeCommand ? (
                <>
                  <CommandGroup heading={argument?.placeholder ?? 'Value'}>
                    {argument?.kind === 'text' ? (
                      <CommandItem
                        value="arg-submit"
                        disabled={!!argError || !query.trim()}
                        onSelect={() => runCommand(activeCommand, query.trim())}
                      >
                        <activeCommand.icon className="h-4 w-4 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">
                          {textArgBody(activeCommand, query.trim())}
                        </span>
                        {textArgChip(activeCommand, query.trim())}
                      </CommandItem>
                    ) : argument?.kind === 'entity' ? (
                      entityOptions.length > 0 ? (
                        entityOptions.map(renderEntityOption)
                      ) : (
                        // The command's own copy, not "No match": the picker is
                        // pre-filtered to what this command can act on, so an empty
                        // list usually means nothing QUALIFIES, not that the query
                        // was wrong.
                        <div className="px-3 py-2 text-sm text-muted-foreground">
                          {argument.emptyLabel}
                        </div>
                      )
                    ) : argOptions.length > 0 ? (
                      argOptions.map(renderArgOption)
                    ) : (
                      <div className="px-3 py-2 text-sm text-muted-foreground">No match</div>
                    )}
                  </CommandGroup>
                  {/* Marked rows the query now hides, so a mark never vanishes from
                      view. AFTER the results on purpose: cmdk highlights the first
                      item in DOM order on every search, and a marked row up top
                      would take the cursor — Tab would then unmark it. */}
                  {hiddenPicked.length > 0 && (
                    <CommandGroup heading="Also selected">
                      {hiddenPicked.map(renderEntityOption)}
                    </CommandGroup>
                  )}
                  {/* Dock, desktop: the one key worth teaching in the picker. The
                      launcher says it in its footer; the phone teaches by its
                      visible checkboxes and run bar instead. */}
                  {canMulti && !isLauncher && !ctx.isMobile && (
                    <div
                      data-testid="omnibar-multi-hint"
                      className="flex items-center gap-3 px-3 py-1.5 text-2xs text-muted-foreground/70"
                    >
                      {pickedCount > 0 ? `↵ run on ${pickedCount}` : '⇥ select several'}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {/* The Search page's miss: what was searched, and what search
                      covers, over the add row. Not an option, so no cmdk item. */}
                  {noMatch && (
                    <div data-testid="omnibar-no-match" className="px-3 pt-3 pb-2">
                      <p className="text-sm font-semibold text-muted-foreground">
                        Nothing matches “{trimmed}”.
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground/80">
                        Search covers items, subtasks, notes and projects.
                      </p>
                    </div>
                  )}
                  {isChatMode && (
                    <CommandGroup heading="Chat">
                      <CommandItem value="action-chat" className="group" onSelect={askBeacon}>
                        <AskMark />
                        <span className="truncate">
                          {askLabel}
                          {chatText ? (
                            <>
                              {' '}
                              <span className="font-content">“{chatText}”</span>
                            </>
                          ) : (
                            '…'
                          )}
                        </span>
                        {trailing('ask')}
                      </CommandItem>
                    </CommandGroup>
                  )}

                  {/* `?` with nothing connected: the door into setup, alone in
                      the panel, so Enter can only open it (never file the
                      question as a task). One line: the question is in the
                      input below it. Its own value, never `action-chat`, which
                      means something answers. The dock's muted "↵ open" is the
                      desktop hint (the launcher's pill says it instead, and the
                      phone's dock keeps no key hints). */}
                  {isSetupMode && (
                    <CommandGroup heading="Ask">
                      <CommandItem value="action-setup" className="group" onSelect={openSetupDoor}>
                        <AskMarkUnlitIcon className="size-4" />
                        <span className="truncate">{chatText ? 'Set up AI to ask this' : 'Set up AI'}</span>
                        {trailing(
                          'open',
                          !isLauncher && !ctx.isMobile && (
                            <CommandShortcut className="tracking-normal">↵ open</CommandShortcut>
                          ),
                        )}
                      </CommandItem>
                    </CommandGroup>
                  )}

                  {/* Goals first: they are containers, so a hit here reframes
                      every item row beneath it. Four at most — this is a jump,
                      not a browse. */}
                  {goalHits.length > 0 && (
                    <CommandGroup heading="Goals">
                      {goalHits.map((goal) => (
                        <CommandItem
                          key={goal.id}
                          value={`goal-${goal.id}`}
                          data-testid="omnibar-goal-result"
                          className="group"
                          data-goal-id={goal.id}
                          onSelect={() => {
                            if (openFromSearchPage(`/goal/${goal.id}`, `goal-${goal.id}`)) return;
                            closeAndClear();
                            closeLauncher();
                            router.push(`/goal/${goal.id}`);
                          }}
                        >
                          <Target className="size-4 shrink-0" />
                          <span className="truncate">{goal.name}</span>
                          {trailing(
                            'open',
                            goal.state !== 'active' && (
                              <span className="text-muted-foreground text-(length:--text-xs)">
                                {goal.state === 'achieved' ? 'Achieved' : 'Set aside'}
                              </span>
                            ),
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}

                  {/* Projects, routines and seasons by name, one section: a
                      jump to the container's page, four at most. */}
                  {containerHits.length > 0 && (
                    <CommandGroup heading="Projects & routines">
                      {containerHits.map((hit) => (
                        <CommandItem
                          key={`${hit.kind}-${hit.id}`}
                          value={`container-${hit.kind}-${hit.id}`}
                          data-testid="omnibar-container-result"
                          data-container-kind={hit.kind}
                          className="group"
                          onSelect={() => {
                            if (openFromSearchPage(`/${hit.kind}/${hit.id}`, `container-${hit.kind}-${hit.id}`)) return;
                            closeAndClear();
                            closeLauncher();
                            router.push(`/${hit.kind}/${hit.id}`);
                          }}
                        >
                          <CategoryIcon glyph={hit.glyph} name={hit.name} className="h-4 w-4" />
                          <span className="truncate">{hit.name}</span>
                          {trailing(
                            'open',
                            <span className="text-muted-foreground text-(length:--text-xs)">
                              {CONTAINER_KIND_WORD[hit.kind]}
                            </span>,
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}

                  {/* One section per item type, in registry order. A custom type
                      gets its own heading and its own glyph instead of being
                      filed under Tasks because it rides the task pipeline. */}
                  {results.map((group) => (
                    <CommandGroup key={group.type} heading={group.heading}>
                      {group.items.map((item) => {
                        const Icon = itemIcon(item);
                        const container = itemContainer(item);
                        // Task-shaped only. A habit's completion is per-DATE
                        // (completedDates), not the scalar status, and these rows
                        // carry no date — so habits render undone, as before.
                        const done =
                          item.type !== 'habit' &&
                          item.status === getItemTypeConfig(group.type).doneStatus;
                        // Search deliberately keeps finding paused items — looking
                        // something up by name is explicit intent, and this is one
                        // of the few places a set-aside item can still be reached.
                        // It just says so, quietly.
                        const paused = !!suppressionReason(item, searchTodayStr, {
                          userTimezone: searchTz,
                          routines,
                          seasons,
                          away,
                        });
                        return (
                          <CommandItem
                            key={item.id}
                            value={`${group.type}-${item.id}`}
                            data-testid="omnibar-result"
                            className="group"
                            data-item-id={item.id}
                            data-item-type={group.type}
                            data-paused={paused || undefined}
                            onSelect={() => {
                              if (isPage) keepRowScroll(`${group.type}-${item.id}`);
                              const asPage = openEditFor(item, item.type === 'habit' ? 'habit' : 'task');
                              // The phone's Search page stays open beneath the
                              // item's page, so Back finds it as it was, scrolled
                              // where it was.
                              if (isPage && asPage) return;
                              dropListScroll();
                              closeAndClear();
                              // A no-op once the item has replaced the launcher
                              // slot; over the look-only preview the open is
                              // deferred instead, and its promotion at landing
                              // needs the slot free (as quickAdd's empty add).
                              closeLauncher();
                            }}
                          >
                            <Icon
                              className={cn(
                                'h-4 w-4',
                                group.type === 'habit'
                                  ? 'text-warning'
                                  : done
                                    ? 'text-success'
                                    : 'text-muted-foreground/50'
                              )}
                            />
                            {container && (
                              <CategoryIcon glyph={container.glyph} name={container.name} />
                            )}
                            <span
                              className={cn(
                                'truncate font-content text-content',
                                done && 'text-muted-foreground line-through'
                              )}
                            >
                              {item.title}
                            </span>
                            {/* Found through a subtask: name it, or the row
                                reads as a miss. */}
                            {viaSubtask?.[item.id] && (
                              <span
                                data-testid="omnibar-result-subtask"
                                className="min-w-0 shrink truncate text-xs text-muted-foreground"
                              >
                                › {viaSubtask[item.id]}
                              </span>
                            )}
                            {viaNotes?.[item.id] && (
                              <span
                                data-testid="omnibar-result-notes"
                                className="min-w-0 shrink truncate text-xs text-muted-foreground"
                              >
                                {viaNotes[item.id]}
                              </span>
                            )}
                            {/* Short on purpose: the panel is ~320px and the
                                title truncates against it. */}
                            {trailing('open', paused && <CommandShortcut>Paused</CommandShortcut>)}
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  ))}

                  {/* Saved conversations, matched by the server on the title
                      or what was said. Only with AI that can chat, since that
                      is the only way to open one. */}
                  {chatHits.length > 0 && (
                    <CommandGroup heading="Chats">
                      {chatHits.map((hit) => (
                        <CommandItem
                          key={hit.id}
                          value={`chat-${hit.id}`}
                          data-testid="omnibar-chat-result"
                          className="group"
                          onSelect={() => {
                            closeAndClear();
                            closeLauncher();
                            openConversation(hit.id, ctx.isMobile);
                          }}
                        >
                          <MessageSquare className="size-4 shrink-0 text-muted-foreground/50" />
                          <span className="truncate">{hit.itemTitle ?? hit.title}</span>
                          {hit.snippet && (
                            <span className="min-w-0 shrink truncate text-xs text-muted-foreground">
                              {hit.snippet}
                            </span>
                          )}
                          {trailing('open')}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}

                  {/* The bin, last and quiet: muted rows that open the thing in
                      Organize's Trash, where its preview and Restore live. Never
                      restored from here, so a look costs nothing. */}
                  {binHits.length > 0 && (
                    <CommandGroup heading="In the trash">
                      {binHits.map((entry) => (
                        <CommandItem
                          key={`${entry.kind}-${entry.id}`}
                          value={`bin-${entry.kind}-${entry.id}`}
                          data-testid="omnibar-bin-result"
                          data-trash-kind={entry.kind}
                          className="group text-muted-foreground"
                          onSelect={() => {
                            closeAndClear();
                            closeLauncher();
                            openConsoleAt({ section: 'trash', focusId: `${entry.kind}:${entry.id}` });
                          }}
                        >
                          <Trash2 className="size-4 shrink-0 text-muted-foreground/50" />
                          <span className="truncate">{entry.name}</span>
                          {trailing(
                            'open',
                            <span className="text-muted-foreground text-(length:--text-xs)">
                              {BIN_KIND_WORD[entry.kind]}
                            </span>,
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}

                  {/* Recents on top when they're the point: /command mode, and
                      the launcher's resting root (command-first — Enter runs the
                      first recent rather than adding a task). */}
                  {(isCommandMode || isLauncher) && recentGroup}

                  {/* Grouped palette — /command mode on desktop */}
                  {grouped?.map((group) => (
                    <CommandGroup key={group.id} heading={group.heading}>
                      {group.rows.map(renderCommandRow)}
                    </CommandGroup>
                  ))}

                  {/* Flat list: mobile, or the free-text slice beside search.
                      Rendered before the recents so Enter at rest still lands on
                      Add task rather than on whatever you last ran. */}
                  {!grouped && !isQuestionMode && (
                    <CommandGroup heading={isCommandMode ? 'Commands' : 'Actions'}>
                      {/* The launcher's setup door (see setupDoor), first in
                          Actions and above Add task, as F15 draws it: while
                          nothing answers it is the AI row Ctrl+K has, so Enter
                          at rest opens setup. The command's own label, icon and
                          verb, run as any command row runs. */}
                      {setupDoor && (
                        <CommandItem
                          value="action-setup"
                          className="group"
                          data-command-id={setupDoor.id}
                          onSelect={() => runCommand(setupDoor)}
                        >
                          <setupDoor.icon className="h-4 w-4" />
                          <span className="truncate">{resolveLabel(setupDoor, ctx)}</span>
                          {trailing(setupDoor.verb ?? 'run')}
                        </CommandItem>
                      )}
                      {!isCommandMode && (
                        <CommandItem
                          value="action-add"
                          data-testid="omnibar-add-row"
                          className="group"
                          onSelect={isPage ? addToToday : addHere}
                        >
                          <Plus className="h-4 w-4 text-success-text" />
                          {isPage && addTitle ? (
                            // The page names the day: the words go on today.
                            <span className="truncate">
                              Add <span className="font-semibold text-foreground">{addTitle}</span> to today
                            </span>
                          ) : addTo && !isLauncher ? (
                            <span className="truncate">
                              Add to {addTo === 'today' ? addDayWord : 'Braindump'}
                              {addTitle ? (
                                <>
                                  {' '}
                                  <span className="font-content">“{addTitle}”</span>
                                </>
                              ) : null}
                            </span>
                          ) : (
                          <span className="truncate">
                            Add task
                            {addTitle ? (
                              <>
                                {' '}
                                <span className="font-content">“{addTitle}”</span>
                              </>
                            ) : (
                              '…'
                            )}
                          </span>
                          )}
                          {trailing('add')}
                        </CommandItem>
                      )}
                      {/* The phone field's other place (`addTo`): the tab the
                          field was not opened on, right under the first. */}
                      {!isCommandMode && addTo && !isLauncher && addTitle && (
                        <CommandItem
                          value="action-add-other"
                          data-testid="omnibar-add-other-row"
                          className="group"
                          onSelect={addTo === 'today' ? quickAdd : addTodayFromDock}
                        >
                          <Plus className="h-4 w-4 text-muted-foreground" />
                          <span className="truncate">Add to {addTo === 'today' ? 'Braindump' : addDayWord}</span>
                        </CommandItem>
                      )}
                      {commandRows.map(renderCommandRow)}
                      {!isCommandMode && !isAddMode && canChat && (
                        <CommandItem value="action-chat" className="group" onSelect={askBeacon}>
                          <AskMark />
                          <span className="truncate">
                            {askLabel}
                            {chatText ? (
                              <>
                                {' '}
                                <span className="font-content">“{chatText}”</span>
                              </>
                            ) : (
                              '…'
                            )}
                          </span>
                          {trailing('ask')}
                        </CommandItem>
                      )}
                      {isCommandMode && commandRows.length === 0 && (
                        <div className="px-3 py-2 text-sm text-muted-foreground">
                          No matching command
                        </div>
                      )}
                    </CommandGroup>
                  )}

                  {/* Dock rests capture-first: recents sit BELOW the Add/Ask rows
                      so Enter still adds a task. The launcher puts them on top
                      (above), so this branch is dock-only. */}
                  {!isCommandMode && !isLauncher && recentGroup}

                  {/* Dock-only: the launcher shows the same affordances in its
                      persistent footer bar below the panel (see the card footer). */}
                  {!isQuestionMode && !isCommandMode && !trimmed && !isLauncher && (
                    <div className="flex items-center gap-3 px-3 py-1.5 text-2xs text-muted-foreground/70">
                      <span className="flex items-center gap-1">
                        <Plus className="h-3 w-3" /> add
                      </span>
                      {/* The field's own / key says it already. */}
                      {!showSlashKey && (
                        <span className="flex items-center gap-1">
                          <SlashSquare className="h-3 w-3" /> commands
                        </span>
                      )}
                      {canChat && (
                        <span className="flex items-center gap-1">
                          <AskMark tone="ink" className="size-3" /> ? chat
                        </span>
                      )}
                    </div>
                  )}
                </>
              )}
            </CommandList>
            {/* Run bar: OUTSIDE the list, because a button inside role="listbox"
                is invalid markup and cmdk's highlight could land on it. In the
                launcher it shares the footer's order-3 and sits above it by DOM
                order; in the dock it is the floating panel's bottom edge. */}
            {canMulti && pickedCount > 0 && activeCommand && (
              <div
                data-testid="omnibar-run-bar"
                className={cn(
                  'flex items-center justify-between gap-2 border-t border-border bg-popover px-3 py-2',
                  isLauncher && 'order-3',
                )}
              >
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  {resolveLabel(activeCommand, ctx)} · {pickedCount} {pickedCount === 1 ? 'item' : 'items'}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="omnibar-clear-selection"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setMarks([], 'Selection cleared')}
                    className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    data-testid="omnibar-run-selection"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => runPicked(livePicked)}
                    className={buttonVariants({ size: 'sm' })}
                  >
                    Run
                    {!ctx.isMobile && <ButtonKey />}
                  </button>
                </div>
              </div>
            )}
          </PanelShell>
        )}

        <div
          className={cn(
            'relative isolate',
            // What SlashKey's word measures.
            !isLauncher && !capsule && '@container',
            isPage
              ? cn('order-2 shrink-0 px-[var(--m-inset,14px)] pt-2', pageTabsBelow ? 'pb-0' : 'pb-[max(12px,env(safe-area-inset-bottom))]')
              : isLauncher && 'order-1'
          )}
        >
          {/* The pill halo is a DOCK affordance: it's a glow around a floating
              pill. In the launcher there is no pill — the card is the surface —
              so it's suppressed, and the card's own elevation does the lifting. */}
          {RELAY.omnibar && !inPillRelay && !isLauncher && (
            <RelayField
              className="absolute -inset-3 z-0"
              tone="quiet"
              focalY={0.5}
              pitch={30}
              period={3.2}
              idleIntensity={0}
              activeIntensity={0.7}
              active={focused}
              mask="radial-gradient(closest-side, black, transparent)"
            />
          )}
          {/* DOCK — a raised pill that presses down into the dock on focus (a
              tactile "key pressed" feel): the drop shadow cross-fades to an inner
              one, the surface darkens a hair toward the well, and it nudges 1px
              lower. This is a dock idiom — the pill sits on a real surface (the
              grey well) to press into.

              LAUNCHER — the input is the flat top row of the card, floating on a
              scrim with nothing beneath it to press into. So it drops the keycap
              entirely: no shadow, no press, no rounded pill; the card is the
              surface, and focus is signalled by the caret and the selected row.

              The states live on this WRAPPER (not the input) because the input
              shares the pill with the argument chip, and they read off the same
              `focused` state the relay uses — NOT :focus-within, which sticks
              when a child unmounts. Two dock details that look minor and are not:
                • Tailwind v4 presses via the standalone `translate` property,
                  NOT `transform` — listing `transform` animates nothing.
                • The shadow uses the --shadow-key-* PAIR rather than
                  elev-sm → inset-sm. A box-shadow list whose layers disagree on
                  `inset` is uninterpolable and hard-swaps mid-transition; the
                  pair is padded so it actually cross-fades. See globals.css. */}
          <div
            // The row LOOKS like the text field, so all of it has to behave like
            // one. The input is a flex item ~20px tall inside a 48–54px row,
            // leaving dead bands above and below it plus the side padding; a
            // click there would otherwise focus nothing. The target check keeps
            // the chip button's own clicks intact — it only redirects hits that
            // landed on this wrapper itself.
            onMouseDown={(e) => {
              if (e.target !== e.currentTarget) return;
              e.preventDefault();
              inputRef.current?.focus();
            }}
            data-omnibar-pill=""
            // The phone's field grows as it takes the caret (app/globals.css).
            data-m-grow={capsule && !isPage && !isLauncher ? 'fixed' : undefined}
            className={cn(
              'relative z-10 flex w-full items-center',
              isPage
                ? cn(
                    // Bar D's field, as on the other tabs, carrying the relay
                    // field (below) under thin frost.
                    'isolate h-[var(--m-field-h,50px)] gap-2 overflow-hidden rounded-[var(--m-field-radius,16px)] bg-[var(--paper-3)] px-[var(--m-field-pad,7px)]',
                    'shadow-[0_1px_2px_rgb(0_0_0/6%),0_4px_14px_rgb(0_0_0/7%)] dark:shadow-[0_1px_2px_rgb(0_0_0/40%),0_6px_18px_rgb(0_0_0/35%)]',
                  )
                : isLauncher
                ? cn('h-[54px] gap-3 bg-transparent', activeCommand ? 'pl-3 pr-4' : 'px-4')
                : capsule
                  ? cn(
                      // The phone's tokens (app/globals.css, .mobile-ground).
                      'h-[var(--m-field-h,50px)] gap-2 rounded-[var(--m-field-radius,16px)] bg-[var(--paper-3)] px-[var(--m-field-pad,7px)]',
                      'shadow-[0_1px_2px_rgb(0_0_0/6%),0_4px_14px_rgb(0_0_0/7%)] dark:shadow-[0_1px_2px_rgb(0_0_0/40%),0_6px_18px_rgb(0_0_0/35%)]',
                      'transition-[translate] duration-150 ease-[var(--ease-out-soft)]',
                      focused && 'translate-y-px',
                      relayOnCapture && 'isolate overflow-hidden',
                    )
                  : cn(
                    'h-[48px] gap-2 rounded-[10px] bg-surface-2',
                    activeCommand ? 'pl-2.5 pr-[22px]' : 'px-[22px]',
                    'translate-y-0 shadow-[var(--shadow-key-rest)]',
                    'transition-[box-shadow,translate,background-color] duration-150 ease-[var(--ease-out-soft)]',
                    // Hover, only while NOT focused (focus keeps its clean pressed
                    // look): a 1px inner hairline traces the pill on top of its
                    // raised rest shadow — parity with the braindump quick-add tray.
                    '[&:hover:not(:focus-within)]:shadow-[var(--shadow-key-rest),inset_0_0_0_1px_var(--border)]',
                    focused &&
                      'translate-y-px bg-[var(--surface-2-pressed)] shadow-[var(--shadow-key-pressed)]',
                    // Only where the field is actually mounted, so the desktop pill
                    // keeps the exact box it has always had. `isolate` is what lets a
                    // -z-10 child sit ABOVE this pill's own fill (it would otherwise
                    // fall through to the dock's stacking context and paint under it),
                    // and the clip is what keeps the ripple inside the radius.
                    relayOnCapture && 'isolate overflow-hidden',
                  ),
            )}
          >
            {/* Launcher only: a dark leading tile with a white glyph — the
                mockup's icon chip, in the input row. Decorative (aria-hidden);
                pointer-events-none lets a click fall through to the wrapper's
                focus handler. Hidden while an argument chip owns the lead slot. */}
            {!isLauncher && !activeCommand && capsule?.leading}
            {/* The Search page's field glows: the relay field under thin
                frost, resting low and brighter while there is text. It breathes
                slowly and never flares; with animations off it holds still. */}
            {isPage && RELAY.dock && (
              <span aria-hidden data-testid="omnibar-search-glow" className="pointer-events-none absolute inset-0 -z-10">
                <RelayField
                  className="absolute inset-0"
                  lightPalette="night"
                  focalY={0.5}
                  pitch={16}
                  period={7}
                  idleIntensity={0.35}
                  idleIntensityLight={0.45}
                  activeIntensity={0.85}
                  activeIntensityLight={0.95}
                  active={trimmed !== ''}
                  maxFps={20}
                  still={!animationsEnabled}
                />
                <span className="m-search-frost absolute inset-0" />
              </span>
            )}
            {isPage && !activeCommand && (
              <span
                aria-hidden
                data-testid="omnibar-launcher-tile"
                className="pointer-events-none flex size-[var(--m-field-key,36px)] flex-none items-center justify-center rounded-[var(--m-field-key-radius,9px)] bg-surface-3 text-foreground"
              >
                <Search className="size-[18px]" />
              </span>
            )}
            {isLauncher && !isPage && !activeCommand && (
              <span
                aria-hidden
                data-testid="omnibar-launcher-tile"
                className="pointer-events-none flex size-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[var(--omni-tile)] text-[var(--omni-tile-ink)]"
              >
                <Search className="size-4" />
              </span>
            )}
            {/* The relay, struck by an item filing itself — the app's core verb,
                and the only thing this bar lights for. Rests at zero: between
                strikes the canvas paints nothing, because a bar that shimmers
                while you are reading it is the ambient motion the redesign set
                out to remove.

                `period` is short by the standards of the other five instances.
                A tile fires at 2.4 × period × its normalized distance, so the
                ambient 3.2s would take eight seconds to cross the bar and the
                wave would still be leaving the middle when the window shut. At
                0.5s the ring reaches the ends in ~1.2s, which is the gesture. */}
            {relayOnCapture && (
              <RelayField
                className="absolute inset-0 -z-10"
                focalY={0.5}
                pitch={20}
                period={0.5}
                idleIntensity={0}
                activeIntensity={0.55}
                activeIntensityLight={0.4}
                active={filing}
                burst={filed}
                burstDecay={1.1}
                mask="radial-gradient(70% 190% at 50% 50%, black 35%, transparent 100%)"
              />
            )}
            {activeCommand && (
              <button
                type="button"
                onClick={clearArgument}
                aria-label={
                  pickedCount > 0
                    ? `Cancel ${activeCommand.label}, ${pickedCount} selected`
                    : `Cancel ${activeCommand.label}`
                }
                // A real hit target, not just Escape: phones have no Escape key
                // and backspace-on-empty is not reliable under an IME.
                className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary/15 pl-2 pr-1.5 text-xs font-medium text-foreground"
              >
                <activeCommand.icon className="h-3.5 w-3.5" />
                {/* On a 320pt phone the column is 184px (see the placeholder's
                    width budget), so with marks up the label yields to the count
                    — the run bar already spells the command out in full. */}
                {!(ctx.isMobile && pickedCount > 0) && (
                  <span className="max-w-[140px] truncate">{resolveLabel(activeCommand, ctx)}</span>
                )}
                {pickedCount > 0 && (
                  <span className="shrink-0 tabular-nums" data-testid="omnibar-chip-count">
                    · {pickedCount}
                  </span>
                )}
                <X className="h-3 w-3 text-muted-foreground" />
              </button>
            )}
            <CommandPrimitive.Input
              ref={inputRef}
              value={query}
              onValueChange={(value) => {
                setQuery(value);
                setOpen(true);
              }}
              onFocus={() => {
                setOpen(true);
                setFocused(true);
                onPulseRef.current?.();
              }}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                // Multiselect keys. All local to this input — none is a global
                // binding, so the frozen shortcut ids are untouched. preventDefault
                // is what keeps cmdk's own root handler out of it (its Enter has
                // no modifier check, so Shift/⌘+Enter would otherwise run one).
                if (canMulti && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  const mod = e.metaKey || e.ctrlKey;
                  if (e.key === 'Tab' && open && !mod && !e.altKey && !e.shiftKey) {
                    e.preventDefault();
                    // Radix FocusScope (the launcher's Dialog) ignores
                    // defaultPrevented and would move focus to the chip or the
                    // run bar, so stop it reaching the dialog at all.
                    e.stopPropagation();
                    const id = highlightedArg();
                    if (id) toggle(id);
                    return;
                  }
                  if (e.key === 'Enter' && e.shiftKey && !mod && open) {
                    e.preventDefault();
                    const id = highlightedArg();
                    if (id) toggle(id);
                    return;
                  }
                  // With marks up, Enter runs exactly what the count says — the
                  // highlighted row is NOT added. ⌘Enter is the one that adds it.
                  if (e.key === 'Enter' && !e.shiftKey && !e.altKey && pickedCount > 0) {
                    e.preventDefault();
                    const ids = mod ? [...livePicked, highlightedArg()] : livePicked;
                    runPicked(ids.filter((x): x is string => !!x));
                    return;
                  }
                  if (e.key === 'Backspace' && query === '') {
                    // A repeat never edits the marks or pops the chip: not after
                    // an unmark, and not when a held key has just emptied the
                    // query (that first repeat set no hold, the key was deleting).
                    if (e.repeat && (backspaceHoldRef.current || pickedCount > 0)) {
                      e.preventDefault();
                      return;
                    }
                    if (!e.repeat && pickedCount > 0) {
                      e.preventDefault();
                      backspaceHoldRef.current = true;
                      setMarks(livePicked.slice(0, -1), `${pickedCount - 1} selected`);
                      return;
                    }
                  }
                  // First Escape drops the marks and keeps the chip; the next
                  // one behaves as it always has.
                  if (e.key === 'Escape' && pickedCount > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    setMarks([], 'Selection cleared');
                    return;
                  }
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  // Consumed here, not left to bubble: an enclosing surface
                  // (a dialog, a future host) may have its own Escape handler,
                  // and dismissing search must not also dismiss that.
                  e.stopPropagation();
                  if (activeCommand) {
                    clearArgument();
                    return;
                  }
                  if (isLauncher) {
                    // Raycast-style staging: first Escape clears a typed query,
                    // the next closes the modal. This only works because the
                    // launcher host (omni-launcher.tsx) preventDefaults Radix's
                    // capture-phase Escape — otherwise DismissableLayer would
                    // dismiss on the first press before this bubble-phase handler
                    // ran. We do the closing ourselves via closeLauncher().
                    if (query) {
                      setQuery('');
                      return;
                    }
                    closeLauncher();
                    return;
                  }
                  closeAndClear();
                  inputRef.current?.blur();
                  return;
                }
                // Backspace on an empty value pops the chip, the way a token in
                // a mail "To:" field does.
                if (e.key === 'Backspace' && activeCommand && query === '') {
                  e.preventDefault();
                  clearArgument();
                  return;
                }
                // Not while a chip is pending — ⌘Enter there would abandon the
                // command and send the half-typed argument as a chat message.
                //
                // ALWAYS consumed, and acts only when something can answer. It
                // must not fall through without chat: cmdk's root keydown takes
                // Enter with no modifier check unless defaultPrevented, and in
                // the dock Enter adds a task, so "plan my day" would be filed as
                // one. With nothing connected it opens setup only from `?`,
                // the door the panel is showing; any other text stays put.
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !activeCommand) {
                  e.preventDefault();
                  if (canChat) askBeacon();
                  else if (isSetupMode) openSetupDoor();
                  return;
                }
                // Submit a text argument explicitly rather than relying on cmdk
                // having re-selected the row the moment validation flipped it
                // from disabled to enabled.
                if (e.key === 'Enter' && activeCommand && argument?.kind === 'text') {
                  e.preventDefault();
                  const value = query.trim();
                  if (value && !argument.validate?.(value)) runCommand(activeCommand, value);
                  return;
                }
                if (e.key === 'Enter' && isAddMode) {
                  e.preventDefault();
                  addHere();
                }
              }}
              // Releasing Backspace ends a hold: see backspaceHoldRef.
              onKeyUp={(e) => {
                if (e.key === 'Backspace') backspaceHoldRef.current = false;
              }}
              // A multi-line paste can't be a search and can't be typed into a
              // single-line input without folding — treat it as a list and hand
              // it to the bulk-add dialog. `?` keeps native paste (a pasted
              // paragraph is a legitimate question to ask, or to keep behind
              // setup's door), and so does a pending command chip (its
              // argument is a value, not a list). The typed query survives,
              // as the braindump's draft does: the paste is what's being
              // promoted, not the draft.
              onPaste={(e) => {
                if (isQuestionMode || activeCommand) return;
                const pasted = e.clipboardData.getData('text/plain');
                // A paragraph, with a model to sort it out, goes the same way,
                // leading with the AI's split (lib/braindump-split.ts).
                const paragraph = !isBulkPaste(pasted) && isParagraphPaste(pasted) && splitterFor(getAICapabilities()) !== null;
                if (isBulkPaste(pasted) || paragraph) {
                  e.preventDefault();
                  openBulkAdd({ text: pasted, ...(paragraph ? { split: true } : {}) });
                  setOpen(false);
                  inputRef.current?.blur();
                  // As for a picked result: the dialog replaced the launcher,
                  // or (over the preview) was deferred and needs the slot.
                  closeLauncher();
                }
              }}
              placeholder={
                activeCommand
                  ? (activeCommand.argument?.placeholder ?? '')
                  : isPage
                    ? 'Search'
                    : isLauncher
                    ? `${launcherDescription(canChat, answererName)}…`
                    : placeholderOverride ?? // Dock leans capture: lead with adding, then name search.
                      // Commands are the / key at the field's end (SlashKey; Kirby,
                      // 2026-12-31), not words here.
                      //
                      // CONSTANT, whatever the AI gate says. The launcher's line can
                      // wait for the gate (it is summoned, long after the status has
                      // loaded); the resting dock is on screen from the first paint,
                      // and a bar that rewrote its own words a second after load would
                      // be the flicker the gate is built to avoid. So it names chat
                      // nowhere: the hint row advertises `? chat` on focus, and only
                      // when chat exists.
                      //
                      // Width: the narrowest sidebar (SIDEBAR_MIN_WIDTH, 280px) leaves
                      // 216px for this and the key, at the app's own 12px text-sm. A
                      // longer line clips mid-word, so measure before lengthening.
                      // The phone passes its own.
                      'Type to add or search'
              }
              // The phone keyboard's return key reads "go" while marks are up,
              // since it runs the selection rather than picking a row.
              enterKeyHint={pickedCount > 0 ? 'go' : undefined}
              aria-label="Omnibar"
              // cmdk gives this input role="combobox", and Playwright's
              // getByLabel does not resolve aria-label on it (verified: 0
              // matches while [aria-label="Omnibar"] matches 1). A testid is
              // the one handle that cannot silently stop matching.
              data-testid="omnibar-input"
              data-m-grow-text=""
              // Identifiers typed as an argument (a project name is the key
              // every task references) must not be autocapitalised, and neither
              // should an item title you are searching for.
              //
              // Only autoCapitalize is set here: cmdk's Input spreads its own
              // autoComplete/autoCorrect/spellCheck AFTER the caller's props,
              // so passing those would look like it worked and do nothing.
              // cmdk already pins autoCorrect and spellCheck off for us.
              autoCapitalize={argument && argument.kind !== 'enum' ? 'off' : 'sentences'}
              // self-stretch, not the flex row's default centring: it makes the
              // input as tall as the pill so a click anywhere down its column
              // lands in the text and places the caret, rather than hitting the
              // wrapper. An input centres its own text, so this costs nothing
              // visually. See the wrapper's onMouseDown for the side padding.
              className={cn(
                '-mx-1 min-w-0 flex-1 self-stretch bg-transparent px-1 text-foreground outline-none',
                capsule || isPage
                  ? 'text-[16px] text-ellipsis placeholder:text-muted-foreground'
                  : 'text-sm placeholder:text-muted-foreground/70'
              )}
            />
            {showSlashKey && (
              <SlashKey phone={!!capsule} onPress={toggleCommands} />
            )}
            {!isLauncher && capsule?.mid && (
              // Shown only while the field has the caret (app/globals.css,
              // [data-m-grow-mid]). A press here keeps the caret.
              <span data-m-grow-mid="" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
                {capsule.mid}
                <CommandsChip
                  state={isCommandMode ? 'on' : activeCommand || query !== '' ? 'away' : 'idle'}
                  onPress={toggleCommands}
                />
              </span>
            )}
            {!isLauncher && capsule?.enterKey && (
              <button
                type="button"
                data-testid="omnibar-enter-key"
                data-m-grow-end=""
                data-m-enter=""
                // Nothing typed: the key stands quiet in the open field so the
                // line of keys keeps its shape, and is gone at rest
                // (app/globals.css, Kirby 2026-12-25).
                data-idle={query.trim() === '' ? '' : undefined}
                disabled={query.trim() === ''}
                aria-label="Enter"
                // Keep the caret (and the phone's keyboard) where it is: the
                // key is pressed beside the field, not instead of it.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  // Enter itself, on the field, so the key can never mean
                  // anything Enter does not: cmdk's root and this input's own
                  // handler both hear it exactly as a typed one.
                  inputRef.current?.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
                  );
                }}
                // Desktop's raised keycap (.key-main) as the fallback; the
                // phone field redraws it as a frosted key with a lime ring
                // once there is text ([data-m-enter] in globals.css).
                className="key key-main mb-0.5 flex h-[calc(var(--m-field-key,36px)-2px)] w-10 flex-none items-center justify-center rounded-[var(--m-field-key-radius,9px)] bg-surface-2 text-[15px] font-semibold text-foreground"
              >
                <span aria-hidden>↵</span>
              </button>
            )}
            {!isLauncher && capsule?.trailing}
          </div>
        </div>
        {/* Launcher footer: a persistent hint bar pinned to the card bottom
            (order-3, so it sits BELOW the order-2 panel and outside its scroll).
            The left mirrors the dock's in-panel prefix hint; the right spells out
            the Enter / ask / Escape keys (the chat parts only while something
            can answer). Dock renders no footer — its hint lives inside the
            panel. */}
        {isLauncher && !isPage && (
          <div
            data-testid="omnibar-launcher-footer"
            className="order-3 flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-2xs text-muted-foreground/70"
          >
            {activeCommand ? (
              // Chip state: the prefixes are suspended and ⌘↵ no longer asks
              // anyone, so the resting copy would be wrong on both sides.
              <div
                data-testid="omnibar-picker-hint"
                className="flex min-w-0 items-center gap-2 truncate font-mono tracking-normal"
              >
                {(canMulti && pickedCount > 0
                  ? [
                      `↵ run on ${pickedCount}`,
                      `${isMac ? '⌘' : 'Ctrl'}↵ include highlighted`,
                      '⇥ toggle',
                      '⌫ unselect',
                      'esc clear',
                    ]
                  : canMulti
                    ? ['↵ pick', '⇥ select several', 'esc back']
                    : ['↵ pick', 'esc back']
                ).map((hint, i) => (
                  <span key={hint} className="flex items-center gap-2 whitespace-nowrap">
                    {i > 0 && <span aria-hidden>·</span>}
                    {hint}
                  </span>
                ))}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1">
                    <Plus className="h-3 w-3" /> add
                  </span>
                  <span className="flex items-center gap-1">
                    <SlashSquare className="h-3 w-3" /> commands
                  </span>
                  {canChat ? (
                    <span className="flex items-center gap-1">
                      <AskMark tone="ink" className="size-3" /> chat
                    </span>
                  ) : askInvite ? (
                    // `?` is setup's door then (F15), so the hint stays, in
                    // the unlit mark: neutral tiles, nothing lime on a hint
                    // for something that cannot answer yet. Ctrl↵ stays
                    // hidden on the right; it names who answers.
                    <span className="flex items-center gap-1">
                      <AskMarkUnlitIcon className="size-3" /> chat
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 font-mono tracking-normal">
                  <span>↵ open</span>
                  {canChat && (
                    <>
                      <span aria-hidden>·</span>
                      <span>{`${isMac ? '⌘' : 'Ctrl'}↵ ${answererName ?? 'AI'}`}</span>
                    </>
                  )}
                  <span aria-hidden>·</span>
                  <span>esc</span>
                </div>
              </>
            )}
          </div>
        )}
      </Command>
      {/* Outside the listbox, so it is never read as one of the options. */}
      <div className="sr-only" aria-live="polite" data-testid="omnibar-live">
        {announce || (pickedCount > 0 ? `${pickedCount} selected` : '')}
      </div>
    </div>
  );
}
