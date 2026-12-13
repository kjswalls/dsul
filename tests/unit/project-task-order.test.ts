import { describe, expect, it } from 'vitest';
import { projectFromRow, updateProject, type ProjectRow } from '@/lib/db';

/**
 * A project's own order for its tasks (migration 091): read off the row,
 * written as ids, and dropped (not fatal) against a database that lacks it.
 */

function fakeClient(errors: ({ code: string; message: string } | null)[]) {
  const writes: Record<string, unknown>[] = [];
  const client = {
    from: () => ({
      update: (row: Record<string, unknown>) => ({
        eq: async () => {
          writes.push(row);
          return { error: errors.shift() ?? null };
        },
      }),
    }),
  };
  return { client: client as never, writes };
}

describe('project task order', () => {
  it('reads task_order as taskOrder, and null as no order', () => {
    const row = { id: 'p1', user_id: 'u', name: 'Work', emoji: '' } as ProjectRow;
    expect(projectFromRow({ ...row, task_order: ['a', 'b'] }).taskOrder).toEqual(['a', 'b']);
    expect(projectFromRow({ ...row, task_order: null }).taskOrder).toBeUndefined();
  });

  it('writes the order as ids, and an empty one as null', async () => {
    const { client, writes } = fakeClient([]);
    await updateProject('u', 'p1', { taskOrder: ['b', 'a'] }, client, { notify: false });
    await updateProject('u', 'p1', { taskOrder: [] }, client, { notify: false });
    expect(writes).toEqual([{ task_order: ['b', 'a'] }, { task_order: null }]);
  });

  it('drops the order and keeps the rest when the column is missing', async () => {
    const { client, writes } = fakeClient([{ code: 'PGRST204', message: "Could not find the 'task_order' column" }]);
    await updateProject('u', 'p1', { name: 'Work 2', taskOrder: ['a'] }, client, { notify: false });
    expect(writes).toEqual([{ name: 'Work 2', task_order: ['a'] }, { name: 'Work 2' }]);
  });
});
