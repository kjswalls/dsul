'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { ChevronLeft, ChevronRight, LifeBuoy, LogOut, Palmtree } from 'lucide-react';

import { Switch } from '@/components/ui/switch';
import { RelayField } from '@/components/primitives/relay-field';
import { SettingRow } from './setting-row';
import { SettingsCard, SettingsSectionLabel } from './settings-card';
import { themeScope } from './look-mini';
import { AIPaneMark } from './ai-pane';

import { settingById, type SettingCtx, type SettingRecord } from '@/lib/settings/manifest';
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
import { useAwayStore } from '@/lib/away-store';
import { activeTrip, openVacationCard } from '@/lib/away-actions';
import { shortAwayDay } from '@/lib/away-dates';
import { toDateStr } from '@/lib/recurrence';
import { RELAY } from '@/lib/relay-config';
import { openSetup } from '@/lib/open-chat';
import { hasPageBehind } from '@/lib/phone-pages';
import { IOS_TAB_REMINDERS_NOTE, isIosBrowserTabHere } from '@/lib/reminders/reach';
import { cn } from '@/lib/utils';

/**
 * The phone's Settings page (mobile overhaul phase 5, A4 + H1b): a short page
 * for what the phone is for, at the bare /settings on a phone. The avatar key
 * opens it (components/mobile/mobile-header.tsx).
 *
 * From the top: a back key and "Settings", you (your account), Look (the six
 * themes as tiles, and Match the phone), Reminders, Today (Leftovers on Today,
 * Vacation mode), AI, Help and Sign out. Everything else is computer only and
 * gets one line at the foot.
 *
 * Not a fork of settings: every switch here is the manifest's own record
 * (lib/settings/manifest.ts) drawn by the same SettingRow, written through
 * the record's own write with the page's ctx, so a change here is the same
 * change the full pane makes. The theme tiles write `look.lightTheme`,
 * `look.darkTheme` and `look.theme`, as the Look pane's picker does.
 *
 * H1b: the relay field (the dock's and the day-done aurora's squares) glows
 * behind the header and your row under heavy frost, and fades out by the
 * first group. Frost and a mask, never an opacity, so its lime keeps its
 * strength; it breathes slowly and holds one still frame with animations off.
 */
export function PhoneSettings({ ctx }: { ctx: SettingCtx }) {
  return (
    <main data-testid="phone-settings" className="relative isolate min-h-dvh bg-background pb-[max(2rem,env(safe-area-inset-bottom))]">
      <SettingsGlow />
      <div className="relative z-10 mx-auto flex max-w-[480px] flex-col gap-6 px-4 pt-[max(env(safe-area-inset-top),10px)]">
        <header className="grid h-[52px] grid-cols-[42px_1fr_42px] items-center">
          <BackKey />
          <h1 className="text-center text-[17px] font-semibold text-foreground">Settings</h1>
        </header>

        <AccountRow />
        <LookSection ctx={ctx} />

        <Group title="Reminders">
          <InstallForReminders />
          <Rows ctx={ctx} ids={['rituals.reminders', 'rituals.push', 'rituals.lastCall', 'rituals.lastCallTime']} />
        </Group>

        <Group title="Today">
          <Rows ctx={ctx} ids={['rituals.morningCheck']} />
          <VacationRow />
        </Group>

        <SettingsCard>
          <AIRow />
        </SettingsCard>

        <SettingsCard>
          <LinkRow
            icon={<LifeBuoy className="size-4" aria-hidden />}
            label="Help and feedback"
            onClick={() => ctx.actions?.openBugReport()}
            testId="phone-settings-help"
          />
          <LinkRow
            icon={<LogOut className="size-4" aria-hidden />}
            label="Sign out"
            onClick={() => ctx.actions?.signOut()}
            testId="phone-settings-sign-out"
            chevron={false}
          />
        </SettingsCard>

        <p data-testid="phone-settings-elsewhere" className="px-1 text-xs leading-relaxed text-muted-foreground">
          Extensions, mods, Looks, keyboard shortcuts and agent keys are on the computer, at do.dsul.app.
        </p>
      </div>
    </main>
  );
}

/**
 * The K5 back key, as the phone's item and container pages have it
 * (components/mobile/phone-page.tsx): the browser's Back when one of our
 * pages is behind this one, so it and Safari's edge swipe walk one stack;
 * home when /settings was opened from outside.
 */
