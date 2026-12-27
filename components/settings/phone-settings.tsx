'use client';

import { useId, useSyncExternalStore, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import {
  Bell,
  Cable,
  ChevronRight,
  CircleHelp,
  Contrast,
  Globe,
  LogOut,
  MessageSquare,
  Palmtree,
  Play,
  SlidersHorizontal,
  Sunrise,
  Trash2,
} from 'lucide-react';

import { SHEET_ROW_CLASS, SheetGroup } from '@/components/mobile/sheet-parts';
import { RelayField } from '@/components/primitives/relay-field';
import { Switch } from '@/components/ui/switch';
import { TimeField } from '@/components/ui/time-picker';
import { AIPaneMark } from './ai-pane';
import { themeScope } from './look-mini';
import { PendingControl } from './setting-row';
import { SettingsLink } from './settings-link';
import { SettingTray } from './setting-tray';

import { displayValue, paneHref, settingById, type SettingCtx, type SettingRecord } from '@/lib/settings/manifest';
import { isShown } from '@/lib/settings/groups';
import {
  DARK_LOOKS,
  LIGHT_LOOKS,
  resolveDarkPick,
  resolveLightPick,
  type DarkPick,
  type LightPick,
} from '@/lib/theme-looks';
import { useLookStore } from '@/lib/look-store';
import { usePaletteStore } from '@/lib/palette-store';
import { usePlannerStore } from '@/lib/planner-store';
import { useSessionUserStore } from '@/lib/session-user-store';
import { useAICapabilities, useAIConnectionStore } from '@/lib/ai-connection-store';
import { openClawStatus } from '@/lib/ai-pane-state';
import { useAwayStore } from '@/lib/away-store';
import { activeTrip, openVacationCard } from '@/lib/away-actions';
import { shortAwayDay } from '@/lib/away-dates';
import { toDateStr } from '@/lib/recurrence';
import { RELAY } from '@/lib/relay-config';
import { openSetup } from '@/lib/open-chat';
import { formatClock } from '@/lib/time-text';
import { IOS_TAB_REMINDERS_NOTE, isIosBrowserTabHere } from '@/lib/reminders/reach';
import { cn } from '@/lib/utils';

/**
 * The phone's Settings (Kirby's pick "A. Short list", 2026-12-27): one screen
 * of rows at the bare /settings, each saying how it is set now and opening a
 * page with room for the choice. The avatar key opens it, in the sheet that
 * holds its bar and scrolls it (settings-sheet.tsx).
 *
 * The pages are the panes' own addresses (/settings/look, /notifications,
 * /day, /account) drawn for the phone, plus Help at /settings/help, an alias
 * of Account, which holds the same rows on the computer. AI and Connections
 * are the full panes. A `?focus=` link opens the full pane on a phone too,
 * since only it has every row (app/settings/[[...pane]]/page.tsx).
 *
 * Not a fork of settings: every control here reads and writes the manifest's
 * own record (lib/settings/manifest.ts), so a change here is the same change
 * the full pane makes.
 */
export function PhoneSettings({ ctx }: { ctx: SettingCtx }) {
  const value = (id: string) => displayValue(settingById(id)!, settingById(id)!.read(ctx));
  const time12 = settingById('day.timeFormat')!.read(ctx) !== '24h';
  const remind = Boolean(settingById('rituals.reminders')!.read(ctx));
  const lastCall = remind && Boolean(settingById('rituals.lastCall')!.read(ctx));
  const at = formatClock(String(settingById('rituals.lastCallTime')!.read(ctx)), time12 ? '12h' : '24h');
  return (
    <PhonePane testId="phone-settings">
      <AccountRow />
      <SheetGroup>
        <LookRow ctx={ctx} />
        <Row
          icon={Bell}
          label="Reminders"
          value={!remind ? 'Off' : lastCall ? `On, last call ${at}` : 'On'}
          href={paneHref('notifications')}
          testId="phone-settings-reminders"
        />
        <Row
          icon={Sunrise}
          label="Your day"
          value={`${value('day.weekStart').slice(0, 3)}, ${value('day.timeFormat')}`}
          href={paneHref('day')}
          testId="phone-settings-day"
        />
        <VacationRow />
      </SheetGroup>
      <SheetGroup>
        <AIRow />
        <ConnectionsRow />
      </SheetGroup>
      <SheetGroup>
        <Row icon={CircleHelp} label="Help and feedback" href="/settings/help" testId="phone-settings-help" />
      </SheetGroup>
    </PhonePane>
  );
}

/** The phone's own page for an address, and its name in the bar. Null: the full pane. */
export function phoneSettingsPage(path: string | undefined): { title: string; Page: ComponentType<{ ctx: SettingCtx }> } | null {
  switch (path) {
    case 'look':
      return { title: 'Look', Page: PhoneLook };
    case 'notifications':
      return { title: 'Reminders', Page: PhoneReminders };
    case 'day':
      return { title: 'Your day', Page: PhoneDay };
    case 'account':
    case 'dsul':
      return { title: 'Account', Page: PhoneAccount };
    case 'help':
      return { title: 'Help', Page: PhoneHelp };
    default:
      return null;
  }
}

function PhonePane({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <main
      data-testid={testId}
      className="mx-auto flex max-w-[480px] flex-col gap-3.5 px-4 pt-1 pb-[max(2rem,env(safe-area-inset-bottom))]"
    >
      {children}
    </main>
  );
}

/**
 * The relay field behind the header and your row, under heavy frost (bg 70%,
 * blur 11), masked out by the first group (app/globals.css, .m-settings-glow).
 */
export function SettingsGlow() {
  const animationsEnabled = usePlannerStore((s) => s.animationsEnabled);
  if (!RELAY.dock) return null;
  return (
    <div aria-hidden data-testid="phone-settings-glow" className="m-settings-glow pointer-events-none absolute inset-x-0 top-0 -z-10 overflow-hidden">
      <RelayField
        className="absolute inset-0"
        lightPalette="night"
        focalY={-0.1}
        pitch={20}
        period={7}
        idleIntensity={0.7}
        idleIntensityLight={0.85}
        maxFps={20}
        still={!animationsEnabled}
      />
      <span className="m-settings-glow-frost absolute inset-0" />
    </div>
  );
}

type RowIcon = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number | string }>;

