import { BACKGROUND_PREP_KEY, BACKGROUND_WORKER_KEY, backgroundPrepWorker, RESEARCH_KEY, researchOn } from '../background-prep';
import { LEARN_STYLE_KEY, learnStyleOn, WRITING_STYLE_KEY, writingStyleOf } from '../writing-style';
import { AI_KNOWS_KEY, aiKnowsOf, MAX_KNOWS_CHARS } from '../ai-knows';
import { researchSupported } from '../ai-research';
import {
  Sunrise,
  Contrast,
  MoonStar,
  Command,
  Blocks,
  Hammer,
  Bell,
  CircleUserRound,
  Cable,
  type LucideIcon,
} from 'lucide-react';

import { AskMarkIcon } from '@/components/ai/ask-mark';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore, type TypeMode, type BucketStyle } from '@/lib/view-store';
import { useSidebarStore } from '@/lib/sidebar-store';
import { useMorningStore } from '@/lib/morning-store';
import { useReminderStore } from '@/lib/reminder-store';
import { useAISettingsStore } from '@/lib/ai-settings-store';
import { getAICapabilities, useAIConnectionStore } from '@/lib/ai-connection-store';
import { chooseChatTarget } from '@/lib/chat-target';
import { PROVIDER_META, type ChatTarget } from '@/lib/ai-types';
import { modelName } from '@/lib/ai-model-names';
import {
  AI_PANE_IDS,
  USE_AI_CHECK_FAILED,
  USE_AI_COPY,
  USE_AI_NEEDS_UPDATE,
  connectionPill,
} from '@/lib/ai-pane-state';
import { setUseAI } from '@/lib/no-ai';
import { useExtensionsStore } from '@/lib/extensions-store';
import { stampXEffectSince } from '@/lib/x-effect-since';
import { useModsStore } from '@/lib/mods-store';
import {
  EXT_COMPLETION_CONFETTI,
  EXT_SOUNDS,
  EXT_GOALS,
  EXT_HABIT_HEATMAP,
  EXT_X_EFFECT,
  EXT_ORGANIZE,
  EXT_STREAKS,
  EXT_DO_STUFF,
  OFFICIAL_EXTENSIONS,
  extensionManifest,
} from '@/lib/extension-registry';
import { useChannelSecretsStore } from '@/lib/channel-secrets-store';
import { useGatewayStore } from '../gateway-store';
import { EXTENSION_SETTINGS } from '@/lib/extension-settings';
import { STAKE_SETTINGS } from '@/lib/stakes/stake-config';
import { usePaletteStore } from '@/lib/palette-store';
import { THEME_PALETTES, isThemePalette } from '@/lib/theme-palettes';
import { useLookStore } from '@/lib/look-store';
import {
  DARK_LOOKS,
  DEFAULT_DARK_LOOK,
  DEFAULT_LIGHT_LOOK,
  LIGHT_LOOKS,
  isDarkPick,
  isLightPick,
  darkLookDef,
  lightLookDef,
  resolveDarkPick,
  resolveLightPick,
  type DarkPick,
  type LightPick,
} from '@/lib/theme-looks';
import {
  DEFAULT_LAYOUT,
  LAYOUTS,
  LAYOUT_FAMILIES,
  isLayoutTheme,
  type LayoutTheme,
  layoutDef,
  layoutStyles,
} from '@/lib/layout-themes';
import { APP_ICONS, DEFAULT_APP_ICON, isAppIcon } from '@/lib/app-icons';
import { ATLAS_FAR_PAPER, DEFAULT_ATLAS_FAR_PAPER, isAtlasFarPaper } from '@/lib/atlas-far-looks';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import { lookChanges, type LookPreset } from '@/lib/looks';
import { userLookChanges, type UserLook } from '@/lib/user-looks';
import { toast } from 'sonner';
import { saveSettings } from '@/lib/settings-service';
import {
  DEFAULT_SHORTCUTS,
  shortcutKeysFor,
  useKeyboardShortcutsStore,
} from '@/lib/keyboard-shortcuts-store';
import { decodeKeys, encodeKeys, formatKeys, isApplePlatform } from '@/lib/commands/keys';
import { getDesktopBridge } from '@/lib/desktop';
import { IOS_TAB_PUSH_COPY, isIosBrowserTabHere } from '@/lib/reminders/reach';
import type { TimeBucket } from '@/lib/planner-types';

/**
 * Every setting dsul surfaces, as data.
 *
 * ONE declaration feeds the /settings page, its search index, and the
 * `data-setting` e2e handles. The palette's `settings.*` commands are still
 * hand-declared in lib/commands/registry.ts — that group owns keyboard
 * shortcuts and a globally-unique alias namespace guarded by an exhaustive
 * unit test, so folding it in here is a separate change. tests/unit/
 * settings-manifest.test.ts asserts the two can't drift into an alias
 * collision in the meantime.
 *
 * WHAT BELONGS HERE. A durable default you set once and forget — the shape of
 * a day, how the app is drawn, what runs unattended. Working state does NOT
 * belong here even when it persists: scope, layout, typeFilter, groupBy, the
 * filter popovers, week density, collapsed buckets and the sidebar width all
 * live one click from the surface they affect, where you can see the change
 * land. Sending someone to a settings page to change something they'd have to
 * navigate back to evaluate is the loop this page exists to avoid.
 *
 * WHAT DOESN'T. Settings that persist but no view reads (compact mode, chill
 * mode, morning check time, default view, right_sidebar_hover, assistantName).
 * CLAUDE.md keeps their columns and setters as-is; leaving them out of the
 * manifest is what stops search deep-linking to a control that does nothing.
 * See memory/plans/deferred-settings-features.md for the ones that are coming
 * back once the feature behind them exists.
 *
 * PANES ARE TWO LEVELS, and only under Extensions. The rail is the map and it
 * stays at eight entries; an extension gets a pane of its OWN below it, at
 * `extensions/<slug>`. Every one of those is generated from the catalog in
 * lib/extension-registry.ts — there is no hand-written pane per extension and
 * there must never be one, because the whole promise of the extension surface
 * is that adding one is adding config. See EXTENSION_PANES for the rest.
 */

/** The rail. Closed, hand-declared, and the only level that appears in it. */
export type RootPaneId =
  | 'day'
  | 'look'
  | 'rituals'
  | 'notifications'
  | 'beacon'
  | 'connections'
  | 'keyboard'
  | 'extensions'
  | 'make'
  | 'dsul';

/**
 * One extension's own pane.
 *
 * OPEN by construction, because the set of extensions is data — closing it
 * would mean editing this union every time the catalog grows, which is the
 * hand-written pane this design exists to avoid. `isPaneId` is still the
 * runtime gate: the template literal admits `extensions/anything` to the type,
 * and only a slug with a catalog entry survives the route.
 */
export type ExtensionPaneId = `extensions/${string}`;

export type PaneId = RootPaneId | ExtensionPaneId;

/** The pane id an extension's settings live at. Slug in, route segment out. */
export function extensionPaneId(slug: string): ExtensionPaneId {
  return `extensions/${slug}`;
}

export function isExtensionPane(pane: string): pane is ExtensionPaneId {
  return pane.startsWith('extensions/');
}

/** The slug back out of a sub-pane id, or null for anything else. */
export function extensionSlugFromPane(pane: string): string | null {
  return isExtensionPane(pane) ? pane.slice('extensions/'.length) : null;
}

export interface SettingsPane {
  id: PaneId;
  name: string;
  icon: LucideIcon;
  blurb: string;
  /**
   * Set on a sub-pane only: the rail entry it belongs under.
   *
   * The rail renders PANES and nothing else, so this is what lets a sub-pane
   * still light the right rail row, roll its search hits up into that row's
   * count, and name itself "Extensions · Beeminder" in a result group.
   */
  parent?: RootPaneId;
}

export const PANES: SettingsPane[] = [
  {
    id: 'day',
    name: 'Your day',
    icon: Sunrise,
    blurb: 'What a day and a week are shaped like here.',
  },
  {
    id: 'look',
    name: 'Look',
    icon: Contrast,
    blurb: 'Theme, type, and what the canvas draws.',
  },
  {
    id: 'rituals',
    name: 'Rituals',
    icon: MoonStar,
    blurb: 'What happens to a day once it is over.',
  },
  {
    // Everything that reaches out of the app: the reminders, the push switch
    // and the devices they land on. They lived in Rituals until 2026-11-05;
    // their record ids keep the `rituals.` prefix because ids are permanent
    // (a ?focus= link to one self-routes here, see the settings route).
    id: 'notifications',
    name: 'Notifications',
    icon: Bell,
    blurb: 'How dsul reaches you when it is not open.',
  },
  {
    // The id stays 'beacon': it is the /settings/beacon route and the pane of
    // every beacon.* record, all permanent. Only the name the user reads moved.
    id: 'beacon',
    name: 'AI',
    // The static mark stays here (the rail and the eyebrow draw the live one,
    // components/settings/ai-pane.tsx `AIPaneMark`, lit only while something answers).
    icon: AskMarkIcon,
    blurb: 'Optional help that knows your planner.',
  },
  {
    // Agents and apps that reach the planner from outside it: OpenClaw (and
    // its gateway rows, still beacon.* ids), MCP apps, agent keys. Drawn by
    // ConnectionsPane (components/settings/connections-pane.tsx).
    id: 'connections',
    name: 'Connections',
    icon: Cable,
    blurb: 'Agents and apps that work with your planner.',
  },
  {
    id: 'keyboard',
    name: 'Keyboard',
    icon: Command,
    blurb: 'Every binding, rebindable in place.',
  },
  {
    id: 'extensions',
    name: 'Extensions',
    icon: Blocks,
    // The rail entry is now an INDEX — the blurb says so, because the pane
    // stopped being the place the switches are and became the place they are
    // listed from.
    blurb: 'Optional pieces of dsul, on when you want them. Open one to set it up.',
  },
  {
    // Your own recipes, mods, themes and Looks (memory/plans/mods.md). Never
    // in OFFICIAL_EXTENSIONS: nothing here is listed, shared or reviewed.
    id: 'make',
    name: 'Make',
    icon: Hammer,
    blurb: 'Your own recipes, mods, themes and Looks.',
  },
  {
    // The id stays 'dsul' (the dsul.* record ids, /settings/dsul links); the
    // page is linked as /settings/account and named for what it holds.
    id: 'dsul',
    name: 'Account',
    icon: CircleUserRound,
    blurb: 'Your account, the tour, and how to reach us.',
  },
];

/**
 * One pane per extension, generated from the catalog.
 *
 * This is the whole answer to "each extension may have a lot of config": an
 * extension's toggle, its config fields and its credential fields are a page of
 * their own at /settings/extensions/<slug>, deep-linkable and searchable like
 * any other pane, and /settings/extensions is the index that lists them.
 *
 * DERIVED, never declared. The catalog is the source of the id, the name, the
 * icon and the blurb, so adding an extension still means adding a manifest
 * entry, a field list and a deliver() — the three things CLAUDE.md says an
 * extension is — and nothing here. A hand-written pane per extension would put
 * a fourth edit in that list and would drift from the catalog the first time
 * someone renamed one.
 *
 * Every entry needs at least one record (its own toggle), or the route is a
 * room with nothing in it. That is asserted in tests/unit/settings-manifest.
 * test.ts rather than papered over by hiding the pane: an extension a user
 * cannot switch on is a bug in the extension, not a pane to quietly drop.
 */
export const EXTENSION_PANES: SettingsPane[] = OFFICIAL_EXTENSIONS.map((extension) => ({
  id: extensionPaneId(extension.slug),
  name: extension.name,
  icon: extension.icon,
  blurb: extension.description,
  parent: 'extensions',
}));

/**
 * Every pane, rail order first and each sub-pane immediately under its parent.
 *
 * Search results group by walking this, so the order here IS the order a
 * multi-pane result list reads in — "Extensions" then its extensions, not the
 * extensions scattered after dsul.
 */
