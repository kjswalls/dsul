// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

/**
 * More doors into the right rail's container panel (Kirby, 2026-12-09, PR 2):
 * a canvas group heading's name opens its container while the chevron still
 * folds; a row's project tag opens the project without opening the row; the
 * Schedule's project block title opens its project.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
}));

import { GroupSection } from '@/components/primitives/group-section';
import { TagDot } from '@/components/primitives/pills';
import { ProjectBlock } from '@/components/views/project-block';
import { usePlannerStore } from '@/lib/planner-store';
import { useRailStore } from '@/lib/rail-store';
import { EXT_GOALS, EXT_ORGANIZE } from '@/lib/extension-registry';
import { disableExtensions, enableExtensions } from './support/extensions';

const pristine = usePlannerStore.getState();
const panel = () => useRailStore.getState().containerPanel;

beforeEach(() => {
  usePlannerStore.setState(pristine, true);
  usePlannerStore.setState({
    projects: [{ id: 'p1', name: 'Work', emoji: '', startTime: '09:00' }],
    routines: [{ id: 'r1', name: 'Morning', itemIds: [] }],
    seasons: [],
    goals: [{ id: 'g1', name: 'Ship', state: 'active', memberIds: [], milestoneIds: [], checkinIds: [] }],
    items: [],
    tasks: [],
    habits: [],
    userTimezone: 'UTC',
  } as never);
});
afterEach(() => {
  cleanup();
  useRailStore.getState().reset();
  disableExtensions(EXT_ORGANIZE, EXT_GOALS);
});

describe('a canvas group heading', () => {
  it("opens a project heading's project from its name, and the chevron still folds", () => {
    render(
      <GroupSection groupKey="project:Work" label="Work" variant="canvas">
        <p>row</p>
      </GroupSection>
    );
    fireEvent.click(screen.getByTestId('group-heading-open'));
    expect(panel()).toMatchObject({ kind: 'project', id: 'p1' });
    expect(screen.getByText('row')).toBeTruthy();
    fireEvent.click(screen.getByTestId('group-heading-toggle'));
    expect(screen.queryByText('row')).toBeNull();
    expect(screen.getByTestId('group-heading-toggle').getAttribute('aria-expanded')).toBe('false');
  });

  it('opens a routine only with Organize on, and a goal only with Goals on too', () => {
    const { unmount } = render(
      <GroupSection groupKey="r1" gate={{ kind: 'routine', id: 'r1' }} label="Morning" variant="canvas">
        <p>row</p>
      </GroupSection>
    );
    expect(screen.queryByTestId('group-heading-open')).toBeNull();
    unmount();
    enableExtensions(EXT_ORGANIZE);
    render(
      <GroupSection groupKey="r1" gate={{ kind: 'routine', id: 'r1' }} label="Morning" variant="canvas">
        <p>row</p>
      </GroupSection>
    );
    fireEvent.click(screen.getByTestId('group-heading-open'));
    expect(panel()).toMatchObject({ kind: 'routine', id: 'r1' });
    cleanup();

    render(
      <GroupSection groupKey="g1" label="Ship" variant="canvas">
        <p>row</p>
      </GroupSection>
    );
    expect(screen.queryByTestId('group-heading-open')).toBeNull();
    cleanup();
    enableExtensions(EXT_GOALS);
    render(
      <GroupSection groupKey="g1" label="Ship" variant="canvas">
        <p>row</p>
      </GroupSection>
    );
    fireEvent.click(screen.getByTestId('group-heading-open'));
    expect(panel()).toMatchObject({ kind: 'goal', id: 'g1' });
  });

  it("keeps a non-container heading and the braindump's headings one fold button", () => {
    render(
      <>
        <GroupSection groupKey="priority:high" label="High" variant="canvas">
          <p>a</p>
        </GroupSection>
        <GroupSection groupKey="project:Work" label="Work">
          <p>b</p>
        </GroupSection>
      </>
    );
    expect(screen.queryByTestId('group-heading-open')).toBeNull();
    expect(document.querySelectorAll('[data-group-heading]')).toHaveLength(2);
  });
});

describe("a row's project tag", () => {
  it('opens the project and never reaches the row under it', () => {
    const rowClick = vi.fn();
    render(
      <div onClick={rowClick}>
        <TagDot name="Work" label="Project" onOpen={() => useRailStore.getState().openContainerPanel({ kind: 'project', id: 'p1' })} />
      </div>
    );
    fireEvent.click(screen.getByTestId('row-container-tag'));
    expect(panel()).toMatchObject({ kind: 'project', id: 'p1' });
    expect(rowClick).not.toHaveBeenCalled();
  });

  it('stays a plain label with no door', () => {
    render(<TagDot name="Work" />);
    expect(screen.queryByTestId('row-container-tag')).toBeNull();
  });
});

describe("the Schedule's project block", () => {
  it('opens its project from the title', () => {
    render(
      <DndContext>
        <ProjectBlock
          project={{ id: 'p1', name: 'Work', emoji: '', startTime: '09:00' } as never}
          tasks={[]}
          onTaskClick={() => {}}
        />
      </DndContext>
    );
    fireEvent.click(screen.getByTestId('project-block-open'));
    expect(panel()).toMatchObject({ kind: 'project', id: 'p1' });
  });
});
