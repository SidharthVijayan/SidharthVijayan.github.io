// Multi-Word Highlighter core: pure functions shared by the popup, the on-page script and the tests.
// Parses the word list, builds one search pattern per term, finds matches in blocks of page text (a phrase may run
// across bold/italic/link boundaries inside one block, never across paragraphs or line breaks), maps them back to
// text-node offsets, and writes the summary and the copied counts. No DOM, no network, no storage.
'use strict';
(function (root) {
  const MAX_TERMS = 10;
  const MAX_TERM_LEN = 100;
  const MAX_PER_TERM = 2000;
  const MAX_CHARS = 2000000;
  // One colour per term, in list order. Pale enough that black text stays readable on all of them.
  const COLOURS = [
    { name: 'Yellow', bg: '#ffe066' }, { name: 'Green', bg: '#8ce99a' }, { name: 'Blue', bg: '#a5d8ff' },
    { name: 'Pink', bg: '#fcc2d7' }, { name: 'Orange', bg: '#ffc078' }, { name: 'Purple', bg: '#d0bfff' },
    { name: 'Teal', bg: '#63e6be' }, { name: 'Red', bg: '#ffa8a8' }, { name: 'Lime', bg: '#c0eb75' }, { name: 'Grey', bg: '#ced4da' },
  ];
  const CURRENT = { name: 'Current match', bg: '#e8590c', fg: '#ffffff' };

  const norm = s => String(s == null ? '' : s).replace(/[\s\u00a0]+/g, ' ').trim();

  // Splits the typed list into terms: one per line, or separated by commas or semicolons. "Quoted text" keeps
  // commas inside it. Spaces are tidied, duplicates dropped (ignoring case unless Match case is on), at most 10 kept.
  function parseTerms(text, opts) {
    const matchCase = !!(opts && opts.matchCase);
    const raw = [];
    let cur = '', q = false;
    for (const ch of String(text || '')) {
      if (ch === '"' || ch === '\u201c' || ch === '\u201d') { q = ch === '"' ? !q : ch === '\u201c'; continue; }
      if (!q && (ch === '\n' || ch === '\r' || ch === ',' || ch === ';')) { raw.push(cur); cur = ''; continue; }
      cur += ch;
    }
    raw.push(cur);
    const seen = new Set(), terms = [];
    let extra = 0, tooLong = 0;
    for (const r of raw) {
      const t = norm(r);
      if (!t) continue;
      if (t.length > MAX_TERM_LEN) { tooLong++; continue; }
      const key = matchCase ? t : t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (terms.length >= MAX_TERMS) { extra++; continue; }
      terms.push(t);
    }
    return { terms, extra, tooLong };
  }

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Straight and curly apostrophes / quotes match each other; any run of spaces matches any run of whitespace.
  function piece(word) {
    return [...word].map(ch => {
      if (ch === "'" || ch === '\u2019' || ch === '\u2018') return "['\u2018\u2019]";
      if (ch === '"' || ch === '\u201c' || ch === '\u201d') return '["\u201c\u201d]';
      if (ch === '-' || ch === '\u2010' || ch === '\u2011') return '[-\u2010\u2011]';
      return esc(ch);
    }).join('');
  }
  const WORDCH = /[\p{L}\p{N}_]/u;
  function termRegex(term, opts) {
    const t = norm(term);
    if (!t) return null;
    let src = t.split(' ').map(piece).join('[\\s\\u00a0]+');
    if (opts && opts.wholeWord) {
      if (WORDCH.test(t[0])) src = '(?<![\\p{L}\\p{N}_])' + src;
      if (WORDCH.test(t[t.length - 1])) src += '(?![\\p{L}\\p{N}_])';
    }
    return new RegExp(src, 'gu' + (opts && opts.matchCase ? '' : 'i'));
  }

  // Finds every match of each term in each block of text. Terms are counted on their own, so "search" inside
  // "search engine" counts for both. Returns { perTerm: [[{b,s,e}]], capped: [bool], order: [{t,i}] } where order
  // lists all matches in page order (block, then position, then list order).
  function matchBlocks(blocks, terms, opts) {
    const perTerm = [], capped = [];
    terms.forEach((term, t) => {
      const re = termRegex(term, opts);
      const out = [];
      let cap = false;
      if (re) {
        for (let b = 0; b < blocks.length && !cap; b++) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(blocks[b]))) {
            if (!m[0].length) { re.lastIndex++; continue; }
            if (out.length >= MAX_PER_TERM) { cap = true; break; }
            out.push({ b, s: m.index, e: m.index + m[0].length });
          }
        }
      }
      perTerm.push(out); capped.push(cap);
    });
    const order = [];
    perTerm.forEach((list, t) => list.forEach((m, i) => order.push({ t, i, b: m.b, s: m.s })));
    order.sort((x, y) => x.b - y.b || x.s - y.s || x.t - y.t);
    return { perTerm, capped, order: order.map(o => ({ t: o.t, i: o.i })) };
  }

  // Maps [start, end) in a block made of text nodes of the given lengths to node indices and offsets.
  function mapOffsets(lens, start, end) {
    let c = 0, sn = -1, so = 0, en = -1, eo = 0;
    for (let n = 0; n < lens.length; n++) {
      const L = lens[n];
      if (sn < 0 && start < c + L) { sn = n; so = start - c; }
      if (en < 0 && end <= c + L && end > c) { en = n; eo = end - c; }
      c += L;
    }
    if (sn < 0 || en < 0) return null;
    return { sn, so, en, eo };
  }

  // Next / previous match. list = global page-order ids of the candidates (all matches, or one term's), cur = the
  // current global id or null. Wraps around at either end.
  function step(list, cur, dir) {
    if (!list.length) return null;
    if (cur == null) return dir < 0 ? list[list.length - 1] : list[0];
    if (dir < 0) { for (let i = list.length - 1; i >= 0; i--) if (list[i] < cur) return list[i]; return list[list.length - 1]; }
    for (const id of list) if (id > cur) return id;
    return list[0];
  }

  const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : (many || one + 's')}`;
  function summary(st) {
    if (!st || !st.on || !st.terms || !st.terms.length) return 'Type the words or phrases to find, then press Highlight.';
    const found = st.terms.filter(x => x.n > 0).length;
    if (!st.total) return `None of your ${plural(st.terms.length, 'term')} ${st.terms.length === 1 ? 'is' : 'are'} on this page.`;
    let s = `${plural(st.total, 'match', 'matches')} for ${found} of ${plural(st.terms.length, 'term')}.`;
    if (st.terms.some(x => x.capped)) s += ` Stopped counting a term at ${MAX_PER_TERM.toLocaleString('en-US')}.`;
    return s;
  }
  function report(st) {
    const lines = [`Multi-Word Highlighter: ${norm(st.title) || '(no title)'}`, st.url || ''];
    const o = [st.opts && st.opts.matchCase ? 'match case' : 'ignore case', st.opts && st.opts.wholeWord ? 'whole words only' : 'parts of words too'];
    lines.push(`Counted ${o.join(', ')}; text Chrome shows on the page.`, '');
    for (const x of st.terms || []) lines.push(`${x.term}: ${x.n.toLocaleString('en-US')}${x.capped ? '+' : ''}`);
    lines.push('', `Total: ${(st.total || 0).toLocaleString('en-US')}`);
    return lines.join('\n');
  }

  const api = { MAX_TERMS, MAX_TERM_LEN, MAX_PER_TERM, MAX_CHARS, COLOURS, CURRENT, norm, parseTerms, termRegex, matchBlocks, mapOffsets, step, summary, report };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MwhCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
