/**
 * Where a tap at (x, y) puts the caret in a textarea: trial 12 of Ask's tap
 * shake (lib/kb-try.ts) places it itself so iOS never handles the tap. A
 * hidden copy of the box, one span a character, laid over it, finds the
 * character nearest the tap on the tapped line. Temporary, with the trial.
 */
export function caretFromTap(ta: HTMLTextAreaElement, x: number, y: number): number {
  const text = ta.value;
  if (!text) return 0;
  const cs = getComputedStyle(ta);
  const r = ta.getBoundingClientRect();
  const m = document.createElement('div');
  for (const p of [
    'font', 'letterSpacing', 'wordSpacing', 'textTransform', 'textIndent', 'lineHeight',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'tabSize',
  ] as const) {
    m.style[p] = cs[p];
  }
  Object.assign(m.style, {
    position: 'fixed', left: `${r.left}px`, top: `${r.top - ta.scrollTop}px`, width: `${r.width}px`,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word', visibility: 'hidden', pointerEvents: 'none',
    borderStyle: 'solid', borderColor: 'transparent',
  });
  const spans: HTMLSpanElement[] = [];
  for (const ch of text) {
    const s = document.createElement('span');
    s.textContent = ch;
    spans.push(s);
    m.appendChild(s);
  }
  document.body.appendChild(m);
  try {
    let best = text.length;
    let bestD = Infinity;
    let offset = 0;
    for (const s of spans) {
      const b = s.getBoundingClientRect();
      const len = s.textContent!.length;
      // Rows first: a character on another line is never nearer than one on this.
      const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
      const mid = (b.left + b.right) / 2;
      const at = x < mid ? offset : offset + len;
      const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
      const d = dy * 10000 + dx;
      if (d < bestD) {
        bestD = d;
        best = at;
      }
      offset += len;
    }
    return best;
  } finally {
    m.remove();
  }
}
