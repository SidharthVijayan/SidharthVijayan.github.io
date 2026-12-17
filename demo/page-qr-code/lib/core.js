// Page QR Code core: a self-contained QR code encoder (ISO/IEC 18004, byte mode, versions 1-40,
// error correction levels L/M/Q/H, all 8 masks with the standard penalty rules) plus the small helpers
// the popup uses (SVG text, canvas drawing, file names, notes about addresses a phone can't open).
// Pure functions, no DOM access, no network. Loaded by the popup and by the unit tests.
'use strict';
(function (root) {
  const LEVELS = ['L', 'M', 'Q', 'H'];
  const FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };
  const RECOVERY = { L: '7%', M: '15%', Q: '25%', H: '30%' };
  // Error correction codewords per block, and number of blocks, for versions 1..40 (index 0 unused).
  const ECC_PER_BLOCK = {
    L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  };
  const BLOCKS = {
    L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  };
  const MAX_INPUT = 4000; // characters accepted in the text box (a QR code holds at most 2,953 bytes)

  // ---------- text -> bytes ----------
  function utf8(text) {
    const out = [];
    const s = String(text);
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
      }
      if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // lone surrogate
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return out;
  }

  // ---------- sizes ----------
  const sizeOf = v => v * 4 + 17;
  function rawModules(v) { // modules available for data + ECC after function patterns
    let n = (16 * v + 128) * v + 64;
    if (v >= 2) {
      const a = Math.floor(v / 7) + 2;
      n -= (25 * a - 10) * a - 55;
      if (v >= 7) n -= 36;
    }
    return n;
  }
  const dataCodewords = (v, ecl) => Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[ecl][v] * BLOCKS[ecl][v];
  const countBits = v => v < 10 ? 8 : 16;
  // Largest number of bytes that fit in one byte-mode segment.
  function capacity(v, ecl) {
    const bits = dataCodewords(v, ecl) * 8 - 4 - countBits(v);
    return Math.min(Math.floor(bits / 8), (1 << countBits(v)) - 1);
  }

  // ---------- Reed-Solomon over GF(256), polynomial 0x11D ----------
  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }
  function rsDivisor(degree) {
    const r = new Array(degree).fill(0);
    r[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        r[j] = gfMul(r[j], root);
        if (j + 1 < degree) r[j] ^= r[j + 1];
      }
      root = gfMul(root, 2);
    }
    return r;
  }
  function rsRemainder(data, divisor) {
    const r = new Array(divisor.length).fill(0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      for (let i = 0; i < r.length; i++) r[i] ^= gfMul(divisor[i], f);
    }
    return r;
  }

  // ---------- data codewords ----------
  function makeCodewords(bytes, v, ecl) {
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); // byte mode
    put(bytes.length, countBits(v));
    for (const b of bytes) put(b, 8);
    const cap = dataCodewords(v, ecl) * 8;
    put(0, Math.min(4, cap - bits.length)); // terminator
    put(0, (8 - bits.length % 8) % 8);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((a, b) => a << 1 | b, 0));
    return words;
  }
  function addEcc(data, v, ecl) {
    const nBlocks = BLOCKS[ecl][v], eccLen = ECC_PER_BLOCK[ecl][v];
    const raw = Math.floor(rawModules(v) / 8);
    const nShort = nBlocks - raw % nBlocks, shortLen = Math.floor(raw / nBlocks);
    const div = rsDivisor(eccLen);
    const blocks = [];
    for (let i = 0, k = 0; i < nBlocks; i++) {
      const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
      k += dat.length;
      const ecc = rsRemainder(dat, div);
      if (i < nShort) dat.push(-1); // placeholder so all blocks have equal length
      blocks.push(dat.concat(ecc));
    }
    const out = [];
    for (let i = 0; i < blocks[0].length; i++) {
      for (let j = 0; j < blocks.length; j++) {
        if (i !== shortLen - eccLen || j >= nShort) out.push(blocks[j][i]);
      }
    }
    return out;
  }

  // ---------- matrix ----------
  function alignmentPositions(v) {
    if (v === 1) return [];
    const n = Math.floor(v / 7) + 2;
    const step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    const out = [6];
    for (let pos = sizeOf(v) - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
    return out;
  }
  function Matrix(v) {
    const size = sizeOf(v);
    const m = [], fn = [];
    for (let y = 0; y < size; y++) { m.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    return { v, size, m, fn };
  }
  function setFn(M, x, y, dark) { M.m[y][x] = dark; M.fn[y][x] = true; }
  function drawFunctionPatterns(M) {
    const { size, v } = M;
    for (let i = 0; i < size; i++) { setFn(M, 6, i, i % 2 === 0); setFn(M, i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) setFn(M, x, y, d !== 2 && d !== 4);
      }
    }
    const al = alignmentPositions(v), n = al.length;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        setFn(M, al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    drawFormat(M, 'L', 0); // reserve the format areas; real bits are drawn after masking
    if (v >= 7) {
      let rem = v;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = v << 12 | rem;
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3);
        setFn(M, a, b, dark); setFn(M, b, a, dark);
      }
    }
  }
  function formatBits(ecl, mask) {
    const data = FORMAT_BITS[ecl] << 3 | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return (data << 10 | rem) ^ 0x5412;
  }
  function drawFormat(M, ecl, mask) {
    const bits = formatBits(ecl, mask), size = M.size;
    const bit = i => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) setFn(M, 8, i, bit(i));
    setFn(M, 8, 7, bit(6)); setFn(M, 8, 8, bit(7)); setFn(M, 7, 8, bit(8));
    for (let i = 9; i < 15; i++) setFn(M, 14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setFn(M, size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setFn(M, 8, size - 15 + i, bit(i));
    setFn(M, 8, size - 8, true); // the always-dark module
  }
  function placeCodewords(M, words) {
    const size = M.size;
    let i = 0;
    const total = words.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
          if (!M.fn[y][x] && i < total) { M.m[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
        }
      }
    }
  }
  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x, y) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
    (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
  ];
  function applyMask(M, k) {
    const f = MASKS[k];
    for (let y = 0; y < M.size; y++) for (let x = 0; x < M.size; x++) if (!M.fn[y][x] && f(x, y)) M.m[y][x] = !M.m[y][x];
  }

  // ---------- penalty (rules N1-N4 of the standard) ----------
  function penalty(m) {
    const size = m.length;
    let score = 0;
    const lineScore = get => {
      let s = 0;
      for (let a = 0; a < size; a++) {
        let color = false, run = 0;
        const hist = [0, 0, 0, 0, 0, 0, 0];
        const push = len => { if (hist[0] === 0) len += size; hist.pop(); hist.unshift(len); };
        const finder = () => {
          const n = hist[1];
          const core = n > 0 && hist[2] === n && hist[3] === n * 3 && hist[4] === n && hist[5] === n;
          return (core && hist[0] >= n * 4 && hist[6] >= n ? 1 : 0) + (core && hist[6] >= n * 4 && hist[0] >= n ? 1 : 0);
        };
        for (let b = 0; b < size; b++) {
          const c = get(a, b);
          if (c === color) {
            run++;
            if (run === 5) s += 3; else if (run > 5) s++;
          } else {
            push(run);
            if (!color) s += finder() * 40;
            color = c; run = 1;
          }
        }
        if (color) { push(run); run = 0; }
        run += size; push(run);
        s += finder() * 40;
      }
      return s;
    };
    score += lineScore((a, b) => m[a][b]); // rows
    score += lineScore((a, b) => m[b][a]); // columns
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
    }
    let dark = 0;
    for (const row of m) for (const c of row) if (c) dark++;
    const total = size * size;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  }

  // ---------- encode ----------
  // opts: { level: 'L'|'M'|'Q'|'H' (default M), mask: 0-7 or -1 (auto), minVersion }
  function encode(text, opts) {
    const o = opts || {};
    const level = LEVELS.includes(o.level) ? o.level : 'M';
    const s = String(text == null ? '' : text);
    if (!s.length) return { ok: false, reason: 'empty', level };
    const bytes = utf8(s);
    let v = Math.max(1, Math.min(40, o.minVersion || 1));
    while (v <= 40 && capacity(v, level) < bytes.length) v++;
    if (v > 40) return { ok: false, reason: 'too-long', level, bytes: bytes.length, max: capacity(40, level) };
    const words = addEcc(makeCodewords(bytes, v, level), v, level);
    const M = Matrix(v);
    drawFunctionPatterns(M);
    placeCodewords(M, words);
    let mask = Number.isInteger(o.mask) && o.mask >= 0 && o.mask <= 7 ? o.mask : -1;
    if (mask < 0) {
      let best = Infinity;
      for (let k = 0; k < 8; k++) {
        applyMask(M, k); drawFormat(M, level, k);
        const p = penalty(M.m);
        if (p < best) { best = p; mask = k; }
        applyMask(M, k); // undo (XOR)
      }
    }
    applyMask(M, mask); drawFormat(M, level, mask);
    return { ok: true, version: v, size: M.size, level, mask, bytes: bytes.length, chars: s.length, modules: M.m };
  }

  // ---------- output helpers ----------
  const rowsText = qr => qr.modules.map(r => r.map(c => c ? '1' : '0').join(''));

  // Integer pixels per module so a download is close to (never above, unless too small) the target size.
  function pngSize(qr, target, border) {
    const b = border == null ? 4 : border, n = qr.size + 2 * b;
    const scale = Math.max(1, Math.floor(target / n));
    return { scale, px: scale * n, border: b };
  }
  // Paints white background and dark modules (runs merged per row) onto a 2D canvas context.
  function drawTo(ctx, qr, scale, border) {
    const b = border == null ? 4 : border, n = qr.size + 2 * b;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, n * scale, n * scale);
    ctx.fillStyle = '#000000';
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (!qr.modules[y][x]) continue;
        let e = x;
        while (e + 1 < qr.size && qr.modules[y][e + 1]) e++;
        ctx.fillRect((x + b) * scale, (y + b) * scale, (e - x + 1) * scale, scale);
        x = e;
      }
    }
  }
  function toSvg(qr, border) {
    const b = border == null ? 4 : border, n = qr.size + 2 * b;
    let d = '';
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (!qr.modules[y][x]) continue;
        let e = x;
        while (e + 1 < qr.size && qr.modules[y][e + 1]) e++;
        d += `M${x + b},${y + b}h${e - x + 1}v1h-${e - x + 1}z`;
        x = e;
      }
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * 8}" height="${n * 8}" shape-rendering="crispEdges">` +
      `<rect width="${n}" height="${n}" fill="#ffffff"/><path fill="#000000" d="${d}"/></svg>\n`;
  }

  function slugPart(s) {
    return String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9.]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  }
  function fileName(text, ext) {
    const s = String(text || '').trim();
    let base = '';
    const m = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(s);
    if (m) {
      const host = m[1].replace(/^[^@]*@/, '').replace(/:\d+$/, '').replace(/^www\./i, '');
      const path = m[2].split('/').filter(Boolean).slice(0, 3).join('-');
      base = slugPart(host) + (path ? '-' + slugPart(path.replace(/\.(html?|php|aspx?)$/i, '')) : '');
    } else {
      base = slugPart(s.split(/\s+/).slice(0, 5).join(' '));
    }
    base = base.slice(0, 60).replace(/[-.]+$/, '');
    return 'qr-' + (base || 'code') + '.' + (ext || 'png');
  }

  // Notes about text a phone may not be able to open.
  function notes(text) {
    const s = String(text || '').trim(), out = [];
    const m = /^([a-z][a-z0-9+.-]*):/i.exec(s);
    const scheme = m ? m[1].toLowerCase() : '';
    if (scheme === 'http' || scheme === 'https') {
      let host = '';
      try { host = new URL(s).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch (e) { host = ''; }
      if (/^(localhost|127(\.\d+){3}|::1|0\.0\.0\.0)$/.test(host) || /\.localhost$/.test(host)) {
        out.push({ kind: 'local', text: 'This points to this computer itself (' + host + '), so a phone that scans it won\'t open this page.' });
      } else if (/^(10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|169\.254(\.\d+){2})$/.test(host) || /\.(local|lan|home|internal|intranet|corp)$/.test(host) || (host && !host.includes('.') && !host.includes(':'))) {
        out.push({ kind: 'network', text: 'Local network address (' + host + '): opens only on a phone on the same network.' });
      }
    } else if (scheme === 'file') {
      out.push({ kind: 'file', text: 'A file:// address opens only on this computer. A phone can\'t open it.' });
    } else if (/^(chrome|chrome-extension|edge|about|view-source|devtools|blob|data|javascript)$/.test(scheme)) {
      out.push({ kind: 'browser', text: 'A ' + scheme + ': address works only inside a browser on this computer. A phone can\'t open it.' });
    }
    const n = utf8(s).length;
    if (n > 300) out.push({ kind: 'dense', text: 'Long text makes a dense code (' + n + ' bytes). If a phone struggles, choose level L, save a larger PNG or shorten it.' });
    return out;
  }

  function info(qr) {
    return 'Version ' + qr.version + ' · ' + qr.size + '×' + qr.size + ' · ' + qr.bytes + ' byte' + (qr.bytes === 1 ? '' : 's') +
      ' · level ' + qr.level + ' (survives ~' + RECOVERY[qr.level] + ' damage)';
  }
  function failMessage(r) {
    if (r.reason === 'empty') return 'Type or paste something to make a QR code.';
    if (r.reason === 'too-long') return 'Too long for a QR code at level ' + r.level + ': ' + r.bytes + ' bytes, the most is ' + r.max + '. ' + (r.level === 'L' ? 'Shorten the text.' : 'Choose a lower level or shorten the text.');
    if (r.reason === 'too-many-chars') return 'Text is limited to ' + MAX_INPUT + ' characters.';
    return 'Could not make a QR code.';
  }

  const api = { LEVELS, RECOVERY, MAX_INPUT, utf8, sizeOf, capacity, alignmentPositions, formatBits, gfMul, rsDivisor, rsRemainder, penalty, encode, rowsText, pngSize, drawTo, toSvg, fileName, notes, info, failMessage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.QrCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