function BackKey() {
  const router = useRouter();
  return (
    <Link
      href="/"
      aria-label="Back to dsul"
      data-testid="phone-settings-back"
      onClick={(e) => {
        if (!hasPageBehind()) return;
        e.preventDefault();
        router.back();
      }}
      className="m-settings-key flex size-[42px] items-center justify-center rounded-[12px] text-foreground"
    >
      <ChevronLeft className="size-5" aria-hidden />
    </Link>
  );
}

/**
 * The relay field behind the header and your row, under heavy frost (bg 70%,
 * blur 11), masked out by the first group (app/globals.css, .m-settings-glow).
 */
function SettingsGlow() {
  const animationsEnabled = usePlannerStore((s) => s.animationsEnabled);
  if (!RELAY.dock) return null;
  return (
    <div aria-hidden data-testid="phone-settings-glow" className="m-settings-glow pointer-events-none absolute inset-x-0 top-0 z-0 overflow-hidden">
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

/**
 * In an iPhone Safari tab: iOS sends web push only to the Home Screen app, so
 * Reminders opens with how to get there (phase 7). The Push row under it says
 * the same and offers no permission prompt (lib/settings/manifest.ts).
 */
function InstallForReminders() {
  const iosTab = useSyncExternalStore(
    noSubscribe,
    () => isIosBrowserTabHere(),
    () => false
  );
  if (!iosTab) return null;
  return (
    <p data-testid="phone-settings-install-reminders" className="px-4 pt-3 pb-1 text-xs leading-relaxed text-muted-foreground">
      {IOS_TAB_REMINDERS_NOTE}
    </p>
  );
}
const noSubscribe = () => () => {};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <SettingsSectionLabel>{title}</SettingsSectionLabel>
      <SettingsCard>{children}</SettingsCard>
    </section>
  );
}

