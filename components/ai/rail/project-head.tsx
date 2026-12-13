'use client';

import { PropertyChip } from '@/components/primitives/property-chip';
import { ColorSwatchGrid } from '@/components/primitives/color-swatch-picker';
import { IconPicker } from '@/components/primitives/icon-picker';
import { BufferedTextarea } from '@/components/planner/organize/detail-parts';
import { TimeBlockChip } from '@/components/planner/organize/project-time-block';
import { heldByTrash, takenBy, useTrashedNames } from '@/components/planner/organize/use-trashed-names';
import { useProjectProgress } from '@/components/planner/project-tasks';
import { ContainerNameField, FillBox } from '@/components/ai/rail/routine-head';
import { usePlannerStore } from '@/lib/planner-store';
import type { TrashedName } from '@/lib/db';
import type { Project } from '@/lib/planner-types';

/**
 * A project's kind chip in the rail's top row, the routine's twin: the
 * identity square and the noun, filled, its menu the colour.
 */
export function ProjectKindChip({ project, color }: { project: Project; color: string }) {
  const updateProject = usePlannerStore((s) => s.updateProject);
  return (
    <PropertyChip
      label="Project"
      value="Project"
      swatch={color}
      swatchShape="square"
      ariaLabel="Project colour"
      alwaysChevron
      testId="container-rail-kind"
      className="font-medium"
      contentClassName="w-auto p-2"
    >
      {(close) => (
        <ColorSwatchGrid
          value={project.color}
          onPick={(next) => {
            updateProject(project.id, { color: next });
            close();
          }}
        />
      )}
    </PropertyChip>
  );
}

/**
 * The project's title line, the item panel's (Kirby's pick B, 2026-12-11): a
 * box that fills as its tasks get done, then the name as the serif title
 * field. Shared by the rail's panel, Organize's pane and the project's page.
 *
 * The rename is refused before it is written when another project, live or
 * in the Trash, holds the name: the two writes a rename issues do not fail
 * together (see takenBy).
 */
export function ProjectTitle({
  project,
  testId,
  problemTestId,
  trashed,
  large = false,
}: {
  project: Project;
  testId: string;
  problemTestId?: string;
  /** The Trash's names when the caller already holds them; else fetched here. */
  trashed?: TrashedName[];
  large?: boolean;
}) {
  const projects = usePlannerStore((s) => s.projects);
  const updateProject = usePlannerStore((s) => s.updateProject);
  const own = useTrashedNames({ enabled: !trashed });
  const inTrash = trashed ?? own.projects;
  const { done, total } = useProjectProgress(project);
  return (
    <div className="flex items-center gap-2.5">
      <FillBox through={done} of={total} label={total > 0 ? `${done} of ${total} done` : 'No tasks yet'} />
      <ContainerNameField
        id={project.id}
        name={project.name}
        ariaLabel="Project name"
        testId={testId}
        problemTestId={problemTestId}
        large={large}
        validate={(next) => takenBy(projects, project.id, next, 'project') ?? heldByTrash(inTrash, next, 'project')}
        // updateProject fans the new name out to every member in the same set().
        onRename={(name) => updateProject(project.id, { name })}
      />
    </div>
  );
}

/** The project's glyph as a chip-sized key. The column is NOT NULL: the picker only sends a real token. */
export function ProjectIconChip({ project, testId = 'project-icon' }: { project: Project; testId?: string }) {
  const updateProject = usePlannerStore((s) => s.updateProject);
  return (
    <span data-testid={testId} className="contents">
      <IconPicker
        value={project.emoji}
        name={project.name}
        variant="ghost"
        label="Icon"
        onSelect={(emoji) => updateProject(project.id, { emoji })}
        className="bg-secondary hover-wash size-7 rounded-sm [&_svg]:size-3.5"
      />
    </span>
  );
}

/** The project's notes as plain text under the title; emptying them removes the note. */
export function ProjectNotes({ project, testId }: { project: Project; testId: string }) {
  const updateProject = usePlannerStore((s) => s.updateProject);
  return (
    <BufferedTextarea
      value={project.notes ?? ''}
      onCommit={(next) => updateProject(project.id, { notes: next.trim() || undefined })}
      placeholder="Notes"
      ariaLabel="Project note"
      testId={testId}
      className="text-foreground/80"
    />
  );
}

/**
 * The top of a project's panel in the item panel's grammar, the routine
 * panel's twin: title with its fill box, notes, then the time block and icon
 * as chips, each editing in place.
 */
export function ProjectHead({ project }: { project: Project }) {
  return (
    <>
      <ProjectTitle project={project} testId="container-rail-title" />
      <ProjectNotes project={project} testId="container-rail-notes" />
      <div className="flex flex-wrap items-center gap-1.5" data-testid="container-rail-props">
        <TimeBlockChip project={project} />
        <ProjectIconChip project={project} testId="container-rail-project-icon" />
      </div>
    </>
  );
}