export const ALL_PANES: SettingsPane[] = PANES.flatMap((pane) => [
  pane,
  ...EXTENSION_PANES.filter((sub) => sub.parent === pane.id),
]);

/** Sub-panes of a rail entry, in catalog order. */
export function subPanesOf(parent: RootPaneId): SettingsPane[] {
  return ALL_PANES.filter((pane) => pane.parent === parent);
}

/**
 * The rail row a pane lights up — itself, or its parent when it's a sub-pane.
 * The rail never grows an entry per extension; it just stays lit while you're
 * inside one.
 */
export function railPaneFor(pane: PaneId): RootPaneId {
  return paneById(pane)?.parent ?? (pane as RootPaneId);
}

/**
 * The capabilities a record can't reach through a store singleton.
 *
 * `theme` is the only setting in the app whose setter does not persist itself
 * — next-themes writes localStorage and nothing else, so the Supabase write is
 * paired here. Getting this wrong reverts the user's theme on next sign-in,
 * when supabase-provider re-applies the stored value.
 */
export interface SettingCtx {
  theme: string | undefined;
  /**
   * The theme actually showing ('light' | 'dark'), next-themes' resolvedTheme:
   * "system" already asked of the OS, and live when the OS flips. Optional, so
   * a ctx built without it falls back to asking matchMedia once.
   */
  resolvedTheme?: string;
  setTheme: (value: string) => void;
  userId: string | null;
  /** Push is browser state, not a stored boolean — the Rituals pane supplies it. */
  push?: {
    isSupported: boolean;
    isSubscribed: boolean;
    permissionState: NotificationPermission | 'unknown';
    subscribe: () => Promise<void>;
    unsubscribe: () => Promise<void>;
  };
  /** Actions the page owns because they need a router or a locally-mounted modal. */
  actions?: {
    openBugReport: () => void;
    replayTour: () => void;
    signOut: () => void;
    openLedger: () => void;
    /** Opens Delete account's dialog, which the settings page owns. */
    deleteAccount: () => void;
    /** Sends a test notification to every device on the account, and says how it went. */
    sendTestPush: () => void;
    /** Opens dsul.app (lib/marketing-site.ts MARKETING_URL) in a new tab. */
    openSite: () => void;
  };
}

/**
 * `keys` is a key BINDING, recorded rather than chosen: the control listens for
 * one chord and stores it. Its value travels as an encoded string (see
 * encodeKeys in lib/commands/keys.ts) so it fits `read`/`write` like every
 * other record, which is what lets one binding be searched, deep-linked,
 * marked modified and reset by exactly the machinery every other setting uses.
 */
export type ControlKind = 'switch' | 'enum' | 'time' | 'text' | 'action' | 'info' | 'keys';

/**
 * Which shape a `text` control takes.
 *
 * Replaces a hardcoded `record.id === 'beacon.apiKey'` in setting-row: that
 * test was fine while exactly one record needed a single-line input, and became
 * a growing list of ids the moment the channel credentials arrived. A record
 * says what it IS; the row decides how to draw it.
 *
 *   line      — one-line input.
 *   secret    — one-line password input that never renders its stored value.
 *               `read` returns '' by contract; the placeholder says whether
 *               something is saved.
 *   multiline — a textarea, and the only variant that takes the full width.
 */
export type TextVariant = 'line' | 'secret' | 'multiline';

export interface SettingOption {
  value: string;
  label: string;
}

/**
 * Is a dark theme showing? next-themes' resolvedTheme when the page supplies
 * it (live: it changes when the OS flips under "system", and the page's ctx
 * memo re-renders the row off it); otherwise the picked mode, with "system"
 * (or no pick) asked of the OS once.
 */