/** You: your picture or initials, your name and email, and the way to your account. */
function AccountRow() {
  const user = useSessionUserStore((s) => s.user);
  const name = user?.displayName ?? user?.email ?? 'You';
  const initials =
    (user?.displayName ?? user?.email ?? '')
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '·';
  return (
    <Link
      href="/settings/account"
      data-testid="phone-settings-account"
      className="flex items-center gap-3 rounded-[14px] px-1 py-1"
    >
      {user?.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the provider's avatar URL, as the user menu draws it
        <img src={user.avatarUrl} alt="" className="m-settings-key size-[42px] rounded-[12px] object-cover" />
      ) : (
        <span aria-hidden className="m-settings-key grid size-[42px] place-items-center rounded-[12px] text-[13px] font-semibold text-foreground">
          {initials}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[16px] font-semibold text-foreground">{name}</span>
        {user?.email && user.displayName && (
          <span className="truncate text-xs text-muted-foreground">{user.email}</span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-[13px] text-muted-foreground">
        Account
        <ChevronRight className="size-3.5" aria-hidden />
      </span>
    </Link>
  );
}

/**
 * Look: the six themes as tiles (three light, three dark) and Match the phone.
 *
 * A tile is a theme for its own mode. Picked while the app follows the phone,
 * it becomes that mode's theme and the phone still decides which shows; picked
 * otherwise, it also pins its mode, so the tile tapped is what shows. Pressed
 * tiles are the themes that can show: one while pinned, the light and the dark
 * pick while following the phone. The writes are the Look pane's records.
 */
function LookSection({ ctx }: { ctx: SettingCtx }) {
  const lightPick = useLookStore((s) => s.light);
  const darkPick = useLookStore((s) => s.dark);
  const tint = usePaletteStore((s) => s.palette);
  const { resolvedTheme, setTheme: setThemeNow } = useTheme();
  const light = resolveLightPick(lightPick);
  const dark = resolveDarkPick(darkPick);
  const theme = String(settingById('look.theme')!.read(ctx));
  const following = theme !== 'light' && theme !== 'dark';
  const resolved = resolvedTheme ?? ctx.resolvedTheme;
  const showing: 'light' | 'dark' = resolved === 'dark' ? 'dark' : resolved === 'light' ? 'light' : theme === 'dark' ? 'dark' : 'light';

  /** The mode write, eased only when what shows changes (as LookPicker's writeMode). */
  const writeMode = (next: 'light' | 'dark' | 'system', lands: 'light' | 'dark') => {
    settingById('look.theme')!.write(next, lands === showing ? { ...ctx, setTheme: setThemeNow } : ctx);
  };

  const pick = (mode: 'light' | 'dark', value: string) => {
    const saved = mode === 'light' ? lightPick : darkPick;
    if (saved !== value) settingById(mode === 'light' ? 'look.lightTheme' : 'look.darkTheme')!.write(value, ctx);
    if (!following && theme !== mode) writeMode(mode, mode);
  };

  const tiles = [
    ...LIGHT_LOOKS.map((l) => ({ mode: 'light' as const, value: l.value, label: l.label })),
    ...DARK_LOOKS.map((l) => ({ mode: 'dark' as const, value: l.value, label: l.label })),
  ];

  return (
    <section className="flex flex-col" aria-labelledby="phone-look-label">
      <SettingsSectionLabel id="phone-look-label">Look</SettingsSectionLabel>
      <div role="group" aria-label="Theme" className="grid grid-cols-6 gap-1.5">
        {tiles.map((t) => {
          const current = t.mode === 'light' ? light : dark;
          const pressed = current === t.value && (following || showing === t.mode);
          const picks = {
            light: (t.mode === 'light' ? t.value : light) as LightPick,
            dark: (t.mode === 'dark' ? t.value : dark) as DarkPick,
            tint,
          };
          return (
            <button
              key={`${t.mode}-${t.value}`}
              type="button"
              aria-pressed={pressed}
              aria-label={`${t.label} (${t.mode})`}
              data-testid={`phone-look-${t.value}`}
              onClick={() => pick(t.mode, t.value)}
              className="flex min-w-0 flex-col items-center gap-1 rounded-[12px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span
                aria-hidden
                {...themeScope(t.mode, picks)}
                className={cn(
                  t.mode === 'dark' && 'dark',
                  'grid h-11 w-full place-items-center rounded-[11px] border bg-background font-serif text-[15px] font-semibold text-foreground',
                  pressed ? 'border-foreground shadow-[0_0_0_1.5px_var(--foreground)]' : 'border-border'
                )}
              >
                Aa
              </span>
              <span className={cn('truncate text-(length:--text-2xs)', pressed ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                {t.label}
              </span>
            </button>
          );
        })}
      </div>
      <SettingsCard className="mt-3">
        <label className="flex min-h-12 items-center justify-between gap-4 px-4 py-2.5">
          <span className="text-sm font-medium text-foreground">Match the phone</span>
          <Switch
            data-testid="phone-look-match"
            checked={following}
            onCheckedChange={(on) => writeMode(on ? 'system' : showing, showing)}
          />
        </label>
      </SettingsCard>
    </section>
  );
}

/** The manifest's own rows, as the full pane draws them; a row whose parent switch is off is not drawn. */
function Rows({ ctx, ids }: { ctx: SettingCtx; ids: readonly string[] }) {
  return (
    <>
      {ids.map((id) => {
        const record = settingById(id) as SettingRecord | undefined;
        if (!record || !isShown(record, ctx)) return null;
        let value: string | boolean = record.defaultValue;
        try {
          value = record.read(ctx);
        } catch {
          value = record.defaultValue;
        }
        return (
          <SettingRow
            key={id}
            record={record}
            ctx={ctx}
            value={value}
            onWrite={(next) => record.write(next, ctx)}
            onReset={() => record.write(record.defaultValue, ctx)}
          />
        );
      })}
    </>
  );
}

/**
 * Vacation mode: what the user menu's item says ("Vacation until Tue"), and
 * the same card. The card lives on the planner, so the tap arms it there and
 * goes home, where it opens (ui-store survives the navigation). Hidden until
 * trips have loaded, and for good when migration 071 is missing.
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
    <LinkRow
      icon={<Palmtree className="size-4" aria-hidden />}
      label="Vacation mode"
      value={value}
      testId="phone-settings-vacation"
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
    <LinkRow
      icon={<AIPaneMark className="size-4" />}
      label="AI"
      value={value}
      href={toSetup ? undefined : '/settings/ai'}
      onClick={
        toSetup
          ? () => {
              if (openSetup(true)) router.push('/');
            }
          : undefined
      }
      testId="phone-settings-ai"
    />
  );
}

function LinkRow({
  icon,
  label,
  value,
  href,
  onClick,
  testId,
  chevron = true,
}: {
  icon: ReactNode;
  label: string;
  value?: string;
  href?: string;
  onClick?: () => void;
  testId: string;
  chevron?: boolean;
}) {
  const body = (
    <>
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1 text-sm font-medium text-foreground">{label}</span>
      {value && <span className="truncate text-[13px] text-muted-foreground">{value}</span>}
      {chevron && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  );
  const cls = 'flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent';
  return href ? (
    <Link href={href} data-testid={testId} className={cls}>
      {body}
    </Link>
  ) : (
    <button type="button" data-testid={testId} onClick={onClick} className={cls}>
      {body}
    </button>
  );
}
