// Pixel Ruler: pure logic, no chrome.* and no DOM. Loads in the popup (<script>), in the page (injected by the
// popup before content/ruler.js) and in Node tests (require).
//   - settings: line colour, snap to element edges, crosshair guides (not saved)
//   - snapping: the element edges near the pointer (from the boxes of the elements around it) and the point moved
//     onto the nearest edge within a few pixels, separately for x and y
//   - measure(): width, height and straight-line distance between two points (CSS pixels), Shift = straight line
//   - labels and the text that is copied; where the size label sits so it stays inside the window
//   - keyAction(): which key presses the ruler takes (Esc, arrows to nudge; never while typing in a field)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PixelRulerCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const COLORS = {
    pink: { label: 'Pink', hex: '#ec4899' },
    cyan: { label: 'Cyan', hex: '#06b6d4' },
    lime: { label: 'Lime', hex: '#65a30d' },
    orange: { label: 'Orange', hex: '#f97316' },
  };
  const DEFAULTS = { color: 'pink', snap: true, guides: true };
  const SNAP = 6; // px: how close the pointer must be to an edge to snap to it
  const MIN_DRAG = 3; // px: a smaller movement between press and release counts as a click

  function normalize(s) {
    s = s && typeof s === 'object' ? s : {};
    return {
      color: Object.prototype.hasOwnProperty.call(COLORS, s.color) ? s.color : DEFAULTS.color,
      snap: typeof s.snap === 'boolean' ? s.snap : DEFAULTS.snap,
      guides: typeof s.guides === 'boolean' ? s.guides : DEFAULTS.guides,
    };
  }

  const num = v => typeof v === 'number' && isFinite(v);
  const okRect = r => r && num(r.left) && num(r.top) && num(r.right) && num(r.bottom) && r.right >= r.left && r.bottom >= r.top && (r.right - r.left > 0 || r.bottom - r.top > 0);

  // Edges of the boxes near (x, y): a box's left/right edges count for x when y is level with the box (within t),
  // and its top/bottom edges count for y when x is level with it. Sorted, no duplicates.
  function edgesNear(rects, x, y, t) {
    t = num(t) ? t : SNAP;
    const xs = new Set(), ys = new Set();
    for (const r of rects || []) {
      if (!okRect(r)) continue;
      if (y >= r.top - t && y <= r.bottom + t) { xs.add(r.left); xs.add(r.right); }
      if (x >= r.left - t && x <= r.right + t) { ys.add(r.top); ys.add(r.bottom); }
    }
    const sort = s => [...s].sort((a, b) => a - b);
    return { xs: sort(xs), ys: sort(ys) };
  }

  // The nearest edge within t of v (ties go to the lower value), or null.
  function nearest(v, edges, t) {
    t = num(t) ? t : SNAP;
    let best = null, bd = Infinity;
    for (const e of edges || []) { const d = Math.abs(e - v); if (d <= t && d < bd) { best = e; bd = d; } }
    return best;
  }

  // Moves the point onto nearby element edges. Returns { x, y, sx, sy } where sx / sy say whether that axis snapped.
  function snapPoint(p, rects, t) {
    const e = edgesNear(rects, p.x, p.y, t);
    const nx = nearest(p.x, e.xs, t), ny = nearest(p.y, e.ys, t);
    return { x: nx == null ? p.x : nx, y: ny == null ? p.y : ny, sx: nx != null, sy: ny != null };
  }

  // Shift held: keep the longer direction, so the measurement is a straight horizontal or vertical line.
  function constrain(a, b) {
    return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  }

  const round1 = n => Math.round(n * 10) / 10;
  function fmt(n) { const r = round1(Math.abs(n)); return String(r === 0 ? 0 : r); }

  // Box between two points: left/top corner, width, height, straight-line distance and angle (0° = to the right,
  // 90° = straight down), all in CSS pixels.
  function measure(a, b) {
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    let angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    if (angle < 0) angle += 360;
    return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), w: round1(w), h: round1(h), dist: round1(Math.hypot(w, h)), angle: Math.round(angle) % 360 };
  }
  function fromRect(r) {
    return { left: r.left, top: r.top, w: round1(r.right - r.left), h: round1(r.bottom - r.top), dist: round1(Math.hypot(r.right - r.left, r.bottom - r.top)), angle: null };
  }

  // "240 × 96 px", or "240 px" for a straight line, "0 px" for a single point.
  function sizeText(m) {
    if (m.w && m.h) return `${fmt(m.w)} × ${fmt(m.h)} px`;
    return `${fmt(m.w || m.h)} px`;
  }
  function detailText(m) {
    const parts = [];
    if (m.w && m.h && m.angle != null) parts.push(`diagonal ${fmt(m.dist)} px`);
    if (!m.h && m.w) parts.push('horizontal');
    if (!m.w && m.h) parts.push('vertical');
    if (m.el) parts.push(m.el);
    parts.push(`from x ${fmt(m.left)}, y ${fmt(m.top)}`);
    return parts.join(' · ');
  }
  function copyText(m) {
    if (!m) return '';
    let t = sizeText(m);
    if (m.w && m.h && m.angle != null) t += ` (diagonal ${fmt(m.dist)} px)`;
    if (m.el) t += ` (${m.el})`;
    return t;
  }

  // Short name for an element: tag, then #id or the first class ("button.primary", "div#hero").
  function elName(tag, id, cls) {
    let n = String(tag || '').toLowerCase();
    if (id && /^[\w-]{1,40}$/.test(id)) return `${n}#${id}`;
    const c = String(cls || '').trim().split(/\s+/)[0];
    if (c && /^[\w-]{1,40}$/.test(c)) n += `.${c}`;
    return n;
  }

  // Where the size label goes (top-left corner, window coordinates): just below-right of the box's end corner,
  // moved back so it stays inside the window with a margin.
  function labelPos(box, vw, vh, lw, lh) {
    const M = 6;
    let x = box.right + 8, y = box.bottom + 8;
    if (x + lw > vw - M) x = Math.max(M, box.left - lw - 8);
    if (x + lw > vw - M || x < M) x = Math.max(M, Math.min(vw - lw - M, box.right - lw));
    if (y + lh > vh - M) y = box.top - lh - 8;
    if (y < M) y = Math.max(M, Math.min(vh - lh - M, box.bottom - lh - M));
    return { x: Math.round(x), y: Math.round(y) };
  }

  const isTyping = t => !!t && (t.editable || /^(TEXTAREA|SELECT)$/.test(t.tag || '') || (t.tag === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/i.test(t.type || '')) || /^(textbox|searchbox|combobox)$/.test(t.role || ''));

  // Esc ends measuring; arrow keys move the end point of the measurement 1 px (10 px with Shift).
  function keyAction(e, hasMeasure) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey) return null;
    if (e.key === 'Escape') return { type: 'exit' };
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !hasMeasure || e.typing) return null;
    const k = e.shiftKey ? 10 : 1;
    return { type: 'nudge', dx: d[0] * k, dy: d[1] * k };
  }

  function summary(st) {
    if (!st || !st.on) return st && st.last ? `Last measurement: ${copyText(st.last)}.` : 'Press Start, then drag on the page to measure.';
    return 'Measuring is on: drag on the page, or click an element for its size. Esc ends it.';
  }
  const HINT = 'Pixel Ruler: drag to measure · click an element for its size · Shift = straight line · Alt = no snapping · arrows nudge · Esc to finish';

  return { COLORS, DEFAULTS, SNAP, MIN_DRAG, HINT, normalize, okRect, edgesNear, nearest, snapPoint, constrain, fmt, measure, fromRect, sizeText, detailText, copyText, elName, labelPos, isTyping, keyAction, summary };
});
