// Video Speed Controller: pure logic, no chrome.* and no DOM. Loads in the popup (<script>), in the page's
// isolated world (injected file, to set the speed of the page's videos) and in Node tests (require).
// Speeds run from 0.25x to 4x. Keys S and D step down/up by 0.1x (snapped to the nearest 0.05x), R switches
// between 1x and the last other speed. parse() reads what people type ("1.5", "1,5", "1.5x", "150%").
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpeedCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN = 0.25, MAX = 4, STEP = 0.1;
  const PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  const KEYS = { s: 'slower', d: 'faster', r: 'reset' };

  // Two decimals, no float noise (1.1 + 0.1 = 1.2, not 1.2000000000000002).
  const tidy = r => Math.round(r * 100) / 100;
  const clamp = r => {
    const n = Number(r);
    if (!Number.isFinite(n)) return 1;
    return tidy(Math.min(MAX, Math.max(MIN, n)));
  };
  // Step from the current speed, snapped to 0.05 so 1.33 -> 1.45 (not 1.43) after D.
  const step = (r, dir) => clamp(Math.round((clamp(r) + (dir < 0 ? -STEP : STEP)) * 20) / 20);

  // Text people type: "1.5", "1,5", "1.5x", "1.5 ×", "x2", "150%". Returns a number in range, or null.
  function parse(s) {
    let t = String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
    if (!t) return null;
    let pct = false;
    if (t.endsWith('%')) { pct = true; t = t.slice(0, -1); }
    t = t.replace(/^[x×]/, '').replace(/[x×]$/, '');
    if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
    let n = parseFloat(t);
    if (pct) n /= 100;
    if (!(n >= MIN - 1e-9 && n <= MAX + 1e-9)) return null;
    return tidy(n);
  }

  // "1×", "1.5×", "1.25×", "0.25×".
  const format = r => String(tidy(r)) + '\u00d7';

  // What R does: from any speed other than 1x go to 1x; from 1x go back to the last other speed.
  const toggle = (cur, last) => (Math.abs(clamp(cur) - 1) > 0.001 ? 1 : clamp(last || 1));

  // The keyboard shortcut a page keydown means, or null. Keys with Ctrl, Alt or Cmd, and keys typed into
  // a text box, text area, list box or editable text are left to the page.
  function keyAction(e, inText) {
    if (!e || e.ctrlKey || e.altKey || e.metaKey || inText) return null;
    if (e.repeat && String(e.key).toLowerCase() === 'r') return null;
    return KEYS[String(e.key || '').toLowerCase()] || null;
  }

  // The new speed for an action from the current one (and the last other speed for R).
  function next(action, cur, last) {
    if (action === 'slower') return step(cur, -1);
    if (action === 'faster') return step(cur, 1);
    if (action === 'reset') return toggle(cur, last);
    return clamp(cur);
  }

  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function time(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(x).padStart(2, '0');
  }
  // One line for the popup list: "Video 1 · 1280×720 · 3:20 · playing · 1.5×".
  function describe(m, i) {
    const bits = [`${m.kind === 'audio' ? 'Audio' : 'Video'} ${i + 1}`];
    if (m.kind !== 'audio' && m.w && m.h) bits.push(`${m.w}\u00d7${m.h}`);
    const t = m.live ? 'live' : time(m.duration);
    if (t) bits.push(t);
    bits.push(m.ended ? 'ended' : m.paused ? 'paused' : 'playing');
    if (m.where) bits.push(m.where);
    bits.push(format(m.rate));
    return bits.join(' \u00b7 ');
  }
  // How long a video takes at a speed: "3:20 at 1×, 2:13 at 1.5×".
  const saved = (duration, r) => (Number.isFinite(duration) && duration > 0 ? time(duration / clamp(r)) : '');

  // Whether a video is big enough and on screen to carry the badge (skips tiny previews and hidden players).
  const badgeable = (r, vw, vh) => !!r && r.width >= 120 && r.height >= 68 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;

  return { badgeable, MIN, MAX, STEP, PRESETS, KEYS, clamp, step, parse, format, toggle, keyAction, next, plural, time, describe, saved, tidy };
});
