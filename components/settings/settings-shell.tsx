'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SettingRow } from './setting-row';
import { SettingChip } from './setting-chip';
import { LookPicker } from './look-picker';
import {
  SETTINGS,
  ALL_PANES,
  PANES,
  paneById,
  paneHref,
  railPaneFor,
  settingById,
  extensionSlugFromPane,
  displayValue,
  AI_PANE_RECORD_IDS,
  CONNECT_PANEL_RECORD_IDS,
  LOOK_PICKER_RECORD_IDS,
  type SettingsPane,
  type PaneId,
  type SettingCtx,
  type SettingRecord,
  type DestinationRecord,
} from '@/lib/settings/manifest';
import { searchSettings, paneRows, paneMatchCount, highlightRuns } from '@/lib/settings/search';
import {
  groupPaneRows,
  isShown,
  anyAncestorPending,
  ancestorsOf,
  type PaneGroup,
} from '@/lib/settings/groups';
import { ExtensionRailList } from './extension-rail-list';
import { SettingsLink, showSettings } from './settings-link';
import { ExtensionHero, ExtensionHeroFooter } from './extension-hero';
import { EXT_SOUNDS } from '@/lib/extension-registry';
import { ExtensionBrowse } from '@/components/extensions/extension-browse';
import { DevicesList } from './devices-list';
import { ShortcutsPanel } from './shortcuts-panel';
import { AIPane, AIPaneMark, UseAIRow } from './ai-pane';
import { ConnectionsPane } from './connections-pane';
import { MakePane } from './make-pane';
import { SoundsConsole } from './sounds-console';
import { SettingsCard, SettingsSection } from './settings-card';
import { SETTINGS_PAGE_WIDTH } from './page-width';
import { useAICapabilities, useAIConnectionStore } from '@/lib/ai-connection-store';
import { revealChat } from '@/lib/open-chat';

/**
 * The settings surface: a rail that is a map, and a content column that is
 * either one pane or one filtered list.
 *
 * The pane scrolls the DOCUMENT, not an inner box — no overflow-y-auto and no
 * <ScrollArea> (which silently drops height caps anyway). That is what retires
 * the skipped desktop-scroll test for issue #92 rather than re-fixing it.
 *
 * The rail is one level everywhere but Extensions. While you are in
 * Extensions (and not searching) its row opens a sub-list on a desktop —
 * Browse, then your extensions with a switch each (extension-rail-list.tsx) —
 * so the pane can be the store and nothing else. The other rows stay put, and
 * the sub-list closes again when you leave. On a phone the rail is a chip strip
 * with no room to nest, so the same list sits at the top of the pane instead.
 * Which of the two shows is decided in CSS at the md breakpoint, not by
 * `isMobile`, which reads false for a phone's first frame.
 * Search is NOT scoped to a pane, here or anywhere: a query still crosses every
 * pane, sub-panes included, which is why the results list groups by ALL_PANES
 * rather than by the rail.
 */

const ADV_KEY = 'dsul-settings-advanced';

/** How long a deep link waits out a loading ancestor before settling on the
 *  nearest drawn row — a load that never finishes must not strand it. */
const PENDING_WAIT_MS = 3000;

/**
 * A pane's glyph in the rail, its eyebrow and its search group header. The AI
 * pane's is the live mark (AIPaneMark), lit only while something answers chat
 * here; every other pane's is the static icon its manifest entry names.
 */
/**
 * Panes whose rows read better as a few named cards than one long one. A row
 * not named here lands in a last, untitled card, so a new record never goes
 * missing; a group (a root and its chips) goes where its root is named.
 */
const ROW_SECTIONS: Partial<Record<string, readonly { title: string; ids: readonly string[] }[]>> = {
  look: [
    { title: 'Planner', ids: ['look.typeface', 'look.buckets', 'look.showCompleted', 'look.atlasFar'] },
    { title: 'App', ids: ['look.appIcon', 'look.animations', 'look.celebrate'] },
  ],
};

const iconFor = (p: SettingsPane): React.ElementType => (p.id === 'beacon' ? AIPaneMark : p.icon);

function CountChip({ n }: { n: number }) {
  return (
    <span className="bg-secondary text-secondary-foreground font-num ml-auto grid h-[18px] min-w-[18px] place-items-center rounded-[5px] px-1.5 text-(length:--text-2xs)">
      {n}
    </span>
  );
}

