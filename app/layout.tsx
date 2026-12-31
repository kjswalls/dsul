import type { Metadata, Viewport } from 'next'
import { DM_Mono, Geist, IBM_Plex_Mono, Inter, JetBrains_Mono, Nunito, Source_Serif_4 } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { ThemeProvider } from '@/components/theme-provider'
import { SupabaseProvider } from '@/components/providers/supabase-provider'
import { UnsavedSignOut } from '@/components/providers/unsaved-sign-out'
import { ConsoleSlotGuard } from '@/components/providers/console-slot-guard'
import { DesktopBridge } from '@/components/providers/desktop-bridge'
import { FaviconSync } from '@/components/providers/favicon-sync'
import { SoundCues } from '@/components/providers/sound-cues'
import { RecipeHost } from '@/components/recipes/recipe-host'
import { ModHost } from '@/components/mods/mod-host'
import { BootMark } from '@/components/providers/boot-mark'
import { ThemeInjector } from '@/components/providers/theme-injector'
import { PlannerKeeper } from '@/components/shell/planner-keeper'
import { PhoneDensityStamp } from '@/components/mobile/phone-density-stamp'
import { PhonePageNavigator } from '@/components/shell/phone-page-navigator'
import { USER_THEME_PREPAINT } from '@/lib/user-themes/prepaint'
import { PHONE_DENSITY_PREPAINT, SIDEBAR_PREPAINT } from '@/lib/shell-prepaint'
import { BOOT_RECOVERY } from '@/lib/boot-recovery'
import { AppNotices } from '@/components/notices/app-notices'
import { ICON_REV } from '@/lib/app-icons'
import './globals.css'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
})

// Variable font: full weight range + optical sizing; italic for serif microcopy
const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  variable: '--font-source-serif',
})

// Theme faces (lib/theme-looks.ts). Not preloaded: each is only used under
// its own theme, and a font-face nobody's styles reach is never downloaded, so
// Paper and Night pay nothing for them.
const geist = Geist({ subsets: ['latin'], variable: '--font-geist', preload: false })
const nunito = Nunito({ subsets: ['latin'], variable: '--font-nunito', preload: false })
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  preload: false,
})
// Notepad's face (lib/layout-themes.ts, `type: 'plex'`); same terms as the theme faces.
const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-plex-mono',
  preload: false,
})
// Writer's face (`type: 'dm'`), Light for the page and Regular for its labels.
const dmMono = DM_Mono({
  subsets: ['latin'],
  weight: ['300', '400', '500'],
  variable: '--font-dm-mono',
  preload: false,
})

