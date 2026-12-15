'use client';

import { useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { PhoneOrganizeG2, useOrganizeKinds } from '@/components/mobile/phone-organize-g2';
import { PhoneOrganizeNew, PhoneOrganizeSection, SECTION_KIND } from '@/components/mobile/phone-organize-sections';
import { consoleSectionsFor, isConsoleSection } from '@/components/planner/organize/console-rail';
import { openConsole, organizeTargetFrom } from '@/lib/console-door';
import { containerHref, type ContainerKind } from '@/lib/open-container';
import { useExtensionPredicate } from '@/lib/extension-gates';
import { useIsMobile } from '@/hooks/use-mobile';
import { useHydrated } from '@/hooks/use-hydrated';

const KINDS: readonly ContainerKind[] = ['routine', 'goal', 'project', 'season'];

/**
 * The container a `?focus=` names: `routine:<id>` on its own, or a bare id
 * read with the section it came with (organizeHref writes it that way).
 */
export function focusedContainer(
  section: string | undefined,
  focusId: string | undefined
): { kind: ContainerKind; id: string } | null {
  if (!focusId) return null;
  const colon = focusId.indexOf(':');
  if (colon > 0) {
    const kind = focusId.slice(0, colon) as ContainerKind;
    const id = focusId.slice(colon + 1);
    return KINDS.includes(kind) && id ? { kind, id } : null;
  }
  const kind = isConsoleSection(section) ? SECTION_KIND[section] : undefined;
  return kind ? { kind, id: focusId } : null;
}

/**
 * Organize on the phone, as a PAGE (2026-12-15): the Organize tab, and every
 * other Organize door (lib/console-door.ts openConsole), push /organize onto
 * the browser's history like an item's or a container's page, so the K5 back
 * key and Safari's edge swipe leave it, and the planner stays alive behind it
 * (PlannerKeeper hides it, never unmounts it).
 *
 * The body is G2 "Today first" (handoffs/organize-g2.md,
 * components/mobile/phone-organize-g2.tsx), and the URL a door wrote still
 * lands where it asked:
 * - `?focus=` opens that container's page in this one's place;
 * - `?section=paused|types|trash|cards` is that console section alone;
 * - `?section=<container kind>&new=1` is that kind's create form, and a bare
 *   `?new=1` asks which kind;
 * - `?section=routines` (or any container section) is G2 on that kind.
 *
 * On a desktop-sized window the console is the answer, not a page: the door
 * is asked again with the same target, which arms the console's slot and
 * goes home to it (replacing this entry, so Back does not land here again).
 */
export function PhoneOrganizePage() {
  const params = useSearchParams();
  const key = params.toString();
  // Keyed on the query string: the params object is new on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const target = useMemo(() => organizeTargetFrom(params), [key]);
  const isMobile = useIsMobile();
  const hydrated = useHydrated();
  const router = useRouter();
  const desktop = hydrated && !isMobile;
  const isOn = useExtensionPredicate();
  const kinds = useOrganizeKinds();

  useEffect(() => {
    if (desktop) openConsole(target, router.replace);
  }, [desktop, target, router]);

  const focus = desktop ? null : focusedContainer(target.section, target.focusId);
  useEffect(() => {
    if (focus) router.replace(containerHref(focus.kind, focus.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.kind, focus?.id, router]);

  if (desktop || focus) return null;

  const section = isConsoleSection(target.section) ? target.section : undefined;
  // A section this account has: its switch is on (Trash and Paused always are).
  const available = section && consoleSectionsFor(isOn).some((s) => s.id === section) ? section : undefined;
  const sectionKind = available ? SECTION_KIND[available] : undefined;

  if (sectionKind) {
    if (target.focusNew && kinds[sectionKind]) return <PhoneOrganizeSection key={key} section={available!} creating />;
    return <PhoneOrganizeG2 key={key} initialKind={sectionKind} />;
  }
  if (available && available !== 'overview') {
    return <PhoneOrganizeSection key={key} section={available} creating={target.focusNew} />;
  }
  if (target.focusNew) return <PhoneOrganizeNew />;
  return <PhoneOrganizeG2 key={key} />;
}
