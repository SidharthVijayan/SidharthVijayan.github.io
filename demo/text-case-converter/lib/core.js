// Text Case Converter: pure logic, no chrome.* and no DOM. Loads in the popup (<script>), in the page's isolated
// world (injected file, to change the selected text in place) and in Node tests (require).
// convert(text, mode, opts) returns the text in UPPERCASE, lowercase, Title Case, Sentence case or Capitalize Each
// Word. It works out one action per character (make upper, make lower, keep), so convertParts() can change text
// that is split over several pieces (the text nodes of a rich-text editor, where bold or links break the text)
// with the same result as converting the joined text, and without touching the pieces' formatting.
// Mixed-case words (iPhone, McDonald) and short capital words standing alone (SEO, NASA) are kept as written
// unless the text is mostly capitals or opts.keepCaps is false (capital words in a row are shouting and change); web addresses, emails, #hashtags and @mentions are never changed by the word
// modes. Dotted abbreviations (e.g., U.S.) stay as written. Title Case keeps short words (a, of, the, and…) lowercase except at the start or end of a title or after
// a colon or full stop. Lengths are counted in characters as JavaScript strings count them (UTF-16).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CaseCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MODES = [
    { key: 'upper', label: 'UPPERCASE', keyHint: 'U', name: 'UPPERCASE' },
    { key: 'lower', label: 'lowercase', keyHint: 'L', name: 'lowercase' },
    { key: 'title', label: 'Title Case', keyHint: 'T', name: 'Title Case' },
    { key: 'sentence', label: 'Sentence case', keyHint: 'S', name: 'Sentence case' },
    { key: 'capitalize', label: 'Capitalize Each Word', keyHint: 'C', name: 'Capitalize Each Word' },
  ];
  const MODE = Object.fromEntries(MODES.map(m => [m.key, m]));
  const MAX = 100000;
  // Short words kept lowercase inside a title (articles, short conjunctions and prepositions), as in AP and Chicago.
  const SMALL = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'as', 'at', 'by', 'in', 'of', 'off', 'on', 'per', 'to', 'up', 'via', 'vs', 'v', 'en', 'de']);
  // Abbreviations whose full stop does not end a sentence.
  // (Ambiguous ones such as "etc." and "no." are treated as ending a sentence.)
  const ABBR = new Set(['vs', 'approx', 'mr', 'mrs', 'ms', 'dr', 'prof', 'fig', 'cf']);

  const isLetter = c => /\p{L}/u.test(c);
  const isUpper = c => c !== c.toLowerCase() && c === c.toUpperCase();
  const isLower = c => c !== c.toUpperCase() && c === c.toLowerCase();
  // Words: letters, marks and digits, with inner apostrophes (don't, rock’n’roll). Hyphens split words, so each part
  // of state-of-the-art is its own word.
  const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
  // Never changed by the word modes: web addresses, emails, file-like names with a dot inside, #hashtags, @mentions.
  const PROTECT = /\b(?:https?:\/\/|www\.)[^\s<>"]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?:^|(?<=[\s(]))[#@][\p{L}\p{N}_]+/gu;

  // Code points of a string with their UTF-16 offsets.
  function points(s) {
    const out = [];
    for (let i = 0; i < s.length;) { const c = String.fromCodePoint(s.codePointAt(i)); out.push({ c, i }); i += c.length; }
    return out;
  }

  // Mostly capitals (shouting): more than half the cased letters are capitals. Then capitals inside words are not
  // kept, because they say nothing about acronyms.
  function mostlyCaps(s) {
    let up = 0, low = 0;
    for (const c of s) { if (isUpper(c)) up++; else if (isLower(c)) low++; }
    return up + low > 0 && up > low;
  }
  // A word with a capital after its first letter (NASA, SEO, iPhone, McDonald, 3D).
  const hasInnerCap = w => { const p = [...w]; return p.slice(1).some(isUpper); };
  const cased = w => [...w].filter(c => isUpper(c) || isLower(c));
  const allCaps = w => { const c = cased(w); return c.length >= 2 && c.every(isUpper); };
  const singleCap = w => { const c = cased(w); return c.length === 1 && isUpper(c[0]); };
  // Which words to keep as written: mixed-case words (iPhone, McDonald, YouTube) and short capital words standing
  // alone (SEO, NASA). Capital words in a row (AVOID ALL CAPS) are shouting, not acronyms, so they are converted.
  function keptWords(words) {
    const kind = words.map(wd => allCaps(wd.w) ? 'caps' : singleCap(wd.w) ? 'one' : 'other');
    const near = (k, step) => { for (let j = k + step; j >= 0 && j < words.length; j += step) if (kind[j] !== 'one') return kind[j]; return null; };
    return words.map((wd, k) => {
      if (kind[k] === 'caps') return near(k, -1) !== 'caps' && near(k, 1) !== 'caps' && cased(wd.w).length <= 6;
      return hasInnerCap(wd.w) && !allCaps(wd.w);
    });
  }

  // One action per UTF-16 offset of the start of each code point: 'U' upper, 'L' lower, 'K' keep.
  function plan(text, mode, opts) {
    opts = Object.assign({ keepCaps: true }, opts || {});
    if (!MODE[mode]) throw new Error('unknown mode ' + mode);
    const ops = new Array(text.length).fill('K');
    const pts = points(text);
    if (mode === 'upper' || mode === 'lower') { for (const p of pts) ops[p.i] = mode === 'upper' ? 'U' : 'L'; return ops; }
    // Word modes: lower everything, then raise first letters; protected spans and kept words stay as written.
    for (const p of pts) ops[p.i] = 'L';
    const protectedAt = new Array(text.length).fill(false);
    for (const m of text.matchAll(PROTECT)) for (let i = m.index; i < m.index + m[0].length; i++) protectedAt[i] = true;
    const keep = opts.keepCaps && !mostlyCaps(text);
    const words = [];
    for (const m of text.matchAll(WORD)) words.push({ w: m[0], a: m.index, b: m.index + m[0].length });
    const kept = keep ? keptWords(words) : [];
    for (let k = 0; k < words.length; k++) {
      const wd = words[k];
      if (protectedAt[wd.a]) { for (let i = wd.a; i < wd.b; i++) ops[i] = 'K'; continue; }
      // Dotted abbreviations such as e.g., i.e., U.S. and a.m. stay as written.
      if ([...wd.w].length === 1 && text[wd.b] === '.' && (text[wd.a - 1] === '.' || /^\.\p{L}\./u.test(text.slice(wd.b, wd.b + 3)))) { for (let i = wd.a; i < wd.b; i++) ops[i] = 'K'; continue; }
      if (keep && kept[k]) { for (let i = wd.a; i < wd.b; i++) ops[i] = 'K'; continue; }
      const prev = words[k - 1], next = words[k + 1];
      const gapBefore = prev ? text.slice(prev.b, wd.a) : null;
      const gapAfter = next ? text.slice(wd.b, next.a) : null;
      const low = wd.w.toLowerCase();
      let raise;
      if (mode === 'capitalize') raise = true;
      else if (mode === 'title') {
        const start = !prev || /[!?:;—–\n]|\s[-–]\s/.test(gapBefore) || sentenceBreak(text, prev, gapBefore);
        const end = !next || /[.!?:;—–\n]|\s[-–]\s/.test(gapAfter);
        raise = start || end || !SMALL.has(low);
      } else { // sentence
        raise = !prev || sentenceBreak(text, prev, gapBefore);
      }
      if (low === 'i' || /^i['’](m|d|ll|ve)$/.test(low)) raise = mode !== 'lower'; // the pronoun I, I'm, I'll
      if (raise) {
        // Raise the first letter, unless the word starts with a digit (21st, 3pm stay as they are).
        const first = points(wd.w)[0];
        if (isLetter(first.c)) ops[wd.a] = 'U';
      }
    }
    for (let i = 0; i < text.length; i++) if (protectedAt[i]) ops[i] = 'K';
    return ops;
  }
  // The full stop before this gap belongs to an abbreviation (Dr., vs., or a dotted one such as e.g. / i.e.).
  function abbrBefore(text, prev, gap) {
    if (gap[0] !== '.' || /^\.\./.test(gap)) return false;
    const w = prev.w.toLowerCase();
    if (ABBR.has(w)) return true;
    return [...prev.w].length === 1 && text[prev.a - 1] === '.';
  }
  // A new sentence starts after . ! ? (closing quotes or brackets allowed, then a space) or after a line break.
  // An ellipsis (... or …) does not end a sentence.
  function sentenceBreak(text, prev, gap) {
    if (/\n/.test(gap)) return true;
    if (/[!?][\s"'”’)\]]*\s/.test(gap)) return true;
    if (/(^|[^.])\.[\s"'”’)\]]*\s/.test(gap) && !/\.\.|…/.test(gap)) return !abbrBefore(text, prev, gap);
    return false;
  }

  // Applies a plan to one stretch of the text. Greek capital sigma becomes final ς at the end of a word.
  function applyOps(text, ops, from, to, ctx) {
    let out = '';
    for (let i = from; i < to;) {
      const c = String.fromCodePoint(text.codePointAt(i));
      const op = ops[i];
      if (op === 'U') out += c.toUpperCase();
      else if (op === 'L') {
        if (c === 'Σ') {
          const before = i > 0 && isLetter(String.fromCodePoint(ctx.codePointAt(i - 1 >= 0 && /[\uDC00-\uDFFF]/.test(ctx[i - 1]) ? i - 2 : i - 1)));
          const nx = ctx[i + 1];
          out += before && !(nx && isLetter(String.fromCodePoint(ctx.codePointAt(i + 1)))) ? 'ς' : 'σ';
        } else out += c.toLowerCase();
      } else out += c;
      i += c.length;
    }
    return out;
  }

  function convert(text, mode, opts) {
    text = String(text);
    return applyOps(text, plan(text, mode, opts), 0, text.length, text);
  }

  // parts: strings (pieces of one text, in order); joins: what separates part k from part k+1 for reading the text
  // (for example "\n" between paragraphs; '' when they run on), never written back. Returns the converted parts.
  function convertParts(parts, mode, opts, joins) {
    joins = joins || [];
    let ctx = '';
    const spans = [];
    parts.forEach((p, k) => { spans.push([ctx.length, ctx.length + p.length]); ctx += p; if (k < parts.length - 1) ctx += joins[k] || ''; });
    const ops = plan(ctx, mode, opts);
    return spans.map(([a, b]) => applyOps(ctx, ops, a, b, ctx));
  }

  // How many characters differ (by position over the shorter text, plus any length change).
  function changedCount(a, b) {
    const pa = [...a], pb = [...b];
    let n = Math.abs(pa.length - pb.length);
    for (let i = 0; i < Math.min(pa.length, pb.length); i++) if (pa[i] !== pb[i]) n++;
    return n;
  }

  const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : (many || one + 's')}`;
  // A short one-line preview: line breaks shown as ⏎, cut in the middle if long.
  function preview(s, max) {
    max = max || 160;
    const t = String(s).replace(/\r?\n/g, ' ⏎ ').replace(/\s+/g, ' ');
    const p = [...t];
    if (p.length <= max) return t;
    const h = Math.floor((max - 3) / 2);
    return p.slice(0, h).join('') + ' … ' + p.slice(p.length - h).join('');
  }

  return { MODES, MODE, MAX, SMALL, convert, convertParts, plan, mostlyCaps, changedCount, plural, preview };
});