function DestinationRow({
  record,
  ranges,
  onOpen,
}: {
  record: DestinationRecord;
  ranges: [number, number][];
  onOpen: (record: DestinationRecord) => void;
}) {
  const runs = highlightRuns(record.label, ranges);
  return (
    <button
      type="button"
      onClick={() => onOpen(record)}
      className={cn(
        'hover:bg-accent flex w-full items-center gap-2.5 px-4 py-3',
        'text-left transition-colors',
        'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none'
      )}
    >
      {/* A square marks identity — the house rule that separates a type or
          container from a value, which wears a dot. */}
      <span className="bg-muted-foreground/40 size-[9px] shrink-0 rounded-[3px]" aria-hidden />
      <span className="text-foreground text-sm">
        {runs.map((run, i) =>
          run.hit ? (
            <mark key={i} className="bg-primary/30 rounded-[2px] px-0.5 text-inherit">
              {run.text}
            </mark>
          ) : (
            <span key={i}>{run.text}</span>
          )
        )}
      </span>
      <span className="text-muted-foreground ml-auto flex items-center gap-1 text-xs">
        {record.where}
        <ArrowUpRight className="size-3" aria-hidden />
      </span>
    </button>
  );
}

export function SettingsShell({
  pane,
  ctx,
  focusId,
  isMobile,
  inSheet = false,
  alone = false,
  onOpenDestination,
}: {
  pane: PaneId;
  ctx: SettingCtx;
  focusId?: string;
  isMobile: boolean;
  /** In the phone's sheet, whose bar has the way back and the pane's name. */
  inSheet?: boolean;
  /** Without the search field and the section strip: one page of the phone's list. */
  alone?: boolean;
  onOpenDestination: (record: DestinationRecord) => void;
}) {
  const { canChat } = useAICapabilities();
  const [rawQuery, setRawQuery] = useState('');
  const [query, setQuery] = useState('');
  const [includeAdvanced, setIncludeAdvanced] = useState(false);
  const [advOpen, setAdvOpen] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Present in the DOM from first paint and EMPTY at init — creating the region
  // and its message in the same tick is why live regions silently fail.
  const [status, setStatus] = useState('');
  // Row actions get their OWN region. The search-count effect below re-runs on
  // every `results` identity change, and a reset writes a store → new ctx → new
  // results in the SAME commit, so a message sharing that state was blanked
  // milliseconds later — inside the window where AT drops a polite mutation.
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activePane = paneById(pane)!;
  const extensionSlug = activePane.parent === 'extensions' ? extensionSlugFromPane(pane) : null;
  // The extension's own switch: the first switch on its pane with nothing above it.
  const extensionMasterId = extensionSlug
    ? (SETTINGS.find((r) => r.pane === pane && !r.dependsOn && r.control === 'switch')?.id ?? null)
    : null;
  const parentPane = activePane.parent ? paneById(activePane.parent) : undefined;
  // The rail row this pane belongs to — itself, or its parent inside a sub-pane.
  const railPane = railPaneFor(pane);

  /* ── Advanced disclosure state is per-pane and deliberately NOT a setting ──
     An effect, not a lazy initialiser: this is a client component but it still
     server-renders, and sessionStorage during render would throw there and
     mismatch on hydration here. react-hooks/set-state-in-effect flags the
     synchronous set; syncing FROM an external store is the case the rule's own
     guidance carves out. */
  useEffect(() => {
    let next = false;
    try {
      next = sessionStorage.getItem(`${ADV_KEY}:${pane}`) === '1';
    } catch {
      /* private mode — default closed */
    }
    setAdvOpen((current) => (current === next ? current : next));
  }, [pane]);

  const toggleAdv = useCallback(() => {
    setAdvOpen((open) => {
      try {
        sessionStorage.setItem(`${ADV_KEY}:${pane}`, open ? '0' : '1');
      } catch {
        /* private mode — the disclosure just doesn't persist */
      }
      return !open;
    });
  }, [pane]);

  /* ── Debounced query ──────────────────────────────────────────────────── */
  useEffect(() => {
    const t = setTimeout(() => setQuery(rawQuery), 120);
    return () => clearTimeout(t);
  }, [rawQuery]);

  /* ── / and ⌘F focus the field; Escape is two-stage ────────────────────── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        el &&
        (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

      if ((e.key === 'f' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo(
    () => searchSettings(query, ctx, { includeAdvanced, isMobile }),
    // ctx identity changes whenever the page re-renders off a store change,
    // which is exactly when a value label or a modified-tiebreak could differ.
    [query, ctx, includeAdvanced, isMobile]
  );

  const searching = query.trim().length > 0;

  /* ── The count is what makes two results read as complete, not broken ──── */
  useEffect(() => {
    // Announced from a timeout rather than synchronously: a live region that is
    // rewritten on every keystroke is read as a stream of interruptions.
    const t = setTimeout(
      () => {
        if (!searching) {
          setStatus('');
          return;
        }
        const n = results.total;
        const settings =
          n === 0 ? 'No settings match' : n === 1 ? '1 setting matches' : `${n} settings match`;
        const dest = results.destinations.length
          ? ` · ${results.destinations.length} place${results.destinations.length > 1 ? 's' : ''} elsewhere`
          : '';
        setStatus(settings + dest);
      },
      searching ? 400 : 0
    );
    return () => clearTimeout(t);
  }, [searching, results]);

  /* ── ?focus=<id> — reveal, scroll, ring for 1.6s, focus the ROW ──────────
     Two things make this fiddly enough to be worth spelling out.

     One: the param has to be stripped so a refresh doesn't re-fire the arrival
     — but stripping it re-renders with focusId undefined, which changes this
     effect's deps and runs its cleanup. A cleanup that cancelled the ring's
     rAF and its 1600ms reset would therefore destroy the highlight it had just
     scheduled. So the timers are held in refs and cleared only on unmount, and
     a ref guards against re-arrival for the same id until the param is gone.

     Two: an advanced row isn't in the DOM until its disclosure is open, so a
     deep link to one has to open it first and come back on the next commit.

     Three: a dependent may not be a row of its own. The value half of a merged
     chip answers through `data-setting-alias`, and a dependent hidden because
     an ancestor is off lands on the nearest ancestor that IS drawn — the
     switch that has to go on before the thing you were sent to exists. While
     an ancestor is still loading, "hidden" is not known yet, so the arrival
     waits for `focusPending` to clear rather than ringing the wrong row. */
  const arrivedFor = useRef<string | null>(null);
  const focusRecord = focusId ? settingById(focusId) : undefined;
  // Every AI record waits for the connection check, too. Until it answers the
  // AI pane has no shape yet: the explainer and the sections under it are
  // drawn by the answer, so a target found on the checking card would be
  // pushed off screen (or replaced) a moment later and focus would fall to
  // <body>. Once it answers, focusPending changes and the effect runs again
  // against the ready layout. PENDING_WAIT_MS still bounds the wait.
  const aiPhase = useAIConnectionStore((s) => s.phase);
  const aiHold = (focusRecord?.pane === 'beacon' || focusRecord?.pane === 'connections') && aiPhase === 'unknown';
  const focusPending = (focusRecord ? anyAncestorPending(focusRecord, ctx) : false) || aiHold;
  // A load that never finishes (a failed extensions hydrate leaves its loaded
  // flag false until the next auth event) must not strand the arrival — and the
  // `?focus=` it would have stripped. After PENDING_WAIT_MS the walk runs anyway
  // and settles on the nearest drawn ancestor, which is the pending toggle row.
  const [waitedOutFor, setWaitedOutFor] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId || !focusPending) return;
    const t = setTimeout(() => setWaitedOutFor(focusId), PENDING_WAIT_MS);
    return () => clearTimeout(t);
  }, [focusId, focusPending]);
  const ringRef = useRef<number | null>(null);
  const clearRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (ringRef.current !== null) cancelAnimationFrame(ringRef.current);
      if (clearRef.current !== null) clearTimeout(clearRef.current);
    },
    []
  );

  useEffect(() => {
    // Consumed (the strip below) or never given: the next ?focus= is a new
    // arrival even for the same id, so a second "Set up" from search lands too.
    if (!focusId) {
      arrivedFor.current = null;
      return;
    }
    if (arrivedFor.current === focusId) return;

    // Reveal first; `advOpen` is a dep, so we're called again once it's open.
    // Deliberately not written to sessionStorage — a deep link reveals the
    // section, it doesn't re-declare the user's preference for it.
    if (settingById(focusId)?.advanced && !advOpen) {
      setAdvOpen(true);
      return;
    }

    if (aiHold && waitedOutFor !== focusId) return;

    const find = (id: string) =>
      document.querySelector<HTMLElement>(`[data-setting-row="${id}"]`) ??
      document.querySelector<HTMLElement>(`[data-setting-alias="${id}"]`);
    let node = find(focusId);
    if (!node) {
      if (focusPending && waitedOutFor !== focusId) return;
      const record = settingById(focusId);
      for (const ancestor of record ? ancestorsOf(record) : []) {
        node = find(ancestor.id);
        if (node) break;
      }
    }
    if (!node) return;
    arrivedFor.current = focusId;
    const hostId = node.dataset.settingRow ?? focusId;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    // The ROW (or the chip's frame), not the control — a screen reader should
    // read label, description and current value before Space can flip anything.
    node.focus({ preventScroll: true });

    // Ring on the next frame, so the scroll is under way before it appears.
    ringRef.current = requestAnimationFrame(() => setHighlight(hostId));
    clearRef.current = setTimeout(() => setHighlight(null), 1600);
    window.history.replaceState({}, '', window.location.pathname);
  }, [focusId, pane, advOpen, focusPending, waitedOutFor, aiHold]);

  const write = useCallback(
    (record: SettingRecord, next: string | boolean) => {
      record.write(next, ctx);
    },
    [ctx]
  );

  const announce = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 4000);
  }, []);

  const reset = useCallback(
    (record: SettingRecord) => {
      record.write(record.defaultValue, ctx);
      announce(`${record.label} reset to ${displayValue(record, record.defaultValue)}`);
    },
    [ctx, announce]
  );

  /** A merged chip is two records and one sentence: each half goes back to its
   *  own default, in the order given, and the notice names the chip. */
  const resetMany = useCallback(
    (records: SettingRecord[], label: string, display: string) => {
      for (const record of records) record.write(record.defaultValue, ctx);
      announce(`${label} reset to ${display}`);
    },
    [ctx, announce]
  );

  useEffect(() => () => void (noticeTimer.current && clearTimeout(noticeTimer.current)), []);

  /**
   * A search hit for a record the Connect-a-model panel draws (the key, the
   * model) has nothing to change in place: its row is an 'info' value, and the
   * control is the panel. "Set up" goes there the way a deep link does, the
   * query cleared first so the pane, not the results, is what renders.
   */
  const openPanelFor = (record: SettingRecord) => {
    setRawQuery('');
    setQuery('');
    showSettings(`${paneHref(record.pane)}?focus=${encodeURIComponent(record.id)}`);
  };

  const setUpAction = (record: SettingRecord) =>
    CONNECT_PANEL_RECORD_IDS.has(record.id) ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => openPanelFor(record)}
        aria-label={`Set up ${record.label}`}
        data-testid="settings-set-up"
        className="h-7 shrink-0 px-2 text-xs"
      >
        Set up
      </Button>
    ) : undefined;

  const rowFor = (
    record: SettingRecord,
    extra?: {
      paneName?: string;
      ranges?: [number, number][];
      matchedValue?: string;
      action?: ReactNode;
    }
  ) => {
    // In the pane a dependent whose ancestor is off is not drawn at all (see
    // groupFor) — the chips and rows under a switch exist while it is on. This
    // path still meets one in SEARCH, which lists every record it counts, so
    // there it is drawn and genuinely disabled, never `opacity-50
    // pointer-events-none`, which leaves a control keyboard-operable while
    // looking dead. isShown walks the whole chain, not one link.
    const inactive = record.dependsOn ? !isShown(record, ctx) : false;

    let value: string | boolean = '';
    try {
      value = record.read(ctx);
    } catch {
      value = record.defaultValue;
    }

    return (
      <div key={record.id}>
        <SettingRow
          record={record}
          ctx={ctx}
          value={value}
          inactive={inactive}
          highlighted={highlight === record.id}
          onWrite={(next) => write(record, next)}
          onReset={() => reset(record)}
          // An AI row's modified bar is grey while nothing answers chat, in
          // the pane and in search: no lime on a pane where nothing is lit.
          quietMark={record.pane === 'beacon' && !canChat}
          paneName={extra?.paneName}
          ranges={extra?.ranges}
          matchedValue={extra?.matchedValue}
          action={extra?.action}
          // An extension's own switch, on its own pane: the hero above it
          // already says what it does, so the row doesn't say it twice.
          quietDescription={!extra?.paneName && record.id === extensionMasterId}
        />
      </div>
    );
  };

  /**
   * One pane group as one list item. No indent and no rail on anything: a
   * dependent shares its root's left edge, and is simply absent while an
   * ancestor is off.
   *
   * Chips are a SIBLING block below the root's row, not inside it — inside,
   * they would sit in the row's label column, take its hover wash and wake its
   * reset button on focus, and the root's switch would lose its vertical.
   */
  const groupFor = (group: PaneGroup) => {
    if (group.mode === 'row') return rowFor(group.parent);
    if (group.mode === 'rows') {
      return (
        <Fragment key={group.parent.id}>
          {rowFor(group.parent)}
          {group.descendants.filter((d) => isShown(d, ctx)).map((d) => rowFor(d))}
        </Fragment>
      );
    }
    const shown = group.chips.filter((chip) =>
      isShown(chip.kind === 'merged' ? chip.toggle : chip.record, ctx)
    );
    return (
      <div key={group.parent.id} data-setting-group={group.parent.id}>
        {rowFor(group.parent)}
        {shown.length > 0 && (
          <div data-setting-chips className="flex flex-wrap gap-2 pb-3">
            {shown.map((chip) => (
              <SettingChip
                key={chip.kind === 'merged' ? chip.toggle.id : chip.record.id}
                spec={chip}
                ctx={ctx}
                highlight={highlight}
                onWrite={write}
                onReset={reset}
                onResetMany={resetMany}
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  const paneOwn = paneRows(pane, { isMobile });
  // The AI and Connections panes draw every one of their records themselves
  // (AIPane, ConnectionsPane: the gateway rows sit in the OpenClaw section's
  // own fold), so no flat rows and no Advanced fold there.
  const drawsOwnRecords = pane === 'beacon' || pane === 'connections';
  const advanced = drawsOwnRecords ? [] : paneOwn.advanced;
  // The AI pane's records are drawn by AIPane, which gives each one a row or
  // a `data-setting-alias` anchor in every state, and the Look pane's mode,
  // themes, tint and layout by LookPicker, which carries a `data-setting-row`
  // anchor for each. paneRows stays pure (the search index and the
  // no-empty-rooms test read it); only this flat list leaves them out. Search
  // still draws them (the key and model through rowFor with a "Set up" that
  // opens the panel, setUpAction; Use AI in dsul as UseAIRow; the rest as the
  // ordinary rows they are).
  const rows =
    drawsOwnRecords
      ? paneOwn.rows.filter((r) => !AI_PANE_RECORD_IDS.has(r.id))
      : pane === 'look'
        ? paneOwn.rows.filter((r) => !LOOK_PICKER_RECORD_IDS.has(r.id))
        : paneOwn.rows;
  // Only the store itself runs past 600px; search results and an extension's
  // own rows keep the column every other pane has. (Look stays in it too: its
  // gallery would gain, but its rows sit in and under the picker and would
  // stretch with it.)
  const storeShowing = pane === 'extensions' && !searching;
  return (
    <main
      className={cn(
        'mx-auto flex flex-col gap-8 md:flex-row md:gap-14',
        inSheet
          ? 'px-4 pt-1 pb-[max(2rem,env(safe-area-inset-bottom))]'
          : 'px-6 py-8 pt-[max(2rem,env(titlebar-area-height,0px))]',
        // One width for every pane, so the rail stays put as you move between
        // them. Cards keep their own 680px column (below): a label and its
        // control 1000px apart read as two unrelated things.
        SETTINGS_PAGE_WIDTH
      )}
    >
      {/* The rail column: the way back, search, then the map. Search lives
          here and not over the pane because it is not scoped to the pane — a
          query crosses every pane — so it belongs with the map, not with one
          page of it. On a phone the column stacks: back, search, chip strip.
          Sticky, so the map stays put while a long pane scrolls under it.
          `self-start` is required: a flex child stretches to the row's height
          by default, and a box as tall as its container has nothing to stick
          within. The pane scrolls the DOCUMENT (no inner overflow box, which
          is what closed #92). The Extensions sub-list can make the column
          taller than a short window, so it scrolls itself once it would; the
          4px of padding keeps focus rings out of that clip. In the desktop app
          it sticks below its top band instead (env() is undefined elsewhere). */}
      <aside
        className={cn(
          // Only the live regions are left in it, which take no room.
          alone ? 'contents' : 'flex min-w-0 shrink-0 flex-col gap-3',
          'md:-mx-1 md:-my-1 md:w-[220px] md:self-start md:p-1',
          'md:sticky md:top-[max(1.75rem,calc(env(titlebar-area-height,0px)_-_4px))] md:max-h-[calc(100dvh-3.5rem)] md:overflow-x-hidden md:overflow-y-auto'
        )}
      >
        {!inSheet && (
          <Link
            href="/"
            className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 px-1 text-xs transition-colors"
          >
            <ChevronLeft className="size-3.5" aria-hidden />
            dsul
          </Link>
        )}

        <div className={cn(alone && 'sr-only')}>
          {!alone && (
            <div className="relative">
              <Search
                className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-3.5"
                aria-hidden
              />
              <input
                ref={inputRef}
                type="search"
                value={rawQuery}
                onChange={(e) => setRawQuery(e.target.value)}
                onKeyDown={(e) => {
                  // Two-stage: clear the query first, leave the field second.
                  // Never discard a query invisibly — and never leave Escape
                  // inert, because AppShell (which owned every app-wide Escape
                  // handler) is not mounted on this route, so nothing else would
                  // answer it and `/` would have no counterpart.
                  if (e.key !== 'Escape') return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (rawQuery) {
                    setRawQuery('');
                    setQuery('');
                    return;
                  }
                  inputRef.current?.blur();
                }}
                placeholder="Search settings"
                aria-label="Search settings"
                autoComplete="off"
                spellCheck={false}
                data-testid="settings-search"
                className={cn(
                  'field bg-secondary text-foreground placeholder:text-muted-foreground h-9 w-full',
                  'border pr-14 pl-9 text-sm outline-none'
                )}
              />
              <button
                type="button"
                aria-pressed={includeAdvanced}
                onClick={() => setIncludeAdvanced((v) => !v)}
                title="Include advanced settings in results"
                aria-label="Include advanced settings in results"
                className={cn(
                  'absolute top-1.5 right-1.5 flex h-6 items-center gap-1 rounded-sm px-1.5 text-(length:--text-2xs)',
                  'font-medium tracking-wide uppercase transition-colors',
                  'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                  includeAdvanced
                    ? 'bg-background text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <SlidersHorizontal className="size-3" aria-hidden />
                Adv
              </button>
            </div>
          )}

          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="settings-status"
            className={cn(
              'text-muted-foreground font-num px-1 text-(length:--text-xs)',
              status ? 'mt-1.5 min-h-[13px]' : 'sr-only'
            )}
          >
            {status}
          </p>
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="settings-notice"
            className="sr-only"
          >
            {notice}
          </p>
        </div>

        {/* Rail. On mobile it becomes a chip strip that bleeds to the edge. */}
        {!alone && (
          <nav
            aria-label="Settings sections"
            className={cn(
              'flex shrink-0 gap-1 overflow-x-auto md:mx-0 md:flex-col md:gap-0.5 md:overflow-visible md:px-0',
              inSheet ? '-mx-4 px-4' : '-mx-6 px-6'
            )}
          >
            {PANES.map((p) => {
              // paneMatchCount, not counts[p.id]: a hit inside an extension's own
              // pane belongs to the Extensions rail row, which has no key of its
              // own in `counts` and would otherwise dim at zero while holding the
              // only route to the result.
              const count = searching ? paneMatchCount(results, p.id) : null;
              const active = !searching && p.id === railPane;
              const Icon = iconFor(p);
              // Inside Extensions the lit row is the sub-list's — Browse or the
              // extension you're on — so on a desktop the parent reads as open,
              // not lit. The phone's chip strip has no sub-list and keeps it lit.
              const open = !searching && p.id === 'extensions' && railPane === 'extensions';
              return (
                <Fragment key={p.id}>
                <button
                  type="button"
                  aria-current={(active && (isMobile || !open)) || undefined}
                  onClick={() => {
                    setRawQuery('');
                    setQuery('');
                    showSettings(paneHref(p.id));
                  }}
                  className={cn(
                    'flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors md:w-full',
                    'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                    active
                      ? 'bg-secondary text-foreground font-medium'
                      : 'text-secondary-foreground hover:bg-accent',
                    open && 'md:hover:bg-accent md:bg-transparent',
                    searching && count === 0 && 'text-muted-foreground/50'
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  <span className="whitespace-nowrap">{p.name}</span>
                  {count !== null && <CountChip n={count} />}
                </button>
                {open && (
                  <div className="border-border mt-0.5 mb-1.5 ml-[17px] hidden border-l pl-1.5 md:block">
                    <ExtensionRailList ctx={ctx} pane={pane} variant="rail" />
                  </div>
                )}
                </Fragment>
              );
            })}
          </nav>
        )}
      </aside>

      <div
        className={cn('flex min-w-0 flex-1 flex-col gap-8', !storeShowing && 'md:max-w-[680px]')}
      >
        {/* The page is named for the pane you are on. Inside an extension the
            parent is a real link above the title: the rail's Extensions row
            does navigate back up, but from inside a sub-pane it renders as the
            CURRENT row, and a lit row does not read as a way out. */}
        <header className="flex flex-col gap-1.5 px-1">
          {!searching && parentPane && (
            <SettingsLink
              href={paneHref(parentPane.id)}
              className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-xs transition-colors"
            >
              {parentPane.name}
              <ChevronRight className="size-3" aria-hidden />
            </SettingsLink>
          )}
          {(!inSheet || searching) && (
            <h1 className="text-foreground text-2xl font-semibold tracking-tight">
              {searching ? 'Search results' : activePane.name}
            </h1>
          )}
          {/* An extension pane's blurb IS its catalog description, and the
              toggle directly below carries that same sentence — printing it
              twice reads as a bug. The header keeps the name; the row keeps
              the sentence. */}
          {!searching && !activePane.parent && (
            <p className="text-muted-foreground text-sm">{activePane.blurb}</p>
          )}
        </header>

          {searching ? (
            <>
              {results.didYouMean && results.settings.length > 0 && (
                <p className="text-muted-foreground -mt-4 px-1 text-xs">Did you mean…</p>
              )}

              {/* ALL_PANES, not PANES. Every extension field lives in a
                  sub-pane now, so grouping by the rail would silently drop
                  every one of them from the results while still counting them
                  — the exact shape of "search stopped finding my Twilio
                  token". ALL_PANES is ordered parent-then-children, so the
                  groups still read down the rail. */}
              {ALL_PANES.map((p) => {
                const hits = results.settings.filter((h) => h.record.pane === p.id);
                if (!hits.length) return null;
                // A sub-pane names its parent too: "Beeminder" alone doesn't
                // say where to go, and the group header is the only place the
                // result list explains where a row actually lives.
                const groupName = p.parent
                  ? `${paneById(p.parent)?.name ?? p.parent} · ${p.name}`
                  : p.name;
                return (
                  <SettingsSection
                    key={p.id}
                    id={`results-${p.id}`}
                    title={groupName}
                    icon={iconFor(p)}
                  >
                    {hits.map((hit) =>
                      // Use AI in dsul is drawn by the pane's own row here
                      // too: "No AI, thanks" while nothing is connected
                      // (never a lit switch), and no modified bar or reset.
                      hit.record.id === 'beacon.useAi' ? (
                        <div key={hit.record.id}>
                          <UseAIRow
                            highlightId={null}
                            search={{ paneName: groupName, ranges: hit.ranges, matchedValue: hit.matchedValue }}
                          />
                        </div>
                      ) : (
                        rowFor(hit.record, {
                          paneName: groupName,
                          ranges: hit.ranges,
                          matchedValue: hit.matchedValue,
                          action: setUpAction(hit.record),
                        })
                      )
                    )}
                  </SettingsSection>
                );
              })}

              {results.destinations.length > 0 && (
                <SettingsSection id="results-elsewhere" title="Elsewhere in dsul">
                  {results.destinations.map((hit) => (
                    <DestinationRow
                      key={hit.record.id}
                      record={hit.record}
                      ranges={hit.ranges}
                      onOpen={onOpenDestination}
                    />
                  ))}
                </SettingsSection>
              )}

              {/* A different component from "this pane is empty" — conflating
                  the two is the classic bug. These are the three things a
                  settings query usually really is. */}
              {results.total === 0 && results.destinations.length === 0 && (
                <div className="px-1">
                  <p className="text-foreground text-sm">
                    No settings match “{query.trim()}”.
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {includeAdvanced
                      ? 'Advanced settings are included in this search.'
                      : 'Advanced settings are excluded. Turn on Adv to include them.'}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => setIncludeAdvanced(true)}>
                      Search advanced too
                    </Button>
                    {/* Only when something can answer: a button that opens
                        nothing is worse than no button. */}
                    {canChat && (
                      <Button variant="outline" size="sm" asChild>
                        <Link href="/" onClick={() => revealChat(isMobile)}>
                          Ask AI
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* An extension's pane opens with what the store shows about it —
                  preview, what changes, the maker's note — above its own rows,
                  which are unchanged and still hold the one switch. */}
              {activePane.parent === 'extensions' && <ExtensionHero slug={extensionSlugFromPane(pane)!} />}

              {/* The Look pane opens with its pictures: the looks, a preview per
                  mode with its themes under it, and the layouts. Six records
                  (LOOK_PICKER_RECORD_IDS) are drawn there instead of below. */}
              {pane === 'look' && <LookPicker ctx={ctx} isMobile={isMobile} highlightId={highlight} />}

              {/* Make opens with the list of what you made; its one record
                  (make.allOff) is drawn below by the flat rows. */}
              {pane === 'make' && <MakePane ctx={ctx} isMobile={isMobile} />}

              {/* The one pane whose body is a catalog rather than rows. It has
                  no records of its own by design — every extension switch moved
                  into the extension's own pane, so a row here would be a second
                  copy of a control that already has a permanent home. */}
              {pane === 'extensions' && (
                <div>
                  {/* A phone has no rail to nest the list in, so your
                      extensions and their switches come first here. */}
                  <div className="mb-6 md:hidden">
                    <ExtensionRailList ctx={ctx} pane={pane} variant="pane" />
                  </div>
                  {/* The store is the one pane body wider than a column of
                      cards: it takes the whole column the page gives it. */}
                  <ExtensionBrowse ctx={ctx} />
                </div>
              )}

              {/* The Keyboard pane's rows ARE the shortcut records, grouped —
                  the panel is the shared component the ⌘/ overlay also renders
                  (components/settings/shortcuts-panel.tsx), so the two shells
                  cannot group or order the same set differently. It renders
                  every row this pane holds, which is why the flat list below is
                  the ELSE arm and not a sibling — a test pins that the two sets
                  are the same. Search results still go through rowFor.
                  The AI pane is a body of its own too (components/settings/
                  ai-pane.tsx); it draws every record this pane holds
                  (AI_PANE_RECORD_IDS) through rowFor. */}
              {pane === 'keyboard' ? (
                <ShortcutsPanel
                  variant="pane"
                  ctx={ctx}
                  highlightId={highlight}
                  onReset={reset}
                />
              ) : pane === 'beacon' ? (
                <AIPane ctx={ctx} isMobile={isMobile} highlightId={highlight} rowFor={(r) => rowFor(r)} />
              ) : pane === 'connections' ? (
                <ConnectionsPane
                  highlightId={highlight}
                  rowFor={(r) => rowFor(r)}
                  gatewayOpen={advOpen}
                  onToggleGateway={toggleAdv}
                />
              ) : (
                rows.length > 0 && <PaneRowCards pane={pane} groups={groupPaneRows(rows)} render={groupFor} />
              )}

              {/* Notifications ends with the devices they reach, and which
                  reminders each one takes (lib/devices, migration 065). */}
              {pane === 'notifications' && <DevicesList />}

              {/* Sounds ends with its console: the packs, the volume and the
                  switches, each one playable (components/settings/sounds-console.tsx). */}
              {extensionSlugFromPane(pane) === EXT_SOUNDS && <SoundsConsole ctx={ctx} />}

              {advanced.length > 0 && (
                <div className="flex flex-col">
                  <button
                    type="button"
                    aria-expanded={advOpen}
                    onClick={toggleAdv}
                    className={cn(
                      'text-muted-foreground hover:text-foreground mb-2 flex h-7 w-fit items-center gap-1.5',
                      'rounded-md px-1 text-[13px] font-medium transition-colors',
                      'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none'
                    )}
                  >
                    <ChevronRight
                      className={cn('size-3.5 transition-transform', advOpen && 'rotate-90')}
                      aria-hidden
                    />
                    Advanced
                    <span className="font-num text-(length:--text-xs) opacity-80">{advanced.length}</span>
                  </button>
                  {/* A reveal, not a nav level: everything inside is a normal
                      row at normal depth. */}
                  {advOpen && <SettingsCard>{advanced.map((record) => rowFor(record))}</SettingsCard>}
                </div>
              )}

              {/* The maker's note and the adoption line close an extension's
                  pane, so its switch sits right under what it does. */}
              {activePane.parent === 'extensions' && <ExtensionHeroFooter slug={extensionSlugFromPane(pane)!} />}
            </>
          )}
      </div>
    </main>
  );
}

/** A pane's rows as one card, or as ROW_SECTIONS' named cards in their order. */
function PaneRowCards({
  pane,
  groups,
  render,
}: {
  pane: string;
  groups: PaneGroup[];
  render: (group: PaneGroup) => React.ReactNode;
}) {
  const sections = ROW_SECTIONS[pane];
  if (!sections) return <SettingsCard>{groups.map(render)}</SettingsCard>;
  const named = new Set(sections.flatMap((s) => s.ids));
  const rest = groups.filter((g) => !named.has(g.parent.id));
  return (
    <>
      {sections.map((section) => {
        const inIt = groups.filter((g) => section.ids.includes(g.parent.id));
        if (inIt.length === 0) return null;
        inIt.sort((a, b) => section.ids.indexOf(a.parent.id) - section.ids.indexOf(b.parent.id));
        return (
          <SettingsSection key={section.title} id={`rows-${pane}-${section.title.toLowerCase()}`} title={section.title}>
            {inIt.map(render)}
          </SettingsSection>
        );
      })}
      {rest.length > 0 && <SettingsCard>{rest.map(render)}</SettingsCard>}
    </>
  );
}