/** A row that goes somewhere (href) or does something (onClick). */
function Row({
  icon: Icon,
  label,
  value,
  href,
  onClick,
  testId,
  danger = false,
  trail,
}: {
  icon?: RowIcon;
  label: ReactNode;
  value?: string;
  href?: string;
  onClick?: () => void;
  testId: string;
  danger?: boolean;
  /** Drawn between the value and the chevron. */
  trail?: ReactNode;
}) {
  const cls = cn(SHEET_ROW_CLASS, danger && 'text-destructive');
  const body = (
    <>
      {Icon && <Icon className={cn('size-[18px] shrink-0', !danger && 'text-muted-foreground')} strokeWidth={1.75} aria-hidden />}
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-[14px] text-muted-foreground">{value}</span>
      {trail}
      {href && <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" strokeWidth={1.75} aria-hidden />}
    </>
  );
  return href ? (
    <SettingsLink href={href} data-testid={testId} className={cls}>
      {body}
    </SettingsLink>
  ) : (
    <button type="button" data-testid={testId} onClick={onClick} className={cls}>
      {body}
    </button>
  );
}

/** A quiet line under a card. */
function Note({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p data-testid={testId} className="-mt-1.5 px-3.5 text-[13px] leading-snug text-muted-foreground">
      {children}
    </p>
  );
}

/* ── The list's own rows ───────────────────────────────────────────────── */

function initialsOf(name: string): string {
  return (
    name
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '·'
  );
}

/** You: your picture or initials, your name and email, and the way to your account. */
function AccountRow() {
  const user = useSessionUserStore((s) => s.user);
  return (
    <SheetGroup>
      <SettingsLink href={paneHref('dsul')} data-testid="phone-settings-account" className={cn(SHEET_ROW_CLASS, 'min-h-[62px] py-2')}>
        {user?.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the provider's avatar URL, as the user menu draws it
          <img src={user.avatarUrl} alt="" className="size-10 shrink-0 rounded-[12px] object-cover" />
        ) : (
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-secondary text-[13px] font-semibold">
            {initialsOf(user?.displayName ?? user?.email ?? '')}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{user?.displayName ?? user?.email ?? 'You'}</span>
          {user?.email && user.displayName && <span className="truncate text-[13px] text-muted-foreground">{user.email}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" strokeWidth={1.75} aria-hidden />
      </SettingsLink>
    </SheetGroup>
  );
}

/** Look: Auto, or the theme that shows, with a chip of its ground and accent. */
function LookRow({ ctx }: { ctx: SettingCtx }) {
  const look = usePhoneLook(ctx);
  const shown = look.tiles.find((t) => t.mode === look.showing && t.value === look.current[t.mode]);
  return (
    <Row
      icon={Contrast}
      label="Look"
      value={look.following ? 'Auto' : (shown?.label ?? 'Your own')}
      href={paneHref('look')}
      testId="phone-settings-look"
      trail={
        <span
          aria-hidden
          {...themeScope(look.showing, look.picks)}
          className={cn(look.showing === 'dark' && 'dark', 'grid h-[22px] w-[30px] shrink-0 place-items-center rounded-[7px] border border-border bg-background')}
        >
          <span className="size-[9px] rounded-[3px] bg-primary" />
        </span>
      }
    />
  );
}

/**
 * Vacation: what the user menu's item says ("Until Tue"), and the same card.
 * The card lives on the planner, so the tap arms it there and goes home, where
 * it opens (ui-store survives the navigation). Hidden until trips have
 * loaded, and for good when migration 071 is missing.
 */
function VacationRow() {
  const router = useRouter();
  const available = useAwayStore((s) => s.available);
  const periods = useAwayStore((s) => s.periods);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  if (!available) return null;
  const todayStr = toDateStr(new Date(), userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const trip = activeTrip(periods, todayStr);
  const value = !trip
    ? 'Off'
    : trip.startsOn > todayStr
      ? `From ${shortAwayDay(trip.startsOn, todayStr)}`
      : trip.endsOn
        ? `Until ${shortAwayDay(trip.endsOn, todayStr)}`
        : 'On';
  return (
    <Row
      icon={Palmtree}
      label="Vacation"
      value={value}
      testId="phone-settings-vacation"
      trail={<ChevronRight className="size-4 shrink-0 text-muted-foreground/70" strokeWidth={1.75} aria-hidden />}
      onClick={() => {
        openVacationCard();
        router.push('/');
      }}
    />
  );
}

/**
 * AI: who answers, or "Connect a model" while nothing does. The one place on
 * the phone that offers to set AI up (the rest of the phone stays quiet with
 * no model connected). While the gate invites setup (or a saved key needs a
 * fix) it opens the phone's own setup page on the Ask tab (components/mobile/
 * setup-tab.tsx) and goes home, where it lives; otherwise the AI pane. Says
 * nothing until the gate has answered.
 */
function AIRow() {
  const router = useRouter();
  const { known, canChat, askInvite, askFix, target } = useAICapabilities();
  const modelLabel = useAIConnectionStore((s) => s.model?.modelLabel ?? null);
  const value = !known
    ? undefined
    : canChat
      ? target === 'openclaw'
        ? 'OpenClaw'
        : (modelLabel ?? 'On')
      : askFix
        ? 'Needs a look'
        : askInvite
          ? 'Connect a model'
          : 'Off';
  const toSetup = !canChat && (askInvite || askFix);
  return (
    <Row
      icon={AIPaneMark}
      label="AI"
      value={value}
      href={toSetup ? undefined : paneHref('beacon')}
      trail={toSetup && <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" strokeWidth={1.75} aria-hidden />}
      onClick={() => {
        if (openSetup(true)) router.push('/');
      }}
      testId="phone-settings-ai"
    />
  );
}

/** Connections: names OpenClaw when it is paired; the pane has the rest. */
function ConnectionsRow() {
  const paired = useAIConnectionStore((s) => openClawStatus(s.openclaw).paired);
  return (
    <Row
      icon={Cable}
      label="Connections"
      value={paired ? 'OpenClaw' : undefined}
      href={paneHref('connections')}
      testId="phone-settings-connections"
    />
  );
}

/* ── Controls drawn from a manifest record ─────────────────────────────── */

/**
 * One record as a sheet row: its label over its one-line description, with
 * the whole width for them, and a switch or a time at the end. Off screen
 * while the switch it depends on is off.
 */
function RecordRow({ id, ctx, label, onWrite }: { id: string; ctx: SettingCtx; label?: string; onWrite?: (next: boolean) => void }) {
  const uid = useId();
  const record = settingById(id) as SettingRecord;
  if (!isShown(record, ctx)) return null;
  const pending = record.pending?.(ctx) ?? false;
  const unavailable = pending ? null : (record.unavailable?.(ctx) ?? null);
  const detail = unavailable ?? record.description;
  const words = (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={cn(unavailable && 'text-muted-foreground')}>{label ?? record.label}</span>
      {detail && (
        <span id={`${uid}-d`} className="text-[13px] leading-snug text-muted-foreground first-letter:uppercase">
          {detail}
        </span>
      )}
    </span>
  );
  const cls = cn(SHEET_ROW_CLASS, 'py-2 active:bg-transparent');
  if (record.control === 'time') {
    return (
      <div data-setting-row={id} className={cls}>
        {words}
        <TimeField
          ariaLabel={label ?? record.label}
          aria-describedby={`${uid}-d`}
          value={String(record.read(ctx))}
          onChange={(next) => record.write(next, ctx)}
        />
      </div>
    );
  }
  return (
    <label data-setting-row={id} className={cls}>
      {words}
      {pending ? (
        <PendingControl label={record.label} />
      ) : (
        <Switch
          aria-label={label ?? record.label}
          aria-describedby={detail ? `${uid}-d` : undefined}
          checked={Boolean(record.read(ctx))}
          disabled={unavailable !== null}
          onCheckedChange={(next) => (onWrite ? onWrite(next) : record.write(next, ctx))}
        />
      )}
    </label>
  );
}

/** An enum record under its label, its options across the whole row. */
function RecordTray({ id, ctx, label }: { id: string; ctx: SettingCtx; label?: string }) {
  const record = settingById(id) as SettingRecord;
  return (
    <div data-setting-row={id} className="flex flex-col gap-2 px-3.5 pt-3 pb-3.5 text-[15px] text-foreground">
      <span aria-hidden>{label ?? record.label}</span>
      <SettingTray
        wide
        label={label ?? record.label}
        options={record.options ?? []}
        value={String(record.read(ctx))}
        onChange={(next) => record.write(next, ctx)}
        testId={`setting-${id}`}
      />
    </div>
  );
}

/* ── Look ──────────────────────────────────────────────────────────────── */

const MODES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Auto' },
] as const;

/**
 * What the phone's look is, and the Look pane's own writes.
 *
 * A tile is a theme for its own mode. Picked on Auto it becomes that mode's
 * theme and the phone still decides which shows; picked otherwise it also
 * pins its mode, so the tile tapped is what shows. Pressed tiles are the
 * themes that can show: one while pinned, one of each on Auto.
 */
function usePhoneLook(ctx: SettingCtx) {
  const lightPick = useLookStore((s) => s.light);
  const darkPick = useLookStore((s) => s.dark);
  const tint = usePaletteStore((s) => s.palette);
  const { resolvedTheme, setTheme: setThemeNow } = useTheme();
  const current = { light: resolveLightPick(lightPick), dark: resolveDarkPick(darkPick) };
  const theme = String(settingById('look.theme')!.read(ctx));
  const following = theme !== 'light' && theme !== 'dark';
  const resolved = resolvedTheme ?? ctx.resolvedTheme;
  const showing: 'light' | 'dark' = resolved === 'dark' ? 'dark' : resolved === 'light' ? 'light' : theme === 'dark' ? 'dark' : 'light';

  /** The mode write, eased only when what shows changes (as LookPicker's writeMode). */
  const writeMode = (next: 'light' | 'dark' | 'system', lands?: 'light' | 'dark') => {
    const to =
      lands ?? (next !== 'system' ? next : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    settingById('look.theme')!.write(next, to === showing ? { ...ctx, setTheme: setThemeNow } : ctx);
  };
  const pick = (mode: 'light' | 'dark', value: string) => {
    const saved = mode === 'light' ? lightPick : darkPick;
    if (saved !== value) settingById(mode === 'light' ? 'look.lightTheme' : 'look.darkTheme')!.write(value, ctx);
    if (!following && theme !== mode) writeMode(mode, mode);
  };
  const tiles = [
    ...LIGHT_LOOKS.map((l) => ({ mode: 'light' as const, value: l.value as string, label: l.label })),
    ...DARK_LOOKS.map((l) => ({ mode: 'dark' as const, value: l.value as string, label: l.label })),
  ];
  const picks: { light: LightPick; dark: DarkPick; tint: typeof tint } = { ...current, tint };
  return { current, following, showing, mode: following ? 'system' : theme, writeMode, pick, tiles, picks };
}

/** Light, Dark or Auto over the six themes, each a small list in its own colours. */
function PhoneLook({ ctx }: { ctx: SettingCtx }) {
  const look = usePhoneLook(ctx);
  return (
    <PhonePane testId="phone-look">
      <SettingTray
        wide
        label="Mode"
        options={MODES}
        value={look.mode}
        onChange={(next) => look.writeMode(next as 'light' | 'dark' | 'system')}
        testId="phone-look-mode"
      />
      {(['light', 'dark'] as const).map((mode) => (
        <section key={mode} className="flex flex-col gap-2">
          <h2 className="px-3.5 text-[13px] font-medium text-muted-foreground">{mode === 'light' ? 'Light' : 'Dark'}</h2>
          <div role="group" aria-label={mode === 'light' ? 'Light theme' : 'Dark theme'} className="grid grid-cols-3 gap-2.5">
            {look.tiles
              .filter((t) => t.mode === mode)
              .map((t) => {
                const pressed = look.current[mode] === t.value && (look.following || look.showing === mode);
                return (
                  <button
                    key={t.value}
                    type="button"
                    aria-pressed={pressed}
                    aria-label={`${t.label} (${mode})`}
                    data-testid={`phone-look-${t.value}`}
                    onClick={() => look.pick(mode, t.value)}
                    className="flex min-w-0 flex-col items-center gap-1.5 rounded-[14px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span aria-hidden className={cn('w-full rounded-[14px]', pressed && 'shadow-[0_0_0_2px_var(--foreground)]')}>
                      <span
                        {...themeScope(mode, { ...look.picks, [mode]: t.value })}
                        className={cn(mode === 'dark' && 'dark', 'flex w-full flex-col gap-[7px] rounded-[14px] border border-border bg-background p-3')}
                      >
                        {['60%', '85%', '48%'].map((w, i) => (
                          <span key={w} className="flex items-center gap-1.5">
                            <span className={cn('size-[9px] shrink-0 rounded-[3px]', i === 0 ? 'bg-primary' : 'border border-muted-foreground')} />
                            <span className="h-[5px] rounded-full bg-foreground/70" style={{ width: w }} />
                          </span>
                        ))}
                      </span>
                    </span>
                    <span className={cn('truncate text-[13px]', pressed ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{t.label}</span>
                  </button>
                );
              })}
          </div>
        </section>
      ))}
      <Note>Auto follows your phone and uses one of each.</Note>
      <SheetGroup>
        <Row icon={SlidersHorizontal} label="More look settings" href={`${paneHref('look')}?focus=look.typeface`} testId="phone-look-more" />
      </SheetGroup>
    </PhonePane>
  );
}

/* ── Reminders ─────────────────────────────────────────────────────────── */

/**
 * One page for the reminders and whether they reach this phone. Switching
 * reminders on asks for this phone's push too, since the tap is the gesture a
 * permission prompt needs and reminders with nowhere to ring do nothing.
 * Switching them off leaves push alone: it is per device, and other things
 * use it.
 */
function PhoneReminders({ ctx }: { ctx: SettingCtx }) {
  const iosTab = useSyncExternalStore(noSubscribe, isIosBrowserTabHere, () => false);
  const on = Boolean(settingById('rituals.reminders')!.read(ctx));
  const turn = (next: boolean) => {
    settingById('rituals.reminders')!.write(next, ctx);
    const push = settingById('rituals.push')!;
    if (next && ctx.push && !push.read(ctx) && !push.unavailable?.(ctx)) push.write(true, ctx);
  };
  return (
    <PhonePane testId="phone-reminders">
      <SheetGroup>
        <RecordRow id="rituals.reminders" ctx={ctx} onWrite={turn} />
        {/* iOS sends web push only to the Home Screen app: in a Safari tab the
            note below says how to get there, and nothing here could be switched. */}
        {!iosTab && <RecordRow id="rituals.push" ctx={ctx} label="On this phone" />}
      </SheetGroup>
      {iosTab && <Note testId="phone-settings-install-reminders">{IOS_TAB_REMINDERS_NOTE}</Note>}
      {on && (
        <SheetGroup>
          <RecordRow id="rituals.lastCall" ctx={ctx} />
          <RecordRow id="rituals.lastCallTime" ctx={ctx} />
        </SheetGroup>
      )}
      <Note>Set a habit’s own time on the habit.</Note>
      <SheetGroup>
        <Row label="Send a test" onClick={() => ctx.actions?.sendTestPush()} testId="phone-reminders-test" />
      </SheetGroup>
    </PhonePane>
  );
}
const noSubscribe = () => () => {};

/* ── Your day, Account, Help ───────────────────────────────────────────── */

function PhoneDay({ ctx }: { ctx: SettingCtx }) {
  return (
    <PhonePane testId="phone-day">
      <SheetGroup>
        <RecordTray id="day.weekStart" ctx={ctx} />
        <RecordTray id="day.timeFormat" ctx={ctx} />
      </SheetGroup>
      <SheetGroup>
        <RecordRow id="rituals.morningCheck" ctx={ctx} />
      </SheetGroup>
    </PhonePane>
  );
}

function PhoneAccount({ ctx }: { ctx: SettingCtx }) {
  const email = useSessionUserStore((s) => s.user?.email);
  return (
    <PhonePane testId="phone-account">
      {email && (
        <SheetGroup>
          <div className={cn(SHEET_ROW_CLASS, 'active:bg-transparent')}>
            Email
            <span className="min-w-0 flex-1 truncate text-right text-[14px] text-muted-foreground">{email}</span>
          </div>
        </SheetGroup>
      )}
      <SheetGroup>
        <Row icon={LogOut} label="Sign out" onClick={() => ctx.actions?.signOut()} testId="phone-settings-sign-out" />
      </SheetGroup>
      <SheetGroup>
        <Row icon={Trash2} label="Delete account" danger onClick={() => ctx.actions?.deleteAccount()} testId="phone-settings-delete" />
      </SheetGroup>
    </PhonePane>
  );
}

function PhoneHelp({ ctx }: { ctx: SettingCtx }) {
  return (
    <PhonePane testId="phone-help">
      <SheetGroup>
        <Row icon={MessageSquare} label="Send feedback" onClick={() => ctx.actions?.openBugReport()} testId="phone-settings-feedback" />
        <Row icon={Play} label="Replay the tour" onClick={() => ctx.actions?.replayTour()} testId="phone-settings-tour" />
        <Row icon={Globe} label="What’s new" value="dsul.app" onClick={() => ctx.actions?.openSite()} testId="phone-settings-site" />
      </SheetGroup>
      <SheetGroup>
        <Row icon={SlidersHorizontal} label="All settings" href={paneHref('rituals')} testId="phone-settings-all" />
      </SheetGroup>
      <Note testId="phone-settings-elsewhere">Extensions, mods, layouts and shortcuts are easier on the computer, at do.dsul.app.</Note>
    </PhonePane>
  );
}
