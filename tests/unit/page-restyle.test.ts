import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * What made every dialog, sheet and menu restyle the whole page several times
 * as it opened, and again as it closed (2026-12-28: about 50ms each on a full
 * desktop planner). Neither shows up in a test of what the page looks like.
 */
const ROOT = resolve(__dirname, '../..');

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.(tsx?|css)$/.test(e.name) ? [join(dir, e.name)] : []
  );
}

describe('opening a dialog, sheet or menu does not restyle the whole page', () => {
  it('no sibling selector ends in a bare star', () => {
    // Radix puts a focus guard first in <body> on each open. With `+ *` or
    // `~ *` anywhere in the stylesheet, that restyles everything after it.
    const bad = [...sources('app'), ...sources('components')].flatMap((file) => {
      const code = readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const hits = file.endsWith('.css')
        ? code.match(/[+~]\s*\*\s*(?=[,{])/g)
        : code.match(/\[&[^\]\s]*[+~]_?\*\]:/g);
      return hits ? [`${file}: ${hits.join(' ')}`] : [];
    });
    expect(bad).toEqual([]);
  });

  it('the scroll lock writes no custom property on <body>', () => {
    // patches/react-remove-scroll-bar@2.3.8.patch: a custom property is
    // inherited, so setting one on <body> restyles every element. Nothing reads it.
    const radix = createRequire(join(ROOT, 'package.json')).resolve('@radix-ui/react-dialog');
    const scroll = createRequire(radix).resolve('react-remove-scroll');
    const bar = createRequire(scroll).resolve('react-remove-scroll-bar');
    for (const build of ['es5', 'es2015', 'es2019']) {
      const file = join(bar.replace(/\/dist\/.*$/, ''), 'dist', build, 'component.js');
      expect(readFileSync(file, 'utf8').replace(/import .*;/g, '')).not.toMatch(/removedBarSizeVariable/);
    }
  });
});