export const metadata: Metadata = {
  title: 'dsul - Do Stuff Unlimited',
  description: 'A calm, minimal daily planner designed for neurodivergent minds. Plan your day with gentle structure.',
  generator: 'v0.app',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'dsul',
  },
  icons: {
    // The Aurora mark (scripts/app-icon). One dark tile for light and dark tab bars alike.
    // FaviconSync swaps these hrefs to their /icons/lime/ twins for a Lime pick
    // or a finished day; the apple-touch icon stays Aurora. The ?v= query is
    // what makes a browser that cached the old Wave favicon fetch these: tab
    // icons are cached per URL, far longer than any header asks. Bump ICON_REV
    // (lib/app-icons.ts) whenever the artwork changes.
    icon: [
      { url: `/icons/icon-16.png?v=${ICON_REV}`, sizes: '16x16', type: 'image/png' },
      { url: `/icons/icon-32.png?v=${ICON_REV}`, sizes: '32x32', type: 'image/png' },
      { url: `/icons/icon-192.png?v=${ICON_REV}`, sizes: '192x192', type: 'image/png' },
      { url: `/icons/icon-512.png?v=${ICON_REV}`, sizes: '512x512', type: 'image/png' },
    ],
    apple: `/icons/icon-180.png?v=${ICON_REV}`,
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  // Keep in sync with --surface-0 in app/globals.css (oklch → hex), AND with
  // the 'default' entry in lib/theme-palettes.ts — the palette sync effect
  // rewrites these metas per palette and restores this pair for the default.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbfaf9' },
    { media: '(prefers-color-scheme: dark)', color: '#0e1014' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${inter.variable} ${sourceSerif.variable} ${geist.variable} ${nunito.variable} ${jetbrainsMono.variable} ${plexMono.variable} ${dmMono.variable} font-sans antialiased`}
      >
        {/* The macOS desktop app's window-drag band; 0px tall everywhere else. FIRST in
            <body>, always: see .titlebar-drag in globals.css. */}
        <div aria-hidden className="titlebar-drag" />
        {/* A page that cannot start (an old copy naming files a deploy removed) reloads
            itself once. First of the scripts, to hear the failures. See lib/boot-recovery.ts. */}
        <script dangerouslySetInnerHTML={{ __html: BOOT_RECOVERY }} />
        {/* One-time key migration — anchor-* → dsul-* (the Anchor→dsul rename).
            MUST stay above the palette script and ahead of all hydration: an
            unstamped browser is an ORPHANED browser to lib/local-state.ts, so
            if `dsul-local-state-owner` were absent on the first load after the
            rename every store below it would be CLEARED as someone else's.
            Renaming the whole prefix in one pre-paint pass is what keeps the
            palette, the rebindings, the filters and every Beacon transcript.
            Prefix-wide (not a key list) so the per-item chat threads
            (`anchor-item-chat-<id>`) travel with the fixed keys; an existing
            dsul-* value always wins, so a second run is a no-op. The owner
            stamp moves FIRST and every key is moved under its own try: a
            storage quota error partway through must not be the thing that
            leaves the browser unstamped, and one failed write must cost only
            its own key rather than every key after it. (That key is not
            reliably recoverable on the next load — its store will have written
            a fresh dsul-* default by then, and an existing value wins — so the
            stamp going first is what keeps the failure to one store.) Safe to
            delete once every browser has loaded the app once after the
            rename. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var P='anchor-',Q='dsul-',O=P+'local-state-owner',M=function(s){var k=[],i,n,v;for(i=0;i<s.length;i++){n=s.key(i);if(n&&n.lastIndexOf(P,0)===0)k.push(n)}k.sort(function(a,b){return a===O?-1:b===O?1:0});for(i=0;i<k.length;i++){try{v=s.getItem(k[i]);n=Q+k[i].slice(P.length);if(v!==null&&s.getItem(n)===null)s.setItem(n,v);s.removeItem(k[i])}catch(e){}}};try{M(localStorage)}catch(e){}try{M(sessionStorage)}catch(e){}}catch(e){}",
          }}
        />
        {/* Palette and theme pre-hydration: stamp <html data-theme> (the
            palette) and data-look-light / data-look-dark (the theme picked for
            each mode, lib/theme-looks.ts LOOK_STORAGE_KEYS) from the raw
            localStorage key before first paint, the way next-themes pre-applies
            the .dark class — without this a non-default palette flashes the
            stock ground on every hard load. The key literal and slug grammar
            mirror lib/theme-palettes.ts (PALETTE_STORAGE_KEY); `?reset-theme`
            is the escape hatch for a palette bad enough to hide the UI that
            would undo it. The reset also sets a one-shot sessionStorage flag —
            hydrateSettings consumes it and persists 'default' server-side,
            otherwise the server row would re-apply the broken palette one
            settings round-trip later. Unknown slugs stamp harmlessly (no CSS
            block answers) and the provider effect re-syncs them after mount.
            The reset clears the layout too (lib/layout-themes.ts
            LAYOUT_STORAGE_KEY) but stamps nothing for it: the desktop shell
            stamps its own root, and it never renders before mount. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var r=document.documentElement,S=/^[a-z][a-z0-9-]{0,31}$/,K=[['dsul-look-light','data-look-light'],['dsul-look-dark','data-look-dark']],i,v;if(/[?&]reset-theme\\b/.test(location.search)){localStorage.removeItem('dsul-palette');localStorage.removeItem('dsul-layout');for(i=0;i<K.length;i++)localStorage.removeItem(K[i][0]);sessionStorage.setItem('dsul-palette-reset','1')}else{var p=localStorage.getItem('dsul-palette');if(p&&p!=='default'&&S.test(p)){r.dataset.theme=p}for(i=0;i<K.length;i++){v=localStorage.getItem(K[i][0]);if(v&&S.test(v))r.setAttribute(K[i][1],v)}}}catch(e){}",
          }}
        />
        {/* Your own themes (lib/user-themes/prepaint.ts): after the stamp above,
            check a `u-` pick against the localStorage cache, every value against
            the grammar's table, and write the live rules before first paint; or
            remove the attribute so the default paints. Built from the modules
            the app uses, so it is imported, not a literal. */}
        <script dangerouslySetInnerHTML={{ __html: USER_THEME_PREPAINT }} />
        {/* The braindump's width (lib/shell-prepaint.ts), so the server shell
            drawn before hydration puts the canvas's edge where the real one
            will. After the key migration above, which it reads behind. */}
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_PREPAINT }} />
        {/* The phone's Rows setting, so its type ramp starts at the reader's size. */}
        <script dangerouslySetInnerHTML={{ __html: PHONE_DENSITY_PREPAINT }} />
        {/* No `disableTransitionOnChange`: it injected `transition: none` across
            the document and repainted every colour in one frame, which reads as
            a page reload. lib/theme-transition.ts + the `data-theme-changing`
            rule in globals.css grant a short, colour-only transition instead. */}
        <BootMark />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <SupabaseProvider>
            {/* Route-level, not shell-level, because its whole job is to notice
                that you have LEFT the shell. See the component. */}
            <ConsoleSlotGuard />
            {/* Asked before a sign-out that would lose unsynced changes. See the component. */}
            <UnsavedSignOut />
            {/* Nothing in a browser; the desktop app's quick capture,
                sign-in notice and Dock icon. See the component. */}
            <DesktopBridge />
            {/* The tab's icon: the picked one, or Lime once today is done.
                See the component. */}
            <FaviconSync />
            {/* The Sounds extension's ears; nothing while it is off. See the component. */}
            <SoundCues />
            {/* Your recipes, once the planner has loaded on this route. Nothing
                on a route that never loads it. See the component. */}
            <RecipeHost />
            {/* Your mods, on the same terms. See the component. */}
            <ModHost />
            {/* Your themes as one stylesheet, on every route. See the component. */}
            <ThemeInjector />
            {/* The planner: shown on `/`, kept hidden behind every other page once it
                has shown, so going back is not a rebuild. See the component. */}
            <PlannerKeeper />
            {/* The router behind the phone's item and container pages. See the component. */}
            <PhonePageNavigator />
            {/* The phone's Rows setting on <html>, for its type ramp. See the component. */}
            <PhoneDensityStamp />
            {children}
          </SupabaseProvider>
          {/* Every toast and undo row, on whichever foot is on screen. See the component. */}
          <AppNotices />
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  )
}