function darkThemeShowing(ctx: SettingCtx): boolean {
  if (ctx.resolvedTheme === 'dark') return true;
  if (ctx.resolvedTheme === 'light') return false;
  if (ctx.theme === 'dark') return true;
  if (ctx.theme === 'light') return false;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export interface SettingRecord {
  /** Dotted and PERMANENT — the join key for search, the deep link, and the e2e handle. */
  id: string;
  pane: PaneId;
  label: string;
  /** One line under the label. What doesn't fit goes in `more`. */
  description?: string;
  /**
   * The rest of the explanation, behind a small "More" after the description
   * (components/settings/setting-row.tsx). Searched like the description, and
   * read to a screen reader with it whether or not it is open.
   */
  more?: string;
  control: ControlKind;
  /**
   * The words you use when you're annoyed, not the words in the code.
   * Hand-authored; deriving these from the label is what makes search feel broken.
   */
  keywords: string[];
  /** Exact-hit tokens that outrank everything. Lowercase, single word. */
  aliases?: string[];
  options?: SettingOption[];
  /** `text` controls only. Defaults to 'multiline' for backwards compatibility. */
  textVariant?: TextVariant;
  /**
   * Input placeholder. A function when it has to reflect state the value
   * cannot — a write-only credential renders empty whether or not one is
   * stored, so "Saved — type to replace" is the only place that fact fits.
   */
  placeholder?: string | ((ctx: SettingCtx) => string);
  /** Behind the per-pane Advanced disclosure, and excluded from search unless opted in. */
  advanced?: boolean;
  /**
   * Shown under its parent only while every ancestor is on — as a chip under
   * the root row (lib/settings/groups.ts), or as an ordinary row below it when
   * it cannot be a chip. Hidden, not disabled, while an ancestor is off: the
   * stored value is untouched and comes back with the parent. Search still
   * lists it, disabled, so a query never finds less than the manifest holds.
   */
  dependsOn?: string;
  /**
   * Presentation only: a word before the value on a merged chip — the value
   * half of a switch-plus-value pair ("Auto-clear stale items · after 30 days").
   * Read nowhere else.
   */
  chipPrefix?: string;
  /**
   * The user_settings column, mirrored to `data-setting` on the control.
   * `show_completed_tasks` is already an e2e selector — see tests/e2e/settings.spec.ts.
   */
  dbColumn?: string;
  /** Absent rather than greyed — platform, not state. Search names the reason. */
  desktopOnly?: boolean;
  /** Present but not actionable, with the reason shown inline. */
  unavailable?: (ctx: SettingCtx) => string | null;
  /**
   * A line under the description about right now, with the control still
   * live (unlike `unavailable`): e.g. a light-theme setting picked while a
   * dark theme is showing, so the pick has nothing to change yet.
   */
  note?: (ctx: SettingCtx) => string | null;
  /**
   * The store behind this row cannot answer for it YET — a fetch is still in
   * flight for the signed-in account.
   *
   * Distinct from `unavailable`, and the difference is the whole point.
   * Unavailable is a fact about the deployment and reads as "you can't have
   * this"; pending is a fact about this second, and a row that renders its
   * `read()` during it is not showing a value — it is showing a DEFAULT while
   * claiming to show the user's setting. SettingRow answers a pending row with
   * a placeholder in the control slot and disables the write path, so the row
   * reads as loading instead of as off.
   */
  pending?: (ctx: SettingCtx) => boolean;
  read: (ctx: SettingCtx) => string | boolean;
  write: (value: string | boolean, ctx: SettingCtx) => void;
  defaultValue: string | boolean;
  /** Label for the current value — what the chip shows and what search echoes. */
  display?: (value: string | boolean) => string;
}

/* ---------------------------------------------------------------- helpers */

const planner = () => usePlannerStore.getState();
const view = () => useViewStore.getState();
const sidebar = () => useSidebarStore.getState();
const morning = () => useMorningStore.getState();
const reminders = () => useReminderStore.getState();
const ai = () => useAISettingsStore.getState();
const aiConn = () => useAIConnectionStore.getState();
const ext = () => useExtensionsStore.getState();
const mods = () => useModsStore.getState();
const channelSecrets = () => useChannelSecretsStore.getState();
const gateway = () => useGatewayStore.getState();
const palette = () => usePaletteStore.getState();
const look = () => useLookStore.getState();

/** Shared by every extension toggle: rows stay visible, with the reason inline. */
const extUnavailable = () =>
  ext().available ? null : 'Needs a database update that has not landed here yet.';

/**
 * The extensions store has not answered for this account yet.
 *
 * `available` is not this question — it is false only once a fetch PROVED the
 * table isn't deployed, and starts true. In the window before the store's two
 * queries resolve, `isEnabled()` falls through to `resolveEnabled`'s manifest
 * default and `configs` is empty, so every row here would render a value no
 * account ever chose: a Beeminder toggle the server has ON draws as OFF, and a
 * click on it writes that OFF into the user's row and silently takes a live
 * stakes integration down. The config fields fail the other way — the store's
 * own `configsLoaded` guard drops the keystroke with nothing but a console
 * line, because the write is whole-object and would replace a four-key server
 * row with the one key in memory.
 *
 * This used to be unreachable by accident: the settings page gated its entire
 * render on planner-store's `isLoading`, the seven-table item load, which the
 * extensions fetch always won. That gate is now the single-row settings read
 * (lib/settings/hydration.ts) and the extensions fetch races it, so the window
 * is real and each row states its own readiness.
 *
 * `available &&` so a missing table stays UNAVAILABLE rather than becoming a
 * spinner that never resolves — hydrate leaves `configsLoaded` false in that
 * case too, and "needs a database update" is the truer of the two answers.
 */
const extPending = () => ext().available && !ext().configsLoaded;

/**
 * The master switch a delivery channel or stake adapter actually rides on.
 *
 * Each lives in its own pane (Settle the day in Rituals, Habit reminders in
 * Notifications), and `dependsOn` cannot express this — the settings
 * manifest requires a parent and child to share a pane. Without saying it
 * somewhere, an extension can be switched on and fully credentialed while the
 * switch that governs it is off, which makes the toggle and its four config
 * fields a control that silently does nothing. `unavailable` is the right
 * mechanism: the row stays visible, with the reason inline, rather than
 * vanishing or lying.
 */
const masterSwitchFor = (slug: string): { label: string; where: string; on: () => boolean } =>
  STAKE_SLUGS.has(slug)
    ? { label: 'Settle the day', where: 'Rituals', on: () => reminders().stakesEnabled }
    : { label: 'Habit reminders', where: 'Notifications', on: () => reminders().remindersEnabled };

const STAKE_SLUGS = new Set(STAKE_SETTINGS.map((spec) => spec.slug));

function labelFor(options: SettingOption[] | undefined, value: string | boolean): string {
  const hit = options?.find((o) => o.value === String(value));
  return hit ? hit.label : String(value);
}

/**
 * The reminder delivery channels, as settings records.
 *
 * GENERATED rather than hand-written, which is the one place this manifest
 * bends its own rule that every setting is declared here explicitly. The reason
 * is that these records are not independent settings — they are the fields a
 * channel declares in lib/reminders/channel-config.ts, and that declaration
 * already has to be exact because the API validates writes against it. Two
 * hand-maintained copies of the same field list would drift, and the failure
 * mode of drifting is silent: a field the settings page offers and the API
 * rejects, or a credential the page never asks for and the channel then waits
 * for forever.
 *
 * Ids are `extensions.<slug>` for the toggle and `extensions.<slug>.<key>` for
 * each field, and they are PERMANENT — they are the deep links and the e2e
 * handles, exactly like a hand-written record's.
 *
 * The secret fields are the unusual ones: `read` returns '' unconditionally,
 * because the server will not tell us the value and a store that held one would
 * defeat the point of keeping it in user_secrets. The placeholder carries the
 * only state there is — saved, or not.
 */
function channelRecords(): SettingRecord[] {
  const records: SettingRecord[] = [];

  /**
   * Keywords minus anything that merely restates the label.
   *
   * A channel's terms are written for the CHANNEL ("beeminder", "twilio"), and
   * they are exactly right on its credential fields — nobody finds "Auth token"
   * by typing "Auth token". On the extension's own toggle, though, one of them
   * usually IS the label, which adds nothing (search indexes labels already) and
   * trips the manifest's own "never just the label" rule. Filtering per record
   * lets each spec keep one natural keyword list instead of two hand-pruned
   * ones that drift.
   */
  const usable = (label: string, keywords: string[]) =>
    keywords.filter((k) => k !== label.toLowerCase());

  for (const spec of EXTENSION_SETTINGS) {
    const manifest = extensionManifest(spec.slug);
    if (!manifest) continue;
    const toggleId = `extensions.${spec.slug}`;
    const pane = extensionPaneId(spec.slug);
    const master = masterSwitchFor(spec.slug);
    const gated = () =>
      extUnavailable() ?? (master.on() ? null : `needs ${master.label}, in ${master.where}`);

    records.push({
      id: toggleId,
      pane,
      label: manifest.name,
      description: manifest.description,
      control: 'switch',
      keywords: usable(manifest.name, [...spec.keywords, 'remind', 'nudge', 'notification']),
      unavailable: gated,
      pending: extPending,
      read: () => ext().isEnabled(spec.slug),
      write: (v, ctx) => {
        if (ctx.userId) ext().setEnabled(ctx.userId, spec.slug, Boolean(v));
      },
      defaultValue: false,
    });

    for (const field of spec.config) {
      records.push({
        id: `${toggleId}.${field.key}`,
        pane,
        label: field.label,
        description: field.description,
        more: field.more,
        control: 'text',
        textVariant: 'line',
        placeholder: field.placeholder,
        dependsOn: toggleId,
        // The channel's hand-authored terms, plus any the field declares. NOT
        // derived from the label: search already indexes labels, and a keyword
        // that merely restates one is what the manifest's own rule forbids.
        keywords: usable(field.label, [...spec.keywords, ...(field.keywords ?? [])]),
        unavailable: gated,
        pending: extPending,
        read: () => String(ext().configs[spec.slug]?.[field.key] ?? ''),
        write: (v, ctx) => {
          if (ctx.userId) ext().setConfigValue(ctx.userId, spec.slug, field.key, String(v).trim());
        },
        defaultValue: '',
      });
    }

    for (const field of spec.secrets) {
      records.push({
        id: `${toggleId}.${field.key}`,
        pane,
        label: field.label,
        description: field.description,
        more: field.more,
        control: 'text',
        textVariant: 'secret',
        placeholder: () =>
          channelSecrets().isSet(spec.slug, field.key) ? 'Saved. Type to replace' : 'Not set',
        dependsOn: toggleId,
        keywords: usable(field.label, [
          ...spec.keywords,
          'token', 'secret', 'credential', 'key', 'password',
        ]),
        unavailable: () =>
          !channelSecrets().available
            ? 'Needs a database update that has not landed here yet.'
            : master.on()
              ? null
              : `needs ${master.label}, in ${master.where}`,
        // Write-only: there is nothing to read back, by design.
        read: () => '',
        write: (v) => channelSecrets().setSecret(spec.slug, field.key, String(v).trim()),
        defaultValue: '',
      });
    }
  }

  return records;
}

/* ------------------------------------------------------------- shortcuts */

/**
 * A keyboard binding, as a settings record.
 *
 * THE SEAM, stated once. lib/commands/registry.ts declares what a command IS,
 * including the binding it owns; lib/keyboard-shortcuts-store.ts folds those
 * plus the two shell-owned bindings into DEFAULT_SHORTCUTS, which is the list
 * the keydown dispatcher reads and the list a user's rebinding is keyed
 * against. This maps 1:1 over THAT list and adds nothing to it — no keys, no
 * ids, no labels of its own. There is a test that the two lists have the same
 * ids in the same order, because a second hand-maintained copy of the binding
 * table is exactly the failure this arrangement exists to prevent.
 *
 * Why records at all, rather than a bespoke table: everything the settings
 * surface already does for a record it now does for a binding — search across
 * label, description and keywords; `?focus=keys.undo` scrolling to the row and
 * ringing it; the lime modified bar; per-row reset. None of that was reachable
 * while the whole pane was one button that opened a dialog.
 *
 * The VALUE is the encoded chord ("mod k"), normalized on both sides, so
 * `isModified` — a plain `read() !== defaultValue` — is true exactly when the
 * user has actually moved the binding somewhere else. Rebinding ⌘K to ⌃K on
 * Windows encodes to the same string and correctly reads as unmodified.
 */
export interface ShortcutSettingRecord extends SettingRecord {
  /** The id the binding is persisted under. Frozen — see commands.test.ts. */
  shortcutId: string;
  /** Section heading, shared by both shells that render these records. */
  section: string;
}

/**
 * The words someone reaches for when they want to change a key, on every row.
 *
 * The manifest's rule is that keywords are hand-authored, and these are — once,
 * for a set that is generated. A per-binding list would be nineteen hand-written
 * lists that all say "hotkey", and the binding's own vocabulary already arrives
 * from the command it belongs to.
 */
const SHORTCUT_KEYWORDS = ['shortcut', 'keybinding', 'hotkey', 'binding', 'rebind', 'remap'];

const shortcuts = () => useKeyboardShortcutsStore.getState();

/**
 * Bindings whose command exists only while something can answer, and the
 * sentence their row adds to say so.
 *
 * Ctrl+J opens and closes Ask in the right rail, which exists only while the
 * AI gate says something can answer. The sentence is static and true in every
 * state, so the row never waits on the gate and is never locked by it (see the
 * note in the records).
 */
const AI_ONLY_BINDINGS: ReadonlyMap<string, string> = new Map([
  ['toggle_right_sidebar', 'Works while a model or OpenClaw is connected.'],
]);

export const SHORTCUT_RECORDS: ShortcutSettingRecord[] = DEFAULT_SHORTCUTS.map((binding) => {
  const label = binding.label;
  const keywords = [
    ...new Set(
      [...SHORTCUT_KEYWORDS, ...binding.keywords.split(/\s+/)]
        .map((word) => word.toLowerCase())
        .filter(Boolean)
    ),
    // The manifest's own rule: a keyword that merely restates the label adds
    // nothing (labels are indexed already) and trips the structural test.
  ].filter((word) => word !== label.toLowerCase());

  return {
    // `keys.<shortcutId>`, verbatim. The shortcut id is already permanent —
    // it is the key a rebinding is stored under and commands.test.ts freezes
    // the list — so reusing it means the deep link and the persisted binding
    // cannot drift. A camel-cased variant would be a SECOND name for the same
    // thing, derived by a transform that can collide (`new_task` / `newTask`).
    id: `keys.${binding.id}`,
    shortcutId: binding.id,
    pane: 'keyboard' as const,
    section: binding.groupHeading,
    label,
    // The context sentence is appended rather than rendered apart, because a
    // flat table's lie is one of OMISSION — the row says nothing about where
    // it works — and one sentence in the place people already read fixes it.
    // It is indexed too, which is what makes "week" find the column bindings.
    description:
      [binding.description, binding.context, AI_ONLY_BINDINGS.get(binding.id)]
        .filter(Boolean)
        // Each part is its own sentence. Most registry descriptions end bare
        // ("Flips between the two"), and joined as-is they ran into the next
        // one: "…picking one directly Desktop only."
        .map((part) => (/[.!?]\)?$/.test(part!.trim()) ? part!.trim() : `${part!.trim()}.`))
        .join(' ') || undefined,
    control: 'keys' as const,
    // NOT desktopOnly. The pane would be empty on every phone, and the rail
    // would still advertise it — a dead room, which the manifest test forbids.
    // An iPad with a keyboard makes the table useful anyway.
    keywords,
    read: () => encodeKeys(shortcutKeysFor(binding.id)),
    write: (value) => {
      const keys = decodeKeys(String(value));
      // Reset writes the DEFAULT back through this path. Storing it would pin
      // the user to today's default forever — see resetShortcut's note.
      if (encodeKeys(keys) === encodeKeys(binding.keys)) shortcuts().resetShortcut(binding.id);
      else if (keys.length) shortcuts().updateShortcut(binding.id, keys);
    },
    defaultValue: encodeKeys(binding.keys),
    display: (value) =>
      formatKeys(decodeKeys(String(value)), isApplePlatform()).join(' ') || 'No shortcut',
    // Never `unavailable` or `pending`, not even for a binding that is inert
    // right now (AI_ONLY_BINDINGS). Either one disables the row: no recorder,
    // no reset. But the chord still counts as taken in every other row's
    // conflict check, so a locked row would hold its chord hostage. Rebinding
    // a key is not an AI action. tests/unit/shortcut-records.test.tsx pins it.
  };
});

/**
 * The records grouped for display, in first-appearance order — which is
 * registry order, which is the order the palette lists the same commands in.
 *
 * Shared by both shells so the settings pane and the ⌘/ overlay cannot group
 * or order the same set differently.
 */
export const SHORTCUT_SECTIONS: { heading: string; records: ShortcutSettingRecord[] }[] = (() => {
  const sections: { heading: string; records: ShortcutSettingRecord[] }[] = [];
  for (const record of SHORTCUT_RECORDS) {
    const existing = sections.find((section) => section.heading === record.section);
    if (existing) existing.records.push(record);
    else sections.push({ heading: record.section, records: [record] });
  }
  return sections;
})();

/**
 * A SettingCtx for a surface that renders ONLY shortcut records.
 *
 * Every `keys` record reads and writes through the keyboard-shortcuts store
 * alone — it never touches ctx, and there is a test that proves it by handing
 * each one a ctx that throws on any property access. That is what lets the ⌘/
 * overlay render the very same records from anywhere in the app, with none of
 * the theme, push-subscription and router plumbing the settings ROUTE assembles
 * for the rest of the manifest.
 */
export const SHORTCUT_ONLY_CTX: SettingCtx = {
  theme: undefined,
  setTheme: () => {},
  userId: null,
};

/* ---------------------------------------------------------------- records */

