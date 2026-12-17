// Auto-Scroll Reader: pure logic, no chrome.* and no DOM. Loads in the popup (<script>), in the page (injected by
// the popup before content/scroller.js) and in Node tests (require).
//   - settings: speed (pixels per second, from a fixed ladder), on-page control, 3-second countdown (not saved)
//   - tick(): time-based scrolling, so the speed is the same at any frame rate; whole-pixel moves with the
//     fraction carried over; a long gap between frames (background tab) never makes it jump; a scroll by the user
//     is followed from where they left it
//   - pickScroller(): the page itself, or the page's main scrolling panel when the page doesn't scroll
//   - keyAction(): Space pauses/resumes, Up/Down change the speed, Esc stops (never while typing in a field)
//   - texts: speed, time left to the end of the page, popup status
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AutoScrollCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Pixels per second. Slow reading is about 20–40, skimming 100+.
  const SPEEDS = [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 100, 120, 150, 180, 220, 260, 300, 400, 500];
  const DEFAULTS = { speed: 40, bar: true, countdown: false };
  const COUNTDOWN = 3; // seconds
  const MAX_DT = 0.1; // s: longest time step one frame may cover (a tab in the background pauses, never jumps)
  const FOLLOW = 2; // px: if the position moved more than this since our last move, the user (or page) scrolled

  const num = v => typeof v === 'number' && isFinite(v);
  // The ladder step closest to v (ties go to the slower one).
  function nearestSpeed(v) {
    if (!num(v)) return DEFAULTS.speed;
    let best = SPEEDS[0];
    for (const s of SPEEDS) if (Math.abs(s - v) < Math.abs(best - v)) best = s;
    return best;
  }
  function normalize(s) {
    s = s && typeof s === 'object' ? s : {};
    return {
      speed: num(s.speed) ? nearestSpeed(s.speed) : DEFAULTS.speed,
      bar: typeof s.bar === 'boolean' ? s.bar : DEFAULTS.bar,
      countdown: typeof s.countdown === 'boolean' ? s.countdown : DEFAULTS.countdown,
    };
  }
  const speedIndex = v => SPEEDS.indexOf(nearestSpeed(v));
  // One step faster / slower on the ladder, stopping at the ends.
  const faster = v => SPEEDS[Math.min(SPEEDS.length - 1, speedIndex(v) + 1)];
  const slower = v => SPEEDS[Math.max(0, speedIndex(v) - 1)];
  const speedText = v => `${nearestSpeed(v)} px/s`;

  // One animation frame. st = { pos, lastTop, lastT } (null on the first frame); t = ms timestamp; top = where the
  // scroller is now; max = the furthest it can scroll. Returns { st, move, end }: move = whole pixels to scroll now.
  function tick(st, t, top, speed, max) {
    if (!st || !num(st.lastT) || !num(st.pos)) return { st: { pos: top, lastTop: top, lastT: t }, move: 0, end: max - top <= 0.5 };
    const dt = Math.min(MAX_DT, Math.max(0, (t - st.lastT) / 1000));
    let pos = st.pos;
    if (Math.abs(top - st.lastTop) > FOLLOW) pos = top; // scrolled by hand (or the page moved): carry on from there
    pos = Math.min(Math.max(max, 0), pos + speed * dt);
    const target = Math.min(max, Math.floor(pos + 1e-6));
    const move = Math.max(0, target - top);
    const end = max - pos <= 0.5;
    return { st: { pos, lastTop: top + move, lastT: t }, move, end };
  }

  // Candidates: { kind: 'page' | 'panel', max, area } (area = visible size of a panel). The page wins when it can
  // scroll; otherwise the biggest visible panel that can scroll; null if nothing scrolls.
  function pickScroller(cands) {
    const ok = (cands || []).filter(c => c && num(c.max) && c.max > 1);
    const pageC = ok.find(c => c.kind === 'page');
    if (pageC) return pageC;
    let best = null;
    for (const c of ok) if (c.kind === 'panel' && (!best || (c.area || 0) > (best.area || 0))) best = c;
    return best;
  }
  const scrollsY = overflowY => /^(auto|scroll|overlay)$/.test(String(overflowY || ''));

  const isTyping = t => !!t && (t.editable || /^(TEXTAREA|SELECT)$/.test(t.tag || '') || (t.tag === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/i.test(t.type || '')) || /^(textbox|searchbox|combobox|slider|spinbutton)$/.test(t.role || ''));

  // Keys the scroller takes while it is on the page.
  function keyAction(e) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey || e.typing) return null;
    if (e.key === 'Escape') return { type: 'stop' };
    if (e.key === ' ' || e.key === 'Spacebar') return e.repeat ? { type: 'none' } : { type: 'toggle' };
    if (e.key === 'ArrowUp') return { type: 'faster' };
    if (e.key === 'ArrowDown') return { type: 'slower' };
    return null;
  }

  // "about 45 s", "about 2 min 30 s", "about 14 min"; "less than a second".
  function timeLeft(px, speed) {
    if (!num(px) || px <= 0.5) return 'less than a second';
    const s = Math.round(px / nearestSpeed(speed));
    if (s < 1) return 'less than a second';
    if (s < 60) return `about ${s} s`;
    if (s < 600) { const m = Math.floor(s / 60), r = Math.round((s % 60) / 10) * 10; return r === 60 ? `about ${m + 1} min` : r ? `about ${m} min ${r} s` : `about ${m} min`; }
    return `about ${Math.round(s / 60)} min`;
  }

  // Popup status line for a scroller state (or none).
  function summary(st) {
    if (!st || !st.on) {
      if (st && st.reason === 'noscroll') return 'This page has nothing to scroll. Open a longer page and try again.';
      if (st && st.reason === 'end') return 'Already at the end of the page. Scroll up and press Start again.';
      return 'Choose a speed and press Start. Space pauses, ↑ / ↓ change the speed, Esc stops.';
    }
    const where = st.scroller === 'panel' ? 'the panel' : 'the page';
    if (st.counting) return `Starting in ${st.counting} s…`;
    if (st.end) return `Reached the end of ${where}. Scroll up and press Resume to go on.`;
    const left = timeLeft(st.remaining, st.speed);
    if (st.paused) return `Paused at ${speedText(st.speed)} · ${left} to the end of ${where}. Space or Resume goes on.`;
    return `Scrolling at ${speedText(st.speed)} · ${left} to the end of ${where}.`;
  }
  // Text on the on-page control.
  function barText(st) {
    if (st.counting) return `Starting in ${st.counting}…`;
    if (st.end) return 'End of page';
    return st.paused ? `Paused · ${speedText(st.speed)}` : speedText(st.speed);
  }
  const HINT = 'Auto-Scroll Reader: Space pauses · ↑ faster · ↓ slower · Esc stops';

  return { SPEEDS, DEFAULTS, COUNTDOWN, MAX_DT, FOLLOW, HINT, normalize, nearestSpeed, speedIndex, faster, slower, speedText, tick, pickScroller, scrollsY, isTyping, keyAction, timeLeft, summary, barText };
});
