import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';
import { DETAIL_ROUTES, DETAIL_SHELL_ID } from '@/lib/detail-routes.mjs';
import { detailIdFromPath } from '@/lib/use-detail-id';

/**
 * The detail pages are one prerendered shell per kind, reached by a rewrite
 * (lib/detail-routes.mjs). A dynamic [id] route left out of the list is a
 * serverless render on every open again; a listed one without its layout
 * would 404, since the rewrite points at a shell nobody prerendered.
 */
const APP = join(__dirname, '../../app');

describe('detail pages are prerendered shells', () => {
  it('names every top-level [id] page, and each has its shell layout and reads the path', () => {
    const withId = readdirSync(APP).filter((d) => existsSync(join(APP, d, '[id]', 'page.tsx')));
    expect([...withId].sort()).toEqual([...DETAIL_ROUTES].sort());
    for (const kind of DETAIL_ROUTES) {
      const layout = readFileSync(join(APP, kind, '[id]', 'layout.tsx'), 'utf8');
      expect(layout).toMatch(/export const dynamicParams = false/);
      expect(layout).toMatch(/generateStaticParams/);
      // useParams() would answer the shell's `_`, never the real id.
      const page = readFileSync(join(APP, kind, '[id]', 'page.tsx'), 'utf8');
      expect(page).not.toMatch(/useParams/);
    }
  });

  it('rewrites each /<kind>/:id to its shell before the filesystem routes', async () => {
    const rewrites = await nextConfig.rewrites!();
    expect(Array.isArray(rewrites)).toBe(false);
    const before = (rewrites as { beforeFiles: { source: string; destination: string }[] }).beforeFiles;
    for (const kind of DETAIL_ROUTES) {
      expect(before).toContainEqual({ source: `/${kind}/:id`, destination: `/${kind}/${DETAIL_SHELL_ID}` });
    }
  });

  it('reads the id from the address, and the shell itself names nothing', () => {
    expect(detailIdFromPath('/routine/abc-123')).toBe('abc-123');
    expect(detailIdFromPath('/item/a%20b')).toBe('a b');
    expect(detailIdFromPath('/chat/%E0%A4%A')).toBe('%E0%A4%A');
    expect(detailIdFromPath(`/goal/${DETAIL_SHELL_ID}`)).toBeUndefined();
    expect(detailIdFromPath('/routine')).toBeUndefined();
    expect(detailIdFromPath(null)).toBeUndefined();
  });
});
