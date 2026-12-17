// Screen Colour Picker core: pure colour maths, no DOM, no chrome.*.
// Reads a colour written as HEX (#e11d48, #e11, #e11d4880), rgb()/rgba(), hsl()/hsla() or a CSS colour
// name, and writes it out as HEX, RGB and HSL. Also finds the nearest CSS colour name (CIE Lab distance)
// and keeps the list of recent picks. Used by the popup (browser) and by tests (Node).
(function (root) {
  'use strict';
  const MAX_HISTORY = 16;
  const FORMATS = ['hex', 'rgb', 'hsl'];
  const DEFAULTS = Object.freeze({ autoCopy: 'hex', upper: true });
  // The 148 CSS named colours (CSS Color Module Level 4), as 0xRRGGBB.
  const NAMES = {
    aliceblue: 0xf0f8ff, antiquewhite: 0xfaebd7, aqua: 0x00ffff, aquamarine: 0x7fffd4, azure: 0xf0ffff, beige: 0xf5f5dc,
    bisque: 0xffe4c4, black: 0x000000, blanchedalmond: 0xffebcd, blue: 0x0000ff, blueviolet: 0x8a2be2, brown: 0xa52a2a,
    burlywood: 0xdeb887, cadetblue: 0x5f9ea0, chartreuse: 0x7fff00, chocolate: 0xd2691e, coral: 0xff7f50,
    cornflowerblue: 0x6495ed, cornsilk: 0xfff8dc, crimson: 0xdc143c, cyan: 0x00ffff, darkblue: 0x00008b,
    darkcyan: 0x008b8b, darkgoldenrod: 0xb8860b, darkgray: 0xa9a9a9, darkgreen: 0x006400, darkgrey: 0xa9a9a9,
    darkkhaki: 0xbdb76b, darkmagenta: 0x8b008b, darkolivegreen: 0x556b2f, darkorange: 0xff8c00, darkorchid: 0x9932cc,
    darkred: 0x8b0000, darksalmon: 0xe9967a, darkseagreen: 0x8fbc8f, darkslateblue: 0x483d8b, darkslategray: 0x2f4f4f,
    darkslategrey: 0x2f4f4f, darkturquoise: 0x00ced1, darkviolet: 0x9400d3, deeppink: 0xff1493, deepskyblue: 0x00bfff,
    dimgray: 0x696969, dimgrey: 0x696969, dodgerblue: 0x1e90ff, firebrick: 0xb22222, floralwhite: 0xfffaf0,
    forestgreen: 0x228b22, fuchsia: 0xff00ff, gainsboro: 0xdcdcdc, ghostwhite: 0xf8f8ff, gold: 0xffd700,
    goldenrod: 0xdaa520, gray: 0x808080, green: 0x008000, greenyellow: 0xadff2f, grey: 0x808080, honeydew: 0xf0fff0,
    hotpink: 0xff69b4, indianred: 0xcd5c5c, indigo: 0x4b0082, ivory: 0xfffff0, khaki: 0xf0e68c, lavender: 0xe6e6fa,
    lavenderblush: 0xfff0f5, lawngreen: 0x7cfc00, lemonchiffon: 0xfffacd, lightblue: 0xadd8e6, lightcoral: 0xf08080,
    lightcyan: 0xe0ffff, lightgoldenrodyellow: 0xfafad2, lightgray: 0xd3d3d3, lightgreen: 0x90ee90, lightgrey: 0xd3d3d3,
    lightpink: 0xffb6c1, lightsalmon: 0xffa07a, lightseagreen: 0x20b2aa, lightskyblue: 0x87cefa, lightslategray: 0x778899,
    lightslategrey: 0x778899, lightsteelblue: 0xb0c4de, lightyellow: 0xffffe0, lime: 0x00ff00, limegreen: 0x32cd32,
    linen: 0xfaf0e6, magenta: 0xff00ff, maroon: 0x800000, mediumaquamarine: 0x66cdaa, mediumblue: 0x0000cd,
    mediumorchid: 0xba55d3, mediumpurple: 0x9370db, mediumseagreen: 0x3cb371, mediumslateblue: 0x7b68ee,
    mediumspringgreen: 0x00fa9a, mediumturquoise: 0x48d1cc, mediumvioletred: 0xc71585, midnightblue: 0x191970,
    mintcream: 0xf5fffa, mistyrose: 0xffe4e1, moccasin: 0xffe4b5, navajowhite: 0xffdead, navy: 0x000080,
    oldlace: 0xfdf5e6, olive: 0x808000, olivedrab: 0x6b8e23, orange: 0xffa500, orangered: 0xff4500, orchid: 0xda70d6,
    palegoldenrod: 0xeee8aa, palegreen: 0x98fb98, paleturquoise: 0xafeeee, palevioletred: 0xdb7093, papayawhip: 0xffefd5,
    peachpuff: 0xffdab9, peru: 0xcd853f, pink: 0xffc0cb, plum: 0xdda0dd, powderblue: 0xb0e0e6, purple: 0x800080,
    rebeccapurple: 0x663399, red: 0xff0000, rosybrown: 0xbc8f8f, royalblue: 0x4169e1, saddlebrown: 0x8b4513,
    salmon: 0xfa8072, sandybrown: 0xf4a460, seagreen: 0x2e8b57, seashell: 0xfff5ee, sienna: 0xa0522d, silver: 0xc0c0c0,
    skyblue: 0x87ceeb, slateblue: 0x6a5acd, slategray: 0x708090, slategrey: 0x708090, snow: 0xfffafa,
    springgreen: 0x00ff7f, steelblue: 0x4682b4, tan: 0xd2b48c, teal: 0x008080, thistle: 0xd8bfd8, tomato: 0xff6347,
    turquoise: 0x40e0d0, violet: 0xee82ee, wheat: 0xf5deb3, white: 0xffffff, whitesmoke: 0xf5f5f5, yellow: 0xffff00,
    yellowgreen: 0x9acd32,
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round = (v, dp = 0) => { const f = 10 ** dp; return Math.round((v + Number.EPSILON) * f) / f; };
  const fromInt = n => ({ r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 });

  // ---------- reading ----------
  const NUM = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?';
  function hexToRgb(h) {
    h = h.replace(/^#/, '');
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) return null;
    const n = parseInt(h.slice(0, 6), 16);
    const c = fromInt(n);
    if (h.length === 8) c.a = round(parseInt(h.slice(6), 16) / 255, 3);
    return c;
  }
  // An rgb() channel: 0-255 or a percentage.
  function channel(s) {
    const m = s.match(new RegExp(`^(${NUM})(%?)$`, 'i'));
    if (!m) return null;
    const v = parseFloat(m[1]);
    return clamp(Math.round(m[2] ? v * 255 / 100 : v), 0, 255);
  }
  function alpha(s) {
    if (s === undefined) return 1;
    const m = s.match(new RegExp(`^(${NUM})(%?)$`, 'i'));
    if (!m) return null;
    return round(clamp(parseFloat(m[1]) / (m[2] ? 100 : 1), 0, 1), 3);
  }
  function hue(s) {
    const m = s.match(new RegExp(`^(${NUM})(deg|turn|rad|grad)?$`, 'i'));
    if (!m) return null;
    let v = parseFloat(m[1]);
    const u = (m[2] || 'deg').toLowerCase();
    if (u === 'turn') v *= 360; else if (u === 'rad') v = v * 180 / Math.PI; else if (u === 'grad') v *= 0.9;
    return ((v % 360) + 360) % 360;
  }
  function pct(s) {
    const m = s.match(new RegExp(`^(${NUM})%?$`, 'i'));
    return m ? clamp(parseFloat(m[1]), 0, 100) : null;
  }
  // Splits "225, 29, 72, 0.5" or "225 29 72 / 50%" into parts plus an optional alpha.
  function parts(inner) {
    inner = inner.trim();
    let a;
    if (inner.includes('/')) { const [x, y] = inner.split('/'); inner = x.trim(); a = y.trim(); }
    const p = inner.includes(',') ? inner.split(',').map(x => x.trim()) : inner.split(/\s+/);
    if (p.length === 4 && a === undefined) a = p.pop();
    return p.length === 3 && p.every(Boolean) ? { p, a } : null;
  }

  function parse(text) {
    if (typeof text !== 'string') return null;
    const s = text.trim().replace(/;$/, '').trim().toLowerCase();
    if (!s) return null;
    let m;
    if ((m = s.match(/^#([0-9a-f]{3,8})$/)) && [3, 4, 6, 8].includes(m[1].length)) return hexToRgb(m[1]);
    if (/^([0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return hexToRgb(s); // HEX without the #
    if (Object.prototype.hasOwnProperty.call(NAMES, s.replace(/\s+/g, ''))) return fromInt(NAMES[s.replace(/\s+/g, '')]);
    if ((m = s.match(/^rgba?\(\s*([^)]*)\)$/))) {
      const q = parts(m[1]); if (!q) return null;
      const [r, g, b] = q.p.map(channel), a = alpha(q.a);
      return [r, g, b, a].includes(null) ? null : { r, g, b, a };
    }
    if ((m = s.match(/^hsla?\(\s*([^)]*)\)$/))) {
      const q = parts(m[1]); if (!q) return null;
      const h = hue(q.p[0]), sat = pct(q.p[1]), l = pct(q.p[2]), a = alpha(q.a);
      if ([h, sat, l, a].includes(null)) return null;
      return Object.assign(hslToRgb(h, sat, l), { a });
    }
    // Bare "225, 29, 72" (as copied from many design tools)
    if ((m = s.match(/^(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})$/))) {
      const v = m.slice(1, 4).map(Number);
      return v.every(x => x <= 255) ? { r: v[0], g: v[1], b: v[2], a: 1 } : null;
    }
    return null;
  }

  // ---------- conversions ----------
  function hslToRgb(h, s, l) {
    s /= 100; l /= 100;
    const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return { r: Math.round(f(0) * 255), g: Math.round(f(8) * 255), b: Math.round(f(4) * 255), a: 1 };
  }
  function rgbToHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return { h, s: s * 100, l: l * 100 };
  }

  const hex2 = n => n.toString(16).padStart(2, '0');
  function toHex(c, upper = true) {
    let h = '#' + hex2(c.r) + hex2(c.g) + hex2(c.b) + (c.a < 1 ? hex2(Math.round(c.a * 255)) : '');
    return upper ? h.toUpperCase() : h;
  }
  const fmtA = a => String(round(a, 2));
  function toRgb(c) {
    return c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${fmtA(c.a)})` : `rgb(${c.r}, ${c.g}, ${c.b})`;
  }
  // HSL rounded to whole numbers; the hue of a grey is 0.
  function hslParts(c) {
    const { h, s, l } = rgbToHsl(c);
    let H = Math.round(h) % 360;
    const S = Math.round(s), L = Math.round(l);
    if (!S) H = 0;
    return { h: H, s: S, l: L };
  }
  function toHsl(c) {
    const { h, s, l } = hslParts(c);
    return c.a < 1 ? `hsla(${h}, ${s}%, ${l}%, ${fmtA(c.a)})` : `hsl(${h}, ${s}%, ${l}%)`;
  }
  function format(c, fmt, opts = {}) {
    if (fmt === 'rgb') return toRgb(c);
    if (fmt === 'hsl') return toHsl(c);
    return toHex(c, opts.upper !== false);
  }

  // ---------- nearest colour name (CIE76 distance in Lab) ----------
  function toLab({ r, g, b }) {
    const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const R = lin(r), G = lin(g), B = lin(b);
    const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
    const y = (R * 0.2126 + G * 0.7152 + B * 0.0722);
    const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  }
  const LABS = Object.entries(NAMES)
    .filter(([n]) => !/grey/.test(n) && n !== 'aqua' && n !== 'fuchsia') // one name per colour: gray, cyan, magenta
    .map(([n, v]) => [n, v, toLab(fromInt(v))]);
  function nearestName(c) {
    const lab = toLab(c);
    let best = null;
    for (const [name, v, l] of LABS) {
      const d = Math.hypot(lab[0] - l[0], lab[1] - l[1], lab[2] - l[2]);
      if (!best || d < best.distance) best = { name, value: v, distance: d };
    }
    const exact = best.value === ((c.r << 16) | (c.g << 8) | c.b);
    return { name: best.name, exact, distance: round(best.distance, 1) };
  }
  function nameText(c) {
    const n = nearestName(c);
    return n.exact ? `CSS name: ${n.name}` : `Closest CSS name: ${n.name}`;
  }

  // ---------- everything the popup shows ----------
  function describe(c, opts = {}) {
    return {
      hex: toHex(c, opts.upper !== false), rgb: toRgb(c), hsl: toHsl(c), name: nameText(c),
      swatch: toRgb(c), dark: toLab(c)[0] < 55,
    };
  }
  function summary(c, opts = {}) {
    const d = describe(c, opts);
    return [`HEX ${d.hex}`, `RGB ${d.rgb}`, `HSL ${d.hsl}`].join('\n');
  }

  // ---------- recent picks ----------
  // Newest first, no duplicates (a repeat moves to the front), at most MAX_HISTORY. Only the colour and the
  // time are kept, never the page.
  function addToHistory(list, c, at) {
    const hex = toHex(Object.assign({}, c, { a: 1 }), false);
    const out = [{ hex, at }].concat((Array.isArray(list) ? list : []).filter(x => x && x.hex !== hex));
    return out.slice(0, MAX_HISTORY);
  }
  function cleanHistory(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.filter(x => x && typeof x.hex === 'string' && /^#[0-9a-f]{6}$/.test(x.hex) && !seen.has(x.hex) && seen.add(x.hex))
      .map(x => ({ hex: x.hex, at: Number.isFinite(x.at) ? x.at : 0 })).slice(0, MAX_HISTORY);
  }
  function sanitize(s) {
    s = s && typeof s === 'object' ? s : {};
    return {
      autoCopy: FORMATS.includes(s.autoCopy) || s.autoCopy === 'off' ? s.autoCopy : DEFAULTS.autoCopy,
      upper: typeof s.upper === 'boolean' ? s.upper : DEFAULTS.upper,
    };
  }

  const api = {
    MAX_HISTORY, FORMATS, DEFAULTS, NAMES,
    parse, hexToRgb, hslToRgb, rgbToHsl, hslParts, toHex, toRgb, toHsl, format, toLab, nearestName, nameText,
    describe, summary, addToHistory, cleanHistory, sanitize,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ColourCore = api;
})(typeof self !== 'undefined' ? self : this);
