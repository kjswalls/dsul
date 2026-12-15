'use client';

import { useEffect } from 'react';
import { SettingsLink } from './settings-link';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, Store } from 'lucide-react';

import { cn } from '@/lib/utils';
import { extensionManifest } from '@/lib/extension-registry';
import { adoptionLine } from '@/lib/extension-adoption';
import { useExtensionAdoptionStore } from '@/lib/extension-adoption-store';
import { ExtensionPreview } from '@/components/extensions/previews/extension-preview';
import { ExtensionChips } from '@/components/extensions/extension-chips';
import { browseHref } from '@/components/extensions/extension-browse';

/**
 * The top of an extension's settings pane: what it looks like, what it
 * changes, what it needs, and why it exists — the store's detail page.
 *
 * It sits ABOVE the pane's rows and owns nothing inside them. The switch is
 * still the pane's own record (one free switch per pane, asserted in
 * tests/unit/settings-manifest.test.ts), and so is the "Unavailable — needs …"
 * reason, which is why this header shows needs and cost but not state.
 *
 * Nothing here is a setting record, so none of it is searchable or
 * deep-linkable; it is copy, read from the extension's manifest entry.
 */
export function ExtensionHero({ slug }: { slug: string }) {
  const extension = extensionManifest(slug);
  const load = useExtensionAdoptionStore((s) => s.load);
  useEffect(() => load(), [load]);
  // Cards in Browse link here with ?from=browse. The crumb and the rail both go
  // back to the store, but only this link returns to the shelf you were on.
  const params = useSearchParams();
  const fromBrowse = params?.get('from') === 'browse';
  const backHref = browseHref(params?.get('shelf'));

  if (!extension) return null;

  return (
    <section className="flex flex-col gap-4" data-extension-hero={slug} aria-label={`About ${extension.name}`}>
      {fromBrowse && (
        <SettingsLink
          href={backHref}
          data-testid="extension-back-to-browse"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 self-start text-xs transition-colors"
        >
          <ChevronLeft className="size-3.5" aria-hidden />
          Back to Browse
        </SettingsLink>
      )}

      {/* A thumbnail beside the summary, not a banner over it: the pane is a
          column of rows like every other settings pane, and a full-width
          16:10 box opened it on a large, mostly empty stage. */}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)] sm:items-start">
        <ExtensionPreview slug={slug} className="bg-card border-border rounded-[calc(var(--radius)*0.75)] border" />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-foreground text-sm font-medium">{extension.tagline}</p>
          <ul className="text-muted-foreground flex list-disc flex-col gap-1 pl-4 text-xs leading-relaxed">
            {extension.whatChanges.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <ExtensionChips extension={extension} />
        </div>
      </div>
    </section>
  );
}

/**
 * What closes an extension's pane, under its rows: the maker's note, and the
 * adoption figure with the phone's way back to the store.
 */
export function ExtensionHeroFooter({ slug }: { slug: string }) {
  const extension = extensionManifest(slug);
  const stats = useExtensionAdoptionStore((s) => s.stats);
  const params = useSearchParams();
  const fromBrowse = params?.get('from') === 'browse';
  if (!extension) return null;
  const adoption = adoptionLine(stats[slug]);

  return (
    <section className="flex flex-col gap-4 px-1" data-extension-footer={slug} aria-label={`From the maker of ${extension.name}`}>
      <blockquote className="border-border border-l-2 pl-3">
        <p className="text-foreground font-serif text-[13.5px] leading-relaxed">{extension.makerNote}</p>
        <footer className="text-muted-foreground mt-0.5 text-(length:--text-xs)">From the maker</footer>
      </blockquote>

      {(adoption || !fromBrowse) && (
        // With no figure to show, the row holds only the phone's link, so a
        // desktop drops the whole row rather than keep an empty gap.
        <div
          className={cn(
            'text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs',
            !adoption && 'md:hidden'
          )}
        >
          {adoption && <span className="font-num text-(length:--text-xs)">{adoption}</span>}
          {!fromBrowse && (
            // A desktop has Browse in the rail beside this; a phone does not.
            <SettingsLink
              href="/settings/extensions"
              className="hover:text-foreground inline-flex items-center gap-1 transition-colors md:hidden"
            >
              <Store className="size-3.5" aria-hidden />
              Browse all extensions
            </SettingsLink>
          )}
        </div>
      )}
    </section>
  );
}
