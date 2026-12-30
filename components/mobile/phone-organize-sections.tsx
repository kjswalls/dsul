'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';

import { PhonePage } from '@/components/mobile/phone-page';
import { EntryRow, KIND_SECTION, useOrganizeKinds } from '@/components/mobile/phone-organize-g2';
import { SECTION_IDENTITY, sectionMeta, type ConsoleSection } from '@/components/planner/organize/console-rail';
import { RoutinesSection } from '@/components/planner/organize/sections/routines';
import { SeasonsSection } from '@/components/planner/organize/sections/seasons';
import { GoalsSection } from '@/components/planner/organize/sections/goals';
import { ProjectsSection, TypesSection } from '@/components/planner/organize/sections/labels';
import { PausedSection } from '@/components/planner/organize/sections/paused';
import { CardsSection } from '@/components/planner/organize/sections/cards';
import { TrashSection } from '@/components/planner/organize/sections/trash';
import { CONTAINER_KINDS } from '@/lib/container-registry';
import { containerHref, openContainer, type ContainerKind } from '@/lib/open-container';
import { organizeHref } from '@/lib/console-door';
import { hasPageBehind } from '@/lib/phone-pages';
import { OrganizeGlyph } from '@/components/mobile/tab-glyphs';
import { NEW_KIND_LINES, ORGANIZE_KIND_ORDER, ORGANIZE_TODAY_COPY } from '@/lib/organize-today';

/** A container section's kind, for a row that opens as its page. */
export const SECTION_KIND: Partial<Record<ConsoleSection, ContainerKind>> = {
  routines: 'routine',
  seasons: 'season',
  goals: 'goal',
  projects: 'project',
};

/**
 * The frame a console section stands alone in on the phone: full width, no
 * rail. Below `md` a section already draws its list or its detail, never both
 * (detail-parts.tsx ListColumn / DetailColumn), so it reads as a page; the
 * list's right hairline, a desktop column rule, is dropped.
 */
function SectionFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-testid="organize-section-body"
      data-keys-local="true"
      className="-mx-3 flex min-h-[60vh] flex-col [&_[data-testid=organize-list]]:border-r-0 [&_[data-testid=organize-detail]]:px-3"
    >
      {children}
    </div>
  );
}

/**
 * One console section alone, as a phone page (/organize?section=paused,
 * types, trash or cards; or a container section with ?new=1, its create
 * form). Its own title between the keys. A container row opens its page,
 * as everywhere else on the phone; Paused's and Trash's rows keep their own
 * detail, which replaces the list below `md`.
 */
export function PhoneOrganizeSection({ section, creating: startCreating }: { section: ConsoleSection; creating?: boolean }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(!!startCreating);
  const kind = SECTION_KIND[section];

  const leave = useCallback(() => {
    if (hasPageBehind()) router.back();
    else router.replace(organizeHref());
  }, [router]);

  const onSelect = useCallback(
    (id: string | null) => {
      setCreating(false);
      if (kind && id) openContainer({ kind, id });
      else setSelectedId(id);
    },
    [kind]
  );

  // A container made here opens as its page in this page's place; a cancel
  // leaves. Item types stay, with the new one selected.
  const onCreated = useCallback(
    (id: string | null) => {
      setCreating(false);
      if (!kind) {
        setSelectedId(id);
        return;
      }
      if (id) router.replace(containerHref(kind, id));
      else leave();
    },
    [kind, router, leave]
  );

  const onNavigate = useCallback((next: ConsoleSection, id: string) => {
    const k = SECTION_KIND[next];
    if (k) openContainer({ kind: k, id });
  }, []);

  const make = {
    creating,
    onNew: () => {
      setSelectedId(null);
      setCreating(true);
    },
    onCreated,
  };

  const title =
    kind && startCreating
      ? `New ${CONTAINER_KINDS[kind].label.toLowerCase()}`
      : sectionMeta(section).label;

  let body: React.ReactNode;
  if (section === 'routines') {
    body = (
      <RoutinesSection
        selectedId={selectedId}
        onSelect={onSelect}
        onOpenSeason={(id) => openContainer({ kind: 'season', id })}
        {...make}
      />
    );
  } else if (section === 'seasons') body = <SeasonsSection selectedId={selectedId} onSelect={onSelect} {...make} />;
  else if (section === 'goals') body = <GoalsSection selectedId={selectedId} onSelect={onSelect} {...make} />;
  else if (section === 'projects') body = <ProjectsSection selectedId={selectedId} onSelect={onSelect} {...make} />;
  else if (section === 'types') body = <TypesSection selectedId={selectedId} onSelect={onSelect} {...make} />;
  else if (section === 'cards') body = <CardsSection selectedId={selectedId} onSelect={onSelect} />;
  else if (section === 'paused') {
    body = (
      <PausedSection
        selectedId={selectedId}
        onSelect={onSelect}
        onNavigate={onNavigate}
        sections={[{ id: 'routines' }, { id: 'seasons' }]}
      />
    );
  } else body = <TrashSection selectedId={selectedId} onSelect={onSelect} />;

  return (
    <PhonePage
      testId={`organize-section-${section}`}
      kind={ORGANIZE_TODAY_COPY.title}
      icon={<OrganizeGlyph />}
      title={title}
    >
      <SectionFrame>{body}</SectionFrame>
    </PhonePage>
  );
}

/**
 * /organize?new=1: what to make, one row per kind this account has, each
 * opening its console create form as a page (?section=<kind>&new=1).
 */
export function PhoneOrganizeNew() {
  const router = useRouter();
  const kinds = useOrganizeKinds();
  const offered = ORGANIZE_KIND_ORDER.filter((k) => kinds[k]);
  return (
    <PhonePage
      testId="organize-new"
      kind={ORGANIZE_TODAY_COPY.title}
      icon={<OrganizeGlyph />}
      title={ORGANIZE_TODAY_COPY.newTitle}
    >
      <ul className="rounded-[16px] bg-[var(--paper-well)] px-3">
        {offered.map((k) => (
          <li key={k} className="border-t-[0.5px] border-border first:border-t-0">
            <EntryRow
              entry={{
                kind: k,
                id: k,
                name: CONTAINER_KINDS[k].label,
                sub: NEW_KIND_LINES[k],
                color: SECTION_IDENTITY[KIND_SECTION[k]].accent,
              }}
              icon={SECTION_IDENTITY[KIND_SECTION[k]].icon}
              onPress={() => router.replace(organizeHref({ section: KIND_SECTION[k], focusNew: true }))}
            />
          </li>
        ))}
      </ul>
    </PhonePage>
  );
}