export const SETTINGS: SettingRecord[] = [
  /* ── Your day ─────────────────────────────────────────────────────────── */
  {
    id: 'day.weekStart',
    pane: 'day',
    label: 'Week starts on',
    description: 'Which day the week views open with.',
    control: 'enum',
    dbColumn: 'week_start_day',
    options: [
      { value: 'sunday', label: 'Sunday' },
      { value: 'monday', label: 'Monday' },
      { value: 'saturday', label: 'Saturday' },
    ],
    keywords: ['first day', 'calendar', 'week', 'begins', 'starts'],
    read: () => planner().weekStartDay,
    // setWeekStartDay persists itself (user_settings.week_start_day). Adding a
    // saveSettings() here would double-write the same column.
    write: (v) => planner().setWeekStartDay(v as 'sunday' | 'monday' | 'saturday'),
    defaultValue: 'sunday',
  },
  {
    id: 'day.timeFormat',
    pane: 'day',
    label: 'Time format',
    description: 'How every time in dsul reads.',
    control: 'enum',
    dbColumn: 'time_format',
    options: [
      { value: '12h', label: '12-hour' },
      { value: '24h', label: '24-hour' },
    ],
    keywords: ['clock', 'am pm', 'hours', 'military', '24 hour'],
    read: () => planner().timeFormat,
    write: (v) => planner().setTimeFormat(v as '12h' | '24h'),
    defaultValue: '12h',
  },
  {
    id: 'day.defaultBucket',
    pane: 'day',
    label: 'New items land in',
    description: 'Where capture puts something you gave no time to.',
    control: 'enum',
    advanced: true,
    dbColumn: 'default_time_bucket',
    options: [
      { value: 'anytime', label: 'Anytime' },
      { value: 'morning', label: 'Morning' },
      { value: 'afternoon', label: 'Afternoon' },
      { value: 'evening', label: 'Evening' },
    ],
    keywords: ['capture', 'default', 'bucket', 'quick add', 'new task'],
    read: () => planner().defaultTimeBucket,
    write: (v) => planner().setDefaultTimeBucket(v as TimeBucket),
    defaultValue: 'anytime',
  },
  {
    id: 'day.timezone',
    pane: 'day',
    label: 'Time zone',
    description: 'Detected from this device and synced automatically.',
    control: 'info',
    advanced: true,
    keywords: ['tz', 'utc', 'travel', 'offset', 'region', 'locale'],
    read: () =>
      planner().userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Unknown',
    write: () => {},
    defaultValue: '',
  },

  /* ── Look ─────────────────────────────────────────────────────────────── */
  {
    id: 'look.theme',
    pane: 'look',
    label: 'Mode',
    description: 'Light, dark, or whichever your device is using.',
    control: 'enum',
    dbColumn: 'theme',
    options: [
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
      { value: 'system', label: 'System' },
    ],
    // The Look pane draws this as two previews you tap and a "Follow device"
    // switch, so the switch's words have to find it too.
    keywords: [
      'theme',
      'appearance',
      'night',
      'colour scheme',
      'color scheme',
      'contrast',
      'follow device',
      'follow system',
      'automatic',
    ],
    read: (ctx) => ctx.theme ?? 'system',
    // The one setter in the app that does NOT persist itself.
    write: (v, ctx) => {
      ctx.setTheme(String(v));
      if (ctx.userId) saveSettings(ctx.userId, { theme: String(v) });
    },
    defaultValue: 'system',
  },
  {
    id: 'look.lightTheme',
    pane: 'look',
    label: 'Light theme',
    description: 'Used whenever the app is light.',
    control: 'enum',
    dbColumn: 'theme_light',
    options: LIGHT_LOOKS.map((l) => ({ value: l.value, label: l.label })),
    keywords: ['theme', 'look', 'style', 'skin', 'appearance', 'paper', 'studio', 'sorbet'],
    read: () => look().light,
    // A user theme's `u-` slug reads back as its own name; the options stay
    // the built-ins, which is what search indexes.
    display: (v) => lightLookDef(String(v) as LightPick).label,
    // Paired write, same rule as look.theme and look.palette: the store setter
    // is localStorage + DOM only (supabase-provider's sync effect). A user
    // theme is taken only while it is on and loaded, so a recipe step naming
    // one that is off or deleted does nothing.
    write: (v, ctx) => {
      if (!isLightPick(v)) return;
      look().setLight(v, { eased: true });
      if (ctx.userId) saveSettings(ctx.userId, { theme_light: v });
    },
    defaultValue: DEFAULT_LIGHT_LOOK,
  },
  {
    id: 'look.darkTheme',
    pane: 'look',
    label: 'Dark theme',
    description: 'Used whenever the app is dark.',
    control: 'enum',
    dbColumn: 'theme_dark',
    options: DARK_LOOKS.map((l) => ({ value: l.value, label: l.label })),
    keywords: ['theme', 'look', 'style', 'skin', 'appearance', 'night', 'terminal', 'dusk'],
    read: () => look().dark,
    display: (v) => darkLookDef(String(v) as DarkPick).label,
    write: (v, ctx) => {
      if (!isDarkPick(v)) return;
      look().setDark(v, { eased: true });
      if (ctx.userId) saveSettings(ctx.userId, { theme_dark: v });
    },
    defaultValue: DEFAULT_DARK_LOOK,
  },
  {
    id: 'look.layout',
    pane: 'look',
    label: 'Layout',
    description: 'How the desktop is put together, in light and dark.',
    // The phone keeps its own shell; a layout only ever reaches the desktop one.
    desktopOnly: true,
    control: 'enum',
    dbColumn: 'layout',
    // One entry per family: a layout's styles are picked under Style, below.
    options: LAYOUT_FAMILIES.map((l) => ({ value: l.value, label: l.label })),
    keywords: [
      'arrangement',
      'structure',
      'console',
      'classic',
      'terminal',
      'rearrange',
      'move sidebar',
      'notebook',
      'notepad',
      'text editor',
    ],
    read: () => layoutDef(look().layout).family,
    // The Look pane's floor plans call pickLayoutFamily alone: the Looks row
    // and the "for <Layout>" marks sit beside them, so a toast there would say
    // it a third time. This write is the path a SEARCH hit takes, where
    // neither is drawn, so it still offers the pairing once.
    write: (v, ctx) => {
      if (!isLayoutTheme(v) || !pickLayoutFamily(v, ctx)) return;
      // Offer the colour theme the layout was designed with — offer, never
      // impose: every look works with every layout. Dark first, so a layout
      // paired both ways (Classic) names the night it was made for.
      const { light, dark } = layoutDef(v).pairsWith;
      const offer =
        dark && look().dark !== dark
          ? { mode: 'dark' as const, label: darkLookDef(dark).label }
          : light && look().light !== light
            ? { mode: 'light' as const, label: lightLookDef(light).label }
            : null;
      if (!offer) return;
      toast(`${layoutDef(v).label} looks best with ${offer.label}.`, {
        action: {
          label: `Use ${offer.label}`,
          onClick: () => {
            if (offer.mode === 'dark' && dark) {
              look().setDark(dark, { eased: true });
              if (ctx.userId) saveSettings(ctx.userId, { theme_dark: dark, theme: 'dark' });
            } else if (light) {
              look().setLight(light, { eased: true });
              if (ctx.userId) saveSettings(ctx.userId, { theme_light: light, theme: 'light' });
            }
            // The tap asked to SEE the pairing, so show its mode too.
            ctx.setTheme(offer.mode);
          },
        },
      });
    },
    defaultValue: DEFAULT_LAYOUT,
  },
  {
    id: 'look.layoutStyle',
    pane: 'look',
    label: 'Style',
    description: 'How the layout is drawn.',
    desktopOnly: true,
    // Stated, not hidden, like Tint: the pick stands whatever the layout.
    unavailable: () =>
      layoutStyles(layoutDef(look().layout).family).length > 1
        ? null
        : 'Only Notepad comes in styles so far.',
    control: 'enum',
    // No dbColumn, though it writes user_settings.layout: the column is mirrored
    // to the control's data-setting, and look.layout already answers to it.
    // Static options, so they list every styled layout; only Notepad has styles
    // (tests/unit/layout-themes.test.ts holds that until this learns to filter).
    options: LAYOUTS.filter((l) => l.styleLabel).map((l) => ({
      value: l.value,
      label: l.styleLabel ?? l.label,
    })),
    keywords: ['look', 'variant', 'quiet', 'markdown', 'retro', 'notepad', 'text editor'],
    read: () => {
      const current = layoutDef(look().layout);
      return current.styleLabel ? current.value : 'notepad';
    },
    write: (v, ctx) => {
      if (!isLayoutTheme(v)) return;
      look().setLayout(v);
      if (ctx.userId) saveSettings(ctx.userId, { layout: v });
    },
    defaultValue: 'notepad',
  },
  {
    id: 'look.palette',
    pane: 'look',
    label: 'Tint',
    description: 'The ground under Paper and Night.',
    // The other themes design their ground with their accent, so a tint has
    // nothing to act on there. Stated, not hidden: the stored value stands and
    // comes back the moment either default theme is picked again.
    // What shows, not the raw pick: a pick for one of your themes that is off,
    // gone or held back by safe mode shows the default, which takes a tint.
    unavailable: () =>
      resolveLightPick(look().light) === DEFAULT_LIGHT_LOOK || resolveDarkPick(look().dark) === DEFAULT_DARK_LOOK
        ? null
        : 'Only Paper and Night take a tint.',
    control: 'enum',
    dbColumn: 'theme_palette',
    options: THEME_PALETTES.map((p) => ({ value: p.value, label: p.label })),
    keywords: ['palette', 'color', 'colour', 'ground', 'background', 'slate', 'dune', 'iris'],
    read: () => palette().palette,
    // Palette pairs with theme, not the planner stores: the store setter is
    // localStorage + DOM only (via supabase-provider's sync effect), so the
    // Supabase write is paired here — same rule and same reason as look.theme.
    write: (v, ctx) => {
      if (!isThemePalette(v)) return;
      palette().setPalette(v, { eased: true });
      if (ctx.userId) saveSettings(ctx.userId, { theme_palette: v });
    },
    defaultValue: 'default',
  },
  {
    // Permanent id: the settings row, a search hit and the app_icon column all
    // answer to it.
    id: 'look.appIcon',
    pane: 'look',
    label: 'App icon',
    description: 'The icon in your browser tab, Dock and Home Screen.',
    control: 'enum',
    dbColumn: 'app_icon',
    options: APP_ICONS.map((i) => ({ value: i.value, label: i.label })),
    keywords: ['icon', 'favicon', 'dock', 'taskbar', 'logo', 'lime', 'aurora', 'iphone', 'home screen'],
    read: () => look().appIcon,
    // Same pairing as look.layout: the store setter is local state only, so
    // the Supabase write rides here.
    write: (v, ctx) => {
      if (!isAppIcon(v)) return;
      look().setAppIcon(v);
      if (ctx.userId) saveSettings(ctx.userId, { app_icon: v });
    },
    defaultValue: DEFAULT_APP_ICON,
  },
  {
    // Permanent id. Per account since migration 087 reached prod (design
    // D11): the column is user_settings.atlas_far_paper, and this device's
    // localStorage keeps the first paint right before the row loads. "Light"
    // is any light context, not only Paper.
    id: 'look.atlasFar',
    pane: 'look',
    label: ATLAS_COPY.farSettingLabel,
    description: ATLAS_COPY.farSettingDescription,
    more: ATLAS_COPY.farSettingMore,
    control: 'enum',
    desktopOnly: true,
    dbColumn: 'atlas_far_paper',
    options: ATLAS_FAR_PAPER.map((o) => ({ value: o.value, label: o.label })),
    // Not "dusk": the dark theme of that name owns it in search.
    keywords: ['atlas', 'zoom', 'constellation', 'far', 'glow', 'watercolour', 'slate', 'map'],
    // On a dark theme Atlas always glows, so either pick looks the same
    // until a light theme is showing. Said here, or the row reads as broken.
    note: (ctx) => (darkThemeShowing(ctx) ? ATLAS_COPY.farSettingDarkNote : null),
    read: () => look().atlasFarPaper,
    // Same pairing as look.appIcon: the store setter is local state only, so
    // the Supabase write rides here.
    write: (v, ctx) => {
      if (!isAtlasFarPaper(v)) return;
      look().setAtlasFarPaper(v);
      if (ctx.userId) saveSettings(ctx.userId, { atlas_far_paper: v });
    },
    defaultValue: DEFAULT_ATLAS_FAR_PAPER,
  },
  {
    id: 'look.typeface',
    pane: 'look',
    label: 'Typeface',
    description: 'Item titles only. The chrome follows the theme.',
    control: 'enum',
    options: [
      { value: 'sans', label: 'Sans' },
      { value: 'serif', label: 'Serif' },
    ],
    keywords: ['font', 'type', 'source serif', 'inter', 'titles'],
    // Device-local: view-store has no user_settings columns, and inventing one
    // would fail the whole debounced upsert with PGRST204.
    read: () => view().typeMode,
    write: (v) => view().setTypeMode(v as TypeMode),
    defaultValue: 'sans',
  },
  {
    id: 'look.buckets',
    pane: 'look',
    label: 'Buckets',
    description: 'How a time-of-day bucket is drawn.',
    control: 'enum',
    options: [
      // The stored values stay 'spine'/'tray'. They're persisted in the
      // dsul-view blob, and renaming one to match its label would reset
      // every user's choice for a piece of copy.
      { value: 'spine', label: 'Floating card' },
      { value: 'tray', label: 'Head & tray' },
    ],
    keywords: ['bucket style', 'spine', 'card', 'tray', 'morning card'],
    read: () => view().bucketStyle,
    write: (v) => view().setBucketStyle(v as BucketStyle),
    defaultValue: 'spine',
  },
  {
    id: 'look.showCompleted',
    pane: 'look',
    label: 'Completed items on the canvas',
    // Names its scope, because the braindump and the canvas filter popovers
    // each keep their own hideCompleted and all three answer for a different
    // surface. Search returns them together; they are not merged.
    description: 'Keep finished tasks on the grid. Habits always stay.',
    control: 'switch',
    dbColumn: 'show_completed_tasks',
    keywords: ['done', 'finished', 'checked', 'hide', 'tick', 'complete'],
    read: () => planner().showCompletedTasks,
    write: (v) => planner().setShowCompletedTasks(Boolean(v)),
    defaultValue: true,
  },
  {
    id: 'look.animations',
    pane: 'look',
    // Named for the store's own polarity rather than inverted to "Reduce
    // motion": animationsEnabled=false is what stamps data-reduce-motion, and
    // an inverted control is one refactor away from a silent polarity bug.
    label: 'Animations',
    description: 'Turn off to reduce motion across dsul.',
    control: 'switch',
    dbColumn: 'animations_enabled',
    keywords: ['motion', 'transitions', 'jumpy', 'still', 'reduce motion', 'animate'],
    read: () => planner().animationsEnabled,
    write: (v) => planner().setAnimationsEnabled(Boolean(v)),
    defaultValue: true,
  },
  {
    id: 'look.celebrate',
    pane: 'look',
    label: 'Celebrate a finished day',
    description: 'A little aurora when everything on today is done.',
    control: 'switch',
    // Device-local like look.typeface: view-store has no user_settings column,
    // and naming one would PGRST204 the whole debounced flush.
    keywords: ['celebrate', 'celebration', 'aurora', 'day done', 'all done', 'finished', 'confetti', 'reward', 'perfect'],
    read: () => view().celebrateDayDone,
    write: (v) => view().setCelebrateDayDone(Boolean(v)),
    defaultValue: true,
  },
  {
    id: 'look.timeIndicator',
    pane: 'look',
    label: 'Current time line',
    description: 'A line across today at the current hour, in Day and Week.',
    control: 'switch',
    advanced: true,
    dbColumn: 'show_time_indicator',
    keywords: ['now line', 'red line', 'glowing line', 'marker', 'current time'],
    read: () => planner().showCurrentTimeIndicator,
    write: (v) => planner().setShowCurrentTimeIndicator(Boolean(v)),
    defaultValue: true,
  },
  {
    id: 'look.showSkipped',
    pane: 'look',
    label: 'Skipped items on the planner',
    description: 'Gather what you skipped at the foot of each day.',
    control: 'switch',
    advanced: true,
    keywords: ['skip', 'skips', 'rest day', 'shelf', 'hidden'],
    // Local-only, like look.showPaused below: no user_settings column exists.
    read: () => planner().showSkippedOnGrid,
    write: (v) => planner().setShowSkippedOnGrid(Boolean(v)),
    defaultValue: true,
  },
  {
    id: 'look.showPaused',
    pane: 'look',
    label: 'Paused line on the planner',
    description: 'Gather paused things at the foot of each day.',
    control: 'switch',
    advanced: true,
    keywords: ['pause', 'snooze', 'shelf', 'hold', 'hidden'],
    // Local-only by design — no user_settings column exists, and adding one to
    // the saveSettings patch would PGRST204 the entire debounced flush.
    read: () => planner().showPausedOnGrid,
    write: (v) => planner().setShowPausedOnGrid(Boolean(v)),
    defaultValue: true,
  },
  {
    id: 'look.sidebarHover',
    pane: 'look',
    label: 'Reveal the sidebar on hover',
    description: 'Only applies while the sidebar is collapsed.',
    control: 'switch',
    advanced: true,
    desktopOnly: true,
    dbColumn: 'left_sidebar_hover',
    keywords: ['sidebar', 'edge', 'peek', 'braindump', 'slide out'],
    read: () => sidebar().leftSidebarHoverEnabled,
    write: (v) => sidebar().setLeftSidebarHoverEnabled(Boolean(v)),
    defaultValue: false,
  },

  /* ── Rituals ──────────────────────────────────────────────────────────── */
  {
    id: 'rituals.morningCheck',
    pane: 'rituals',
    // The ghost rows' switch since phase 1 (memory/plans/ghost-rows.md): the
    // fold at the top of Today took over the waiting line this used to show.
    // Same id, column and default, so nothing stored moves.
    label: 'Leftovers on Today',
    description: "What you didn't get to, faded at the top of Today.",
    more: 'It stays there until you decide what happens to each one.',
    control: 'switch',
    dbColumn: 'morning_check_enabled',
    keywords: ['leftovers', 'ghost', 'ghost rows', 'from earlier', 'overdue', 'past due', 'waiting', 'yesterday', 'morning check', 'stale', 'backlog'],
    read: () => morning().morningCheckEnabled,
    write: (v) => morning().setMorningCheckEnabled(Boolean(v)),
    // On for a new account since migration 086 (Kirby, 2026-10-31): the
    // leftovers replaced both the morning line and the end of day review.
    defaultValue: true,
  },
  {
    id: 'rituals.autoAge',
    pane: 'rituals',
    label: 'Auto-clear stale items',
    description: 'Moves long past-due items to your Braindump each day.',
    more: 'Past due by more than the days you pick. It does not ask first.',
    control: 'switch',
    dependsOn: 'rituals.morningCheck',
    dbColumn: 'morning_auto_age_enabled',
    keywords: ['old', 'past due', 'stale', 'pile up', 'backlog', 'cleanup', 'unschedule', 'decay'],
    read: () => morning().morningAutoAgeEnabled,
    write: (v) => morning().setMorningAutoAgeEnabled(Boolean(v)),
    defaultValue: false,
  },
  {
    id: 'rituals.autoAgeDays',
    pane: 'rituals',
    label: 'Clear after',
    description: 'How long an item can sit past due before it is cleared.',
    control: 'enum',
    dependsOn: 'rituals.autoAge',
    chipPrefix: 'after',
    dbColumn: 'morning_auto_age_days',
    options: [
      { value: '7', label: '7 days' },
      { value: '14', label: '14 days' },
      { value: '30', label: '30 days' },
      { value: '60', label: '60 days' },
      { value: '90', label: '90 days' },
    ],
    keywords: ['age', 'threshold', 'how long', 'days'],
    read: () => String(morning().morningAutoAgeDays),
    write: (v) => morning().setMorningAutoAgeDays(Number(v)),
    defaultValue: '30',
  },
  {
    id: 'rituals.reminders',
    pane: 'notifications',
    label: 'Habit reminders',
    description: 'A nudge at the time you set on each habit.',
    more: 'Set the time on the habit itself. This switch lets any of them through.',
    control: 'switch',
    dbColumn: 'habit_reminders_enabled',
    keywords: ['remind', 'nudge', 'alarm', 'prompt', 'cue', 'notify', 'ping', 'alert'],
    read: () => reminders().remindersEnabled,
    write: (v) => reminders().setRemindersEnabled(Boolean(v)),
    defaultValue: false,
  },
  {
    id: 'rituals.lastCall',
    pane: 'notifications',
    label: 'Last call',
    // Names the mechanism honestly. It is not a second copy of the reminder —
    // a repeat of the same prompt is what people stop reading — it is a
    // different message, once, that says what the day still owes.
    description: "One evening message naming what's open, and its streak.",
    control: 'switch',
    dependsOn: 'rituals.reminders',
    dbColumn: 'habit_last_call_enabled',
    keywords: ['streak', 'evening', 'risk', 'final', 'nudge', 'lose', 'before bed'],
    read: () => reminders().lastCallEnabled,
    write: (v) => reminders().setLastCallEnabled(Boolean(v)),
    defaultValue: false,
  },
  {
    id: 'rituals.lastCallTime',
    pane: 'notifications',
    label: 'Last call at',
    description: 'Late enough to count the day, early enough to act on it.',
    control: 'time',
    dependsOn: 'rituals.lastCall',
    dbColumn: 'habit_last_call_time',
    keywords: ['when', 'hour', 'evening', 'schedule', 'time'],
    read: () => reminders().lastCallTime,
    write: (v) => reminders().setLastCallTime(String(v)),
    defaultValue: '20:30',
  },
  {
    id: 'rituals.stakes',
    pane: 'rituals',
    label: 'Settle the day',
    // Says what it does and what it does NOT do, because the extensions behind
    // it can cost money and "settle" alone does not warn anyone.
    description: "Each night, report yesterday to what you've attached.",
    more: 'A Beeminder goal, a pledge, or a person. Nothing happens until you turn one of those on.',
    control: 'switch',
    dbColumn: 'stakes_enabled',
    keywords: ['stakes', 'settle', 'ledger', 'accountability', 'beeminder', 'pledge', 'consequence', 'money'],
    read: () => reminders().stakesEnabled,
    write: (v) => reminders().setStakesEnabled(Boolean(v)),
    defaultValue: false,
  },
  {
    id: 'rituals.stakesTime',
    pane: 'rituals',
    label: 'Settle at',
    description: 'Settles the day before, once nothing is still in flight.',
    control: 'time',
    dependsOn: 'rituals.stakes',
    dbColumn: 'stakes_settle_time',
    keywords: ['when', 'hour', 'overnight', 'night', 'schedule'],
    read: () => reminders().stakesSettleTime,
    write: (v) => reminders().setStakesSettleTime(String(v)),
    defaultValue: '03:00',
  },
  {
    id: 'rituals.ledger',
    pane: 'rituals',
    label: 'Ledger',
    // The reader for what settling produces, one row below the switch that
    // produces it. The pledge tier's whole claim is that "you owe £30" is
    // backed by rows a person can look at, and a record with no reader is a
    // number the app made up.
    description: 'Every settled day and what it came to. Read-only.',
    more: 'dsul keeps the record; it cannot take payment.',
    control: 'action',
    dependsOn: 'rituals.stakes',
    keywords: ['owe', 'owed', 'debt', 'pledge', 'history', 'record', 'money', 'settled', 'stakes'],
    read: () => 'Open',
    write: (_v, ctx) => ctx.actions?.openLedger(),
    defaultValue: 'Open',
  },
  {
    id: 'rituals.push',
    pane: 'notifications',
    label: 'Push notifications',
    description: 'Let dsul reach this device when a ritual fires.',
    control: 'switch',
    keywords: ['notify', 'alerts', 'phone', 'reminders', 'badge', 'notification'],
    unavailable: (ctx) => {
      if (!ctx.push) return null;
      // Electron passes the feature check, then rejects subscribe(), so the
      // switch would snap back off with nothing said. Point at the devices that
      // can take push instead: reminders reach every subscribed device, and the
      // desktop app is not one of them.
      if (getDesktopBridge())
        return 'not available in the desktop app yet, so turn push on from your phone or browser';
      // iOS gives web push only to the Home Screen app, so in a Safari tab the
      // honest answer is the step that fixes it, not "not supported". Asked
      // first, so a tab is never offered a permission prompt even where it
      // reports push as supported.
      if (isIosBrowserTabHere()) return IOS_TAB_PUSH_COPY;
      if (!ctx.push.isSupported) return 'not supported in this browser';
      if (ctx.push.permissionState === 'denied')
        return 'blocked in your browser settings; allow notifications, then reload';
      return null;
    },
    // Reflects the real PushSubscription, not a stored boolean.
    read: (ctx) => ctx.push?.isSubscribed ?? false,
    write: (v, ctx) => {
      if (!ctx.push) return;
      void (v ? ctx.push.subscribe() : ctx.push.unsubscribe()).catch((err) => {
        console.error('[settings] push toggle failed:', err);
      });
    },
    defaultValue: false,
  },
  {
    id: 'rituals.pushTest',
    pane: 'notifications',
    label: 'Send a test',
    description: 'Sends one notification to every device with push on.',
    more: 'So you can see a reminder will get through.',
    control: 'action',
    // Not under the Push switch: that switch is THIS browser's, and the test
    // goes to every device, so it is as useful from a desk as from the phone.
    keywords: ['test', 'try', 'check', 'notification', 'push', 'working', 'phone'],
    read: () => 'Send',
    write: (_v, ctx) => ctx.actions?.sendTestPush(),
    defaultValue: 'Send',
  },

  /* ── AI (pane id 'beacon') ────────────────────────────────────────────
     The pane is drawn by AIPane (components/settings/ai-pane.tsx), not as flat
     rows: Use AI in dsul, Connection (ModelConnectionPanel) and On this device
     (who answers, custom instructions), each shown or hidden by state
     (lib/ai-pane-state.ts). The two gateway rows keep their beacon.* ids but
     live on Connections, in its OpenClaw section (connections-pane.tsx). Every record below
     stays here so search and `?focus=` reach it, and the pane gives each one
     exactly one anchor in every state (see AI_PANE_RECORD_IDS). The ids are
     permanent, so they kept their `beacon.*` names when the AI lost its own. */
  {
    // "Use AI in dsul": the account's "No AI, thanks" (user_settings.ai_hidden,
    // 060), read from the connection store and written only through setUseAI
    // (lib/no-ai.ts): never a dbColumn (the server writes it, service role),
    // and never chooseNoAI, whose undo strip /settings does not mount.
    // No surface draws it through the generic SettingRow: the pane and search
    // both draw `UseAIRow`, which says "No AI, thanks" while nothing is
    // connected and never shows a modified bar or a reset.
    id: 'beacon.useAi',
    pane: 'beacon',
    label: 'Use AI in dsul',
    control: 'switch',
    description: USE_AI_COPY.on,
    // Never ai, connect, connection, setup, set up or sign: those words find
    // the connection (beacon.apiKey) first, and Sign out.
    keywords: ['no ai', 'turn off', 'hide', 'disable', 'opt out'],
    // Inverted polarity: the account stores ai_hidden; this row says "use AI". On only once the server
    // has said false, so a disabled row never draws a checked (lime) track through disabled:opacity-50.
    read: () => {
      const s = aiConn();
      return s.phase === 'ready' && s.aiHidden === false;
    },
    write: (v) => {
      void setUseAI(v === true);
    },
    defaultValue: true,
    pending: () => aiConn().phase === 'unknown',
    unavailable: () => {
      const s = aiConn();
      if (s.phase === 'error') return USE_AI_CHECK_FAILED;
      if (s.phase === 'ready' && s.aiHidden === null) return USE_AI_NEEDS_UPDATE;
      return null;
    },
  },
  {
    id: 'beacon.provider',
    pane: 'beacon',
    label: 'Who answers in chat',
    description: 'Who answers in Ask on this device. Off keeps it closed.',
    control: 'enum',
    options: [
      { value: 'model', label: 'Your model' },
      { value: 'openclaw', label: 'OpenClaw' },
      { value: 'none', label: 'Off' },
    ],
    keywords: ['ai', 'agent', 'assistant', 'chat', 'llm', 'openclaw', 'beacon', 'provider'],
    // The only user-initiated way to change who answers (lib/chat-target.ts):
    // it deletes nothing, and a raw setter (or a rehydrate) must never stand in
    // for the user's choice.
    read: () => ai().chatTarget,
    write: (v) => chooseChatTarget(v as ChatTarget),
    defaultValue: 'model',
    // Until the server has said what is connected, "Your model" would read as
    // a choice that works.
    pending: () => aiConn().phase === 'unknown',
    unavailable: () => {
      // Off on this device is always undoable: with nothing connected, On this
      // device shows for exactly this reason, so the way back must work.
      if (ai().chatTarget === 'none') return null;
      const caps = getAICapabilities();
      if (!caps.known) return null;
      return caps.modelUsable || caps.openclawUsable ? null : 'Connect a model or OpenClaw first.';
    },
  },
  {
    id: 'beacon.instructions',
    pane: 'beacon',
    label: 'Custom instructions',
    description: 'How you work, for the AI. Kept on this device only.',
    more: 'Added to every message you send from this device.',
    control: 'text',
    textVariant: 'multiline',
    placeholder: 'I plan in two-hour blocks and I’d rather you were blunt…',
    keywords: ['system prompt', 'personality', 'context', 'about me', 'profile', 'memory'],
    read: () => ai().systemPrompt,
    write: (v) => ai().setSystemPrompt(String(v)),
    defaultValue: '',
  },
  {
    id: 'beacon.gatewayUrl',
    pane: 'connections',
    label: 'Gateway URL',
    description: "Lets dsul's server talk to your gateway.",
    more:
      'Then OpenClaw answers in Ask on every device without pairing each browser, and conversations keep their memory between sessions.',
    control: 'text',
    textVariant: 'line',
    placeholder: 'https://gateway.example.ts.net:8787',
    advanced: true,
    keywords: ['gateway', 'openclaw', 'url', 'host', 'tailscale', 'endpoint', 'transport'],
    // No longer gated on who answers: the gateway is how OpenClaw BECOMES
    // something that can answer, so requiring it to be chosen first was a
    // chicken-and-egg.
    unavailable: () =>
      !gateway().available ? 'Needs a database update that has not landed here yet.' : null,
    read: () => gateway().gatewayUrl,
    write: (v) => gateway().setGatewayUrl(String(v)),
    defaultValue: '',
  },
  {
    id: 'beacon.gatewayToken',
    pane: 'connections',
    label: 'Gateway token',
    description: "Full operator access. Stays on dsul's server.",
    more: 'It is never sent back to a browser.',
    control: 'text',
    // Write-only: there is nothing to read back, by design.
    textVariant: 'secret',
    placeholder: () => (gateway().hasToken ? 'Saved. Type to replace' : 'Not set'),
    advanced: true,
    // Not dependsOn: both gateway rows are advanced, so the disclosure already
    // groups them and a second level of hiding is what the redesign removed.
    keywords: ['gateway', 'openclaw', 'token', 'secret', 'credential', 'auth', 'bearer'],
    unavailable: () =>
      !gateway().available ? 'Needs a database update that has not landed here yet.' : null,
    read: () => '',
    write: (v) => gateway().setToken(String(v)),
    defaultValue: '',
  },
  {
    // An INFO row, owned by the Connect-a-model panel: the key is typed into
    // the panel and sealed server-side, and nothing in the browser can read it
    // back. Kept as a record so "api key", "openai" or "claude" in search still
    // finds it, and the hit's "Set up" opens ?focus=beacon.apiKey, which lands
    // on the form (the panel carries data-setting-alias="beacon.apiKey").
    // `read()` answers with a status word from a closed set and NEVER a key,
    // a mask or a last four; tests/unit/settings-manifest.test.ts pins that.
    id: 'beacon.apiKey',
    pane: 'beacon',
    label: 'API key',
    description: 'Stored encrypted on the server. Never shown again.',
    control: 'info',
    // Never 'api key': that is the label, which is indexed already, and the
    // manifest's own rule forbids restating it. The verbs are how people look
    // for the form: "connect" used to land only on "Who answers in chat" and
    // OpenClaw, and "set up" on nothing; 'model' makes the app's own words for
    // it, "Connect a model", land here too. Never 'sign in': the AI pane draws
    // above the account's in the results, so "sign" would put this row over
    // Sign out, and "openrouter" already finds OpenRouter's sign-in.
    keywords: [
      'connect',
      'connection',
      'set up',
      'setup',
      'model',
      'ai',
      'key',
      'token',
      'byok',
      'openai',
      'chatgpt',
      'anthropic',
      'claude',
      'gemini',
      'openrouter',
      'llm',
    ],
    // The Connection pill's words (lib/ai-pane-state.ts), so search and the
    // pane never name one state two ways. `busy` is left out: a check in flight
    // is the pane's moment, not the record's.
    read: () => {
      const conn = aiConn();
      if (conn.phase === 'unknown') return 'Checking…';
      if (conn.phase === 'error') return 'Couldn’t check';
      if (!conn.available) return 'Not available on this server';
      const pill = connectionPill(
        { phase: conn.phase, available: conn.available, model: conn.model, busy: null },
        Date.now()
      );
      if (pill === 'needs_attention') return 'Needs attention';
      if (pill === 'daily_limit') return 'Daily limit';
      if (pill !== 'working' || !conn.model) return 'Not set up';
      const label = PROVIDER_META[conn.model.provider].label;
      return conn.model.authMethod === 'oauth' ? `Signed in (${label})` : `Saved (${label})`;
    },
    write: () => {},
    defaultValue: '',
  },
  {
    // Panel-owned too: the picker lives in the panel (components/settings/
    // model-picker.tsx), anchored by data-setting-alias="beacon.model".
    id: 'beacon.model',
    pane: 'beacon',
    label: 'Model',
    description: 'Answers in Ask and drafts your plans.',
    control: 'info',
    keywords: ['gpt', 'claude', 'gemini', 'llama', 'engine', 'free', 'model picker'],
    // The model's name, as the picker's chip shows it ("GPT-4o mini"), never a raw id.
    read: () => {
      const model = aiConn().model;
      return model?.model ? modelName(model.provider, model.model, model.modelLabel).name : 'None';
    },
    write: () => {},
    defaultValue: '',
  },

  /* ── Keyboard ─────────────────────────────────────────────────────────────
     Generated, one record per binding — see SHORTCUT_RECORDS below. The pane
     used to hold a single `action` row whose whole job was to open a modal,
     which meant the bindings themselves were unsearchable, undeep-linkable and
     visible only from inside a dialog. */
  ...SHORTCUT_RECORDS,

  /* ── Make ───────────────────────────────────────────────────────────────
     The pane's list is MakePane (components/settings/make-pane.tsx), drawn
     above this one row. The row is what search finds the pane by. */
  {
    id: 'make.allOff',
    pane: 'make',
    label: 'Turn all mods off',
    description: 'Turns off every recipe and mod you made, everywhere.',
    control: 'action',
    keywords: [
      'mods',
      'mod',
      'recipes',
      'recipe',
      'make',
      'automation',
      'workflow',
      'script',
      'plugin',
      'disable',
      'off',
      'safe mode',
      'custom',
    ],
    unavailable: () => (mods().available ? null : 'Needs a database update that has not landed here yet.'),
    read: () => 'Turn off',
    write: (_v, ctx) => {
      if (ctx.userId) void mods().turnAllOff(ctx.userId);
    },
    defaultValue: 'Turn off',
  },

  /* ── dsul ───────────────────────────────────────────────────────────── */
  {
    id: 'dsul.tour',
    pane: 'dsul',
    label: 'Replay the tour',
    description: 'Walks you through dsul again, on the planner.',
    control: 'action',
    keywords: ['onboarding', 'tutorial', 'walkthrough', 'intro', 'guide'],
    read: () => 'Replay',
    write: (_v, ctx) => ctx.actions?.replayTour(),
    defaultValue: 'Replay',
  },
  {
    id: 'dsul.feedback',
    pane: 'dsul',
    label: 'Send feedback',
    description: 'Goes straight to the person who can fix it.',
    control: 'action',
    keywords: ['bug', 'report', 'issue', 'broken', 'support', 'feedback'],
    read: () => 'Write',
    write: (_v, ctx) => ctx.actions?.openBugReport(),
    defaultValue: 'Write',
  },
  {
    // The marketing page (lib/marketing-site.ts). dsul.app shows it to
    // everyone, signed in or not, and this row is the way there on a phone,
    // where the help menu's "What's new" is not drawn. No "account" or "sign"
    // in the keywords: those find Sign out and Delete account first.
    id: 'dsul.site',
    pane: 'dsul',
    label: 'dsul.app',
    description: 'The website, with what’s new.',
    control: 'action',
    keywords: ['website', 'web site', 'homepage', 'home page', 'changelog', 'what’s new', "what's new", 'whats new', 'news', 'updates', 'release notes', 'about'],
    read: () => 'Open',
    write: (_v, ctx) => ctx.actions?.openSite(),
    defaultValue: 'Open',
  },
  {
    id: 'dsul.signOut',
    pane: 'dsul',
    label: 'Sign out',
    control: 'action',
    keywords: ['log out', 'logout', 'account', 'leave', 'switch account'],
    read: () => 'Sign out',
    write: (_v, ctx) => ctx.actions?.signOut(),
    defaultValue: 'Sign out',
  },
  {
    // memory/plans/account-deletion.md. The dialog says what goes and what
    // dsul can't delete for the person, and asks them to type DELETE.
    id: 'dsul.deleteAccount',
    pane: 'dsul',
    label: 'Delete account',
    description: 'Deletes your account and everything in it, for good.',
    more: 'On every device. It cannot be undone.',
    control: 'action',
    // Not 'delete account': that is the label, which search already reads.
    keywords: ['remove account', 'close account', 'erase', 'gdpr'],
    read: () => 'Delete…',
    write: (_v, ctx) => ctx.actions?.deleteAccount(),
    defaultValue: 'Delete…',
  },

  /* ── Extensions ───────────────────────────────────────────────────────── */
  // One switch per manifest entry in lib/extension-registry.ts, each in the
  // extension's OWN pane (see EXTENSION_PANES) rather than in a shared list.
  // Persistence is the user_extensions table (migration 026), NOT a
  // user_settings column — per-extension columns are the missing-column reset
  // footgun. No dbColumn, so data-setting falls back to the record id.
  //
  // These two are hand-written where the channels and stakes below are
  // generated, and they stay that way: their ids predate the slug convention
  // (`extensions.habitHeatmap`, not `extensions.habit-heatmap`) and an id is a
  // permanent deep link. `pane` is derived from the slug all the same, so the
  // pane and the catalog entry cannot drift apart.
  //
  // Goals and the Organize console are hand-written for a different reason than
  // the two below: they have no ChannelSettingsSpec, because they are not
  // channels — there is nothing to credential and nothing to configure. One
  // switch each is the whole surface, which is exactly what the extension index
  // renders a row from.
  {
    id: 'extensions.goals',
    pane: extensionPaneId(EXT_GOALS),
    label: 'Goals',
    description:
      'Long-term goals with milestones and check-ins, a Goal filter and a Goal grouping. Switching it off hides the goal layer and keeps every goal, every item and every membership.',
    control: 'switch',
    keywords: ['goal', 'milestone', 'check-in', 'checkin', 'ambition', 'target', 'long term'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().isEnabled(EXT_GOALS),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_GOALS, Boolean(v));
    },
    defaultValue: false,
  },
  {
    id: 'extensions.organize',
    pane: extensionPaneId(EXT_ORGANIZE),
    label: 'Organize console',
    description:
      'The console for routines, seasons, projects, item types, habit groups and recently deleted. Switching it off closes the console; nothing in it is deleted.',
    control: 'switch',
    keywords: ['organize', 'organise', 'console', 'manage', 'containers', 'trash', 'bulk'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().isEnabled(EXT_ORGANIZE),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_ORGANIZE, Boolean(v));
    },
    // ON by default (see extension-registry). Must track the manifest default, or
    // a fresh account draws the "modified" bar and a per-row reset would write
    // OFF into the user's row — isModified is read() !== defaultValue.
    defaultValue: true,
  },
  {
    id: 'extensions.doStuff',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'Do stuff',
    description:
      'Sort the braindump into lanes and do the first thing. Off hides the key and the lanes; every size you set is kept.',
    control: 'switch',
    keywords: ['size', 'quick', 'errand', 'braindump', 'lanes', 'make it so', 'momentum', 'focus'],
    unavailable: extUnavailable,
    // Defaults ON, so extPending matters for the reason the Streaks row gives.
    pending: extPending,
    read: () => ext().isEnabled(EXT_DO_STUFF),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_DO_STUFF, Boolean(v));
    },
    defaultValue: true,
  },
  {
    // Background prep (lib/background-prep.ts). Off by default: it spends the
    // person's own model or agent, and the extension rule says nothing that
    // costs money starts on.
    id: 'extensions.doStuff.background',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'Get things ready in the background',
    description: "Drafts what you've put off. Never sends, books or buys.",
    more: 'Your AI works while dsul is open, so things are ready when you look. Up to 20 a day.',
    control: 'switch',
    dependsOn: 'extensions.doStuff',
    keywords: ['prep', 'prepare', 'draft', 'background', 'ready', 'ai', 'agent', 'openclaw'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().configs[EXT_DO_STUFF]?.[BACKGROUND_PREP_KEY] === true,
    write: (v, ctx) => {
      if (ctx.userId) ext().setConfigValue(ctx.userId, EXT_DO_STUFF, BACKGROUND_PREP_KEY, Boolean(v));
    },
    defaultValue: false,
  },
  {
    // Research (lib/ai-research.ts). Off by default for the same reason: each
    // search is billed on the person's key.
    id: 'extensions.doStuff.research',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'Let your AI look things up',
    description: 'Your AI may search the web. Each search costs a little.',
    more:
      'It looks for booking pages, open times, prices and forms, and gives you the links. Searches are billed on your own AI account.',
    control: 'switch',
    dependsOn: 'extensions.doStuff',
    keywords: ['research', 'search', 'web', 'browse', 'links', 'appointments', 'shopping', 'forms'],
    unavailable: () => {
      const gate = extUnavailable();
      if (gate) return gate;
      const provider = aiConn().model?.provider;
      return provider && !researchSupported(provider)
        ? "Your AI's provider can't search the web from dsul. Anthropic, OpenAI and OpenRouter can."
        : null;
    },
    pending: extPending,
    read: () => researchOn(ext().configs[EXT_DO_STUFF]),
    write: (v, ctx) => {
      if (ctx.userId) ext().setConfigValue(ctx.userId, EXT_DO_STUFF, RESEARCH_KEY, Boolean(v));
    },
    defaultValue: false,
  },
  {
    id: 'extensions.doStuff.worker',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'Who gets them ready',
    description: 'Your AI, or an agent that gets it ready and reports back.',
    more:
      'Your AI writes drafts, steps and questions. An agent gets the item to get ready only. Hand off to… on an item still gives it the whole job.',
    control: 'enum',
    dependsOn: 'extensions.doStuff.background',
    options: [
      { value: 'model', label: 'Your AI' },
      { value: 'agent', label: 'Your agent' },
    ],
    keywords: ['openclaw', 'agent', 'mcp', 'model', 'who'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => backgroundPrepWorker(ext().configs[EXT_DO_STUFF]),
    write: (v, ctx) => {
      if (ctx.userId) ext().setConfigValue(ctx.userId, EXT_DO_STUFF, BACKGROUND_WORKER_KEY, v === 'agent' ? 'agent' : 'model');
    },
    defaultValue: 'model',
  },
  {
    // How you write (lib/writing-style.ts). Off by default: each lesson is a
    // call on the person's own model. The card asks once (lib/learn-style.ts).
    id: 'extensions.doStuff.learnStyle',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'Learn how you write',
    description: 'Your AI notes how you change its drafts.',
    more: 'So the next one needs less changing. Your edits are never kept, only the note below.',
    control: 'switch',
    dependsOn: 'extensions.doStuff',
    keywords: ['style', 'voice', 'tone', 'writing', 'learn', 'drafts', 'sign off', 'emails'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => learnStyleOn(ext().configs[EXT_DO_STUFF]),
    write: (v, ctx) => {
      if (ctx.userId) ext().setConfigValue(ctx.userId, EXT_DO_STUFF, LEARN_STYLE_KEY, Boolean(v));
    },
    defaultValue: false,
  },
  {
    id: 'extensions.doStuff.style',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'How you write',
    description: 'Your AI follows this when it writes. Change or clear it.',
    control: 'text',
    textVariant: 'multiline',
    placeholder: 'Short and warm. Opens with "Hi" and the name. Signs off "Thanks, K".',
    dependsOn: 'extensions.doStuff',
    keywords: ['style', 'voice', 'tone', 'writing', 'sign off', 'how i write'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => writingStyleOf(ext().configs[EXT_DO_STUFF]),
    write: (v, ctx) => {
      if (ctx.userId) ext().setConfigValue(ctx.userId, EXT_DO_STUFF, WRITING_STYLE_KEY, String(v).trim());
    },
    defaultValue: '',
  },
  {
    id: 'extensions.doStuff.knows',
    pane: extensionPaneId(EXT_DO_STUFF),
    label: 'What your AI knows',
    description: 'What you told your AI to remember, a line each.',
    more: 'It reads them before it gets anything ready. Change or delete any line.',
    control: 'text',
    textVariant: 'multiline',
    placeholder: "Who's Sammy? My dog\nWe moved to Portland in September",
    dependsOn: 'extensions.doStuff',
    keywords: ['remember', 'memory', 'knows', 'facts', 'context', 'about me', 'what the ai knows'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => aiKnowsOf(ext().configs[EXT_DO_STUFF]),
    write: (v, ctx) => {
      if (ctx.userId) ext().setConfigValue(ctx.userId, EXT_DO_STUFF, AI_KNOWS_KEY, String(v).trim().slice(0, MAX_KNOWS_CHARS));
    },
    defaultValue: '',
  },
  {
    id: 'extensions.streaks',
    pane: extensionPaneId(EXT_STREAKS),
    label: 'Streaks',
    description:
      'Flame badges and streak counts across the app. Off hides them everywhere; nothing stops counting, and reminders and stakes still read your streak.',
    control: 'switch',
    keywords: ['streak', 'flame', 'fire', 'chain', 'consecutive', 'momentum', 'habits'],
    unavailable: extUnavailable,
    // Off by default since 2026-10-10 (a chain on screen can read as guilt), so
    // the default here follows the registry's: anything else marks an untouched
    // account as changed, and Reset would turn the flames on.
    pending: extPending,
    read: () => ext().isEnabled(EXT_STREAKS),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_STREAKS, Boolean(v));
    },
    defaultValue: false,
  },
  {
    id: 'extensions.habitHeatmap',
    pane: extensionPaneId(EXT_HABIT_HEATMAP),
    label: 'Habit heatmap',
    description: 'A six-month completion grid in the item panel, for anything with a streak.',
    control: 'switch',
    keywords: ['heatmap', 'history', 'streak', 'grid', 'completion', 'habits'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().isEnabled(EXT_HABIT_HEATMAP),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_HABIT_HEATMAP, Boolean(v));
    },
    defaultValue: false,
  },
  {
    id: 'extensions.x-effect',
    pane: extensionPaneId(EXT_X_EFFECT),
    label: 'X effect',
    description:
      'A 49-day card in each habit’s panel that gets an X every day you do it. Missed days stay blank and a card never resets.',
    control: 'switch',
    keywords: ['xeffect', 'card', '49 days', 'seven weeks', 'cross off', 'grid', 'habits'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().isEnabled(EXT_X_EFFECT),
    write: (v, ctx) => {
      if (!ctx.userId) return;
      ext().setEnabled(ctx.userId, EXT_X_EFFECT, Boolean(v));
      // The first turn-on is when cards begin (lib/x-effect.ts). Never moved
      // after that, so switching it off and on again keeps every card.
      if (v) stampXEffectSince(ctx.userId);
    },
    defaultValue: false,
  },
  {
    id: 'extensions.confetti',
    pane: extensionPaneId(EXT_COMPLETION_CONFETTI),
    label: 'Completion confetti',
    description: 'A small burst when you complete something. Purely celebratory.',
    control: 'switch',
    keywords: ['celebrate', 'party', 'fun', 'burst', 'reward', 'dopamine'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().isEnabled(EXT_COMPLETION_CONFETTI),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_COMPLETION_CONFETTI, Boolean(v));
    },
    defaultValue: false,
  },
  {
    id: 'extensions.sounds',
    pane: extensionPaneId(EXT_SOUNDS),
    label: 'Sounds',
    // The pack, the switches and the volume are the console under this row
    // (components/settings/sounds-console.tsx), where each can be heard.
    description: 'Small sounds when you tick, add, move things and when the AI answers. Pick a pack and try it below.',
    control: 'switch',
    keywords: ['sound', 'audio', 'sfx', 'click', 'chime', 'volume', 'pack', 'noise', 'mute'],
    unavailable: extUnavailable,
    pending: extPending,
    read: () => ext().isEnabled(EXT_SOUNDS),
    write: (v, ctx) => {
      if (ctx.userId) ext().setEnabled(ctx.userId, EXT_SOUNDS, Boolean(v));
    },
    defaultValue: false,
  },

  // The delivery channels and their fields — see channelRecords().
  ...channelRecords(),
];

/**
 * Configuration that deliberately does NOT live in settings, indexed so search
 * can still answer for it.
 *
 * This is what keeps the rail small. The next class of configuration earns a
 * destination record and a manager surface rather than a new pane — the budget
 * is a mechanism, not a promise someone has to keep defending. (Extensions
 * spent the budget once, deliberately: its rows are durable opt-in switches
 * with no manager surface to point a destination at. It has since grown a
 * level BELOW itself, one pane per extension — which costs the rail nothing,
 * because the rail still shows one Extensions entry and always will.)
 */
export interface DestinationRecord {
  id: string;
  label: string;
  /** Where it actually lives, shown on the result row. */
  where: string;
  keywords: string[];
  /**
   * Dispatched on click. The page supplies the implementation.
   *
   * `manage-categories` and `manage-collections` collapsed into one `organize`
   * when the two dialogs became one console — the split was never about what
   * the user wanted, only about which dialog happened to own the row.
   */
  action: 'organize' | 'openclaw-docs' | 'ledger';
  /** For `organize`: which section to land on. */
  section?: string;
}

export const DESTINATIONS: DestinationRecord[] = [
  {
    id: 'dest.projects',
    label: 'Projects',
    // Names the real surface. "Planner" was true of a dialog reachable from two
    // unrelated places; these five now live in one console with a name.
    where: 'Organize',
    // ONE DESTINATION since migration 039. `dest.groups` pointed at a
    // 'groups' console section that no longer exists — and a destination
    // naming a dead section does not fail, it falls through `sectionMeta` to
    // the FIRST section, so searching "habit group" would have opened Routines.
    // Its keywords are folded in here so the search still answers, which is the
    // whole point of a destination record.
    keywords: [
      'project', 'folder', 'colour', 'color', 'container', 'manage',
      'group', 'habit', 'category', 'wellness', 'work',
    ],
    action: 'organize',
    section: 'projects',
  },
  {
    id: 'dest.types',
    label: 'Item types',
    where: 'Organize',
    keywords: ['custom type', 'registry', 'task type', 'habit type', 'kind'],
    action: 'organize',
    section: 'types',
  },
  {
    id: 'dest.routines',
    label: 'Routines',
    where: 'Organize',
    keywords: ['routine', 'recurring', 'template', 'stack'],
    action: 'organize',
    section: 'routines',
  },
  {
    id: 'dest.seasons',
    label: 'Seasons',
    where: 'Organize',
    keywords: ['season', 'program', 'plan', 'course', 'block'],
    action: 'organize',
    section: 'seasons',
  },
  {
    id: 'dest.goals',
    label: 'Goals',
    where: 'Organize',
    // The nouns someone reaches for when the thing they want is long-horizon:
    // the container's own word, the two roles it grants, and the shapes people
    // describe them as before they know the feature exists.
    keywords: ['goal', 'milestone', 'check-in', 'checkin', 'ambition', 'target', 'long term'],
    action: 'organize',
    section: 'goals',
  },
  {
    id: 'dest.trash',
    label: 'Recently deleted',
    where: 'Organize',
    // Labelled by what someone in trouble would type, which is rarely "trash".
    // The other five records name a thing you are looking for; this one is
    // searched from a different emotional place and needs the vocabulary of
    // that moment — "restore", "undelete", "recover", "gone".
    keywords: ['trash', 'deleted', 'restore', 'undelete', 'recover', 'bin', 'gone', 'lost'],
    action: 'organize',
    section: 'trash',
  },
  {
    id: 'dest.openclaw',
    label: 'Connect OpenClaw',
    // Pairing is a CLI device-code flow, so the guide is where it starts:
    // /connect without a code is a dead end.
    where: '/docs/openclaw',
    keywords: ['openclaw', 'agent', 'connect', 'pair', 'device', 'cli'],
    action: 'openclaw-docs',
  },
  {
    id: 'dest.ledger',
    label: 'Ledger',
    where: '/ledger',
    // "How much do I owe" is what someone types, and none of those words are in
    // the label. The stake settings are a few rows away in Extensions, so this
    // record's whole job is catching the search that is about the NUMBER rather
    // than about configuring anything.
    keywords: ['owe', 'owed', 'debt', 'pledge', 'stake', 'money', 'charity', 'history', 'record', 'settled'],
    action: 'ledger',
  },
];

/**
 * Records the Connect-a-model panel draws itself, so the AI pane's flat row
 * list leaves them out (settings-shell). They stay in SETTINGS so search finds
 * them, and `?focus=` (which a hit's "Set up" opens) lands on the panel's
 * `data-setting-alias` anchors.
 */
export const CONNECT_PANEL_RECORD_IDS: ReadonlySet<string> = new Set(['beacon.apiKey', 'beacon.model']);

/**
 * Every record the AI pane (components/settings/ai-pane.tsx) draws or
 * anchors itself, so the shell draws no flat rows and no Advanced fold there.
 * They stay in SETTINGS, so search finds them, and the pane gives each one
 * exactly one anchor in every state for `?focus=`. CONNECT_PANEL_RECORD_IDS,
 * beside it, means only "search shows Set up".
 */
export const AI_PANE_RECORD_IDS: ReadonlySet<string> = new Set(AI_PANE_IDS);

/**
 * Records the Look pane's picker (components/settings/look-picker.tsx) draws as
 * previews, swatches, dots and floor plans, so the pane's flat row list leaves
 * them out (settings-shell). Same contract as CONNECT_PANEL_RECORD_IDS: they
 * stay in SETTINGS, so search draws each as an ordinary row, and the picker
 * gives each one `data-setting-row` anchor for `?focus=`.
 */
export const LOOK_PICKER_RECORD_IDS: ReadonlySet<string> = new Set([
  'look.theme',
  'look.lightTheme',
  'look.darkTheme',
  'look.palette',
  'look.layout',
  'look.layoutStyle',
]);

/**
 * Picks a layout FAMILY. Picking the family you are already in keeps the style
 * you chose, so re-tapping Notepad never drops Retro. Changes the layout only,
 * never a colour. True when something changed.
 */
export function pickLayoutFamily(v: string | boolean, ctx: SettingCtx): boolean {
  if (!isLayoutTheme(v)) return false;
  if (layoutDef(look().layout).family === v) return false;
  look().setLayout(v);
  if (ctx.userId) saveSettings(ctx.userId, { layout: v });
  return true;
}

/**
 * Writes a Look's picks: the layout, and each theme given that differs from
 * the store's, as one settings patch. The mode is left alone, so following
 * the device keeps following it. Shared by built-in and user Looks.
 */
function applyPicks(picks: { layout: LayoutTheme; light?: LightPick; dark?: DarkPick }, ctx: SettingCtx): void {
  const { layout, light, dark } = picks;
  look().setLayout(layout);
  if (light && look().light !== light) look().setLight(light, { eased: true });
  if (dark && look().dark !== dark) look().setDark(dark, { eased: true });
  if (ctx.userId) {
    saveSettings(ctx.userId, {
      layout,
      ...(light && { theme_light: light }),
      ...(dark && { theme_dark: dark }),
    });
  }
}

/**
 * Applies a Look (lib/looks.ts): its exact layout, style included, and the
 * theme for each mode it pairs with, as one settings patch. The mode is left
 * alone, so following the device keeps following it.
 */
export function applyLook(preset: LookPreset, ctx: SettingCtx): void {
  applyPicks(lookChanges(preset), ctx);
}

/**
 * Applies one of your own Looks (lib/user-looks.ts): all three parts, each
 * theme by its pick (userLookChanges), so one of yours that is off is saved
 * as itself and shows the default until it is on again, and a side already
 * holding that pick is left as it is. On a phone the layout is written too
 * (it is the account's) and only the colours show there. Nothing in safe mode.
 */
export function applyUserLook(look: UserLook, ctx: SettingCtx): void {
  if (useModsStore.getState().safeMode) return;
  applyPicks(userLookChanges(look), ctx);
}

/* ---------------------------------------------------------------- lookups */

export function settingById(id: string): SettingRecord | undefined {
  return SETTINGS.find((s) => s.id === id);
}

export function settingsForPane(pane: PaneId): SettingRecord[] {
  return SETTINGS.filter((s) => s.pane === pane);
}

export function paneById(id: string): SettingsPane | undefined {
  return ALL_PANES.find((p) => p.id === id);
}

/**
 * The route's gate, and the reason ExtensionPaneId can afford to be an open
 * template literal type: `extensions/beeminder` is a pane because the catalog
 * has that slug, and `extensions/anything-else` is not a pane at all.
 */
export function isPaneId(value: string): value is PaneId {
  return ALL_PANES.some((p) => p.id === value);
}

/**
 * A pane's user-facing path, where it differs from its id: the AI pane's id
 * stays 'beacon' (the route every old link and the `beacon.*` records name,
 * permanent), but the address bar says what the rail says. Never in PANES or
 * ALL_PANES: an alias is a second way to the same pane, not a pane, so the
 * rail, search and every pane lookup still see one AI pane.
 */
export const PANE_ALIASES: Readonly<Record<string, RootPaneId>> = Object.freeze({
  ai: 'beacon',
  account: 'dsul',
  // The phone draws this one as a page of its own (components/settings/phone-settings.tsx).
  help: 'dsul',
});

/** The other direction: the path a pane is linked by. Only the panes with an alias are here. */
export const PANE_PATHS: Readonly<Partial<Record<PaneId, string>>> = Object.freeze({ beacon: 'ai', dsul: 'account' });

/**
 * The pane a `/settings/<path>` names: its id, or the pane its alias stands
 * for (`ai` → 'beacon'). Null for anything else. Own keys only, so a path of
 * `constructor` is no pane.
 */
export function resolvePaneSlug(path: string | undefined): PaneId | null {
  if (!path) return null;
  if (isPaneId(path)) return path;
  return Object.hasOwn(PANE_ALIASES, path) ? PANE_ALIASES[path] : null;
}

/**
 * Where the app links a pane: `/settings/ai` for the AI pane, `/settings/<id>`
 * for every other. Every href and push the settings surface builds goes
 * through here, so the address bar never shows "beacon" for a link dsul made
 * (`/settings/beacon` itself keeps working).
 */
export function paneHref(id: PaneId): string {
  return `/settings/${PANE_PATHS[id] ?? id}`;
}

/** The value as the user sees it — chip copy, and what search echoes back. */
export function displayValue(record: SettingRecord, value: string | boolean): string {
  if (record.display) return record.display(value);
  if (record.control === 'switch') return value ? 'On' : 'Off';
  return labelFor(record.options, value);
}

/** Every value label, for the index. "Sunday" must find Week starts on. */
export function valueLabels(record: SettingRecord): string[] {
  return (record.options ?? []).map((o) => o.label);
}

export function isModified(record: SettingRecord, ctx: SettingCtx): boolean {
  // Actions and read-only info rows have no default to differ from.
  if (record.control === 'action' || record.control === 'info') return false;
  try {
    return record.read(ctx) !== record.defaultValue;
  } catch {
    return false;
  }
}
