import { describe, expect, it } from 'vitest';
import { ALL_PANES, PANE_ALIASES } from '@/lib/settings/manifest';
import { settingsStaticPaths } from '@/lib/settings/static-panes';

describe('settings static panes', () => {
  const built = new Set(settingsStaticPaths().map((segments) => segments.join('/')));

  it('prebuilds the bare /settings', () => {
    expect(built.has('')).toBe(true);
  });

  it('prebuilds every pane and every alias, and nothing else', () => {
    const expected = new Set(['', ...ALL_PANES.map((p) => p.id), ...Object.keys(PANE_ALIASES)]);
    expect([...built].sort()).toEqual([...expected].sort());
  });
});
