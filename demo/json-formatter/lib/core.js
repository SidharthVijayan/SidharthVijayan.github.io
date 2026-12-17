// JSON Formatter core: a strict JSON parser that keeps every number and string exactly as written,
// reports the first syntax error with its line, column and a plain-English hint, and prints the result
// formatted (2 spaces, 4 spaces or tabs, keys optionally sorted) or minified, as coloured tokens.
// Pure functions: no DOM, no chrome.*, no network. Loaded by the popup and by the Node tests.
(function (root) {
  'use strict';
  const MAX_CHARS = 200000;      // longest text the extension keeps from a selection
  const MAX_DEPTH = 500;         // deeper nesting is reported instead of risking a stack overflow
  const COLOUR_LIMIT = 60000;    // longer output is shown as plain text (no colours) to stay fast

  class JsonError extends Error { constructor(pos, message) { super(message); this.pos = pos; } }

  const show = c => c === undefined ? 'the end of the text'
    : /[\u0000-\u001f\u007f-\u009f\u00a0\u2000-\u200f\u2028\u2029\ufeff]/.test(c) ? 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
      : `'${c}'`;
  const CURLY = '\u201c\u201d\u201e\u201f\u2018\u2019';
  const curlyMsg = 'Curly quotes (“ ” or ‘ ’) are not allowed in JSON. Use straight double quotes (").';

  function lineCol(src, pos) {
    let line = 1, start = 0;
    for (let k = 0; k < pos && k < src.length; k++) if (src[k] === '\n') { line++; start = k + 1; }
    return { line, col: pos - start + 1, start };
  }

  function parse(src) {
    const n = src.length;
    let i = 0, depthMax = 0, nbsp = false;
    const dups = [], bigNums = [];
    const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    const WORD = /[A-Za-z_$][\w$]*/y;
    const word = () => { WORD.lastIndex = i; const m = WORD.exec(src); return m ? m[0] : ''; };

    function ws() {
      while (i < n) {
        const c = src[i];
        if (c === ' ' || c === '\t' || c === '\n' || c === '\r') i++;
        else if (c === '\u00a0' || (c === '\ufeff' && i === 0)) { if (c === '\u00a0') nbsp = true; i++; }
        else if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) throw new JsonError(i, 'Comments are not allowed in JSON. Remove the comment.');
        else break;
      }
    }

    function badValue(c) {
      if (c === "'") return 'Single quotes are not allowed in JSON. Use double quotes (") around text.';
      if (CURLY.includes(c)) return curlyMsg;
      if (c === '+') return "Numbers can't start with '+' in JSON. Remove the '+'.";
      if (c === '.') return 'A number needs a digit before the decimal point (write 0.5, not .5).';
      if (c === '}' || c === ']' || c === ',' || c === ':') return `Unexpected ${show(c)}: a value is missing here.`;
      const w = word();
      if (w) {
        if (w === 'undefined' || w === 'NaN' || w === 'Infinity') return `${w} is not allowed in JSON. Use null instead.`;
        const low = w.toLowerCase();
        if (low === 'true' || low === 'false' || low === 'null') return `Write ${low} in lowercase (not ${w}).`;
        if (w === 'None') return 'None is not a JSON value. Use null instead.';
        return `Unexpected word "${w.slice(0, 30)}": text values must be in double quotes.`;
      }
      return `Unexpected ${show(c)}: expected a value (text in double quotes, a number, true, false, null, an object or a list).`;
    }

    function string() {
      const start = i;
      i++;
      while (i < n) {
        const c = src[i];
        if (c === '"') { i++; return src.slice(start, i); }
        if (c === '\\') {
          const e = src[i + 1];
          if (e === undefined) break;
          if ('"\\/bfnrt'.includes(e)) { i += 2; continue; }
          if (e === 'u') {
            if (/^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) { i += 6; continue; }
            throw new JsonError(i, 'Bad \\u escape: it needs exactly four hex digits, like \\u00e9.');
          }
          throw new JsonError(i, `Bad escape "\\${e}" in a string. Allowed: \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX (write \\\\ for a backslash).`);
        }
        if (c === '\n' || c === '\r') throw new JsonError(i, 'Line break inside a string. Close the string with " first, or write \\n for a new line.');
        if (c < ' ') throw new JsonError(i, `Control character ${show(c)} inside a string. Write it as an escape, such as \\t for a tab.`);
        i++;
      }
      throw new JsonError(start, 'This string is never closed: a closing " is missing.');
    }

    function number() {
      const start = i;
      if ((src[i] === '0' || (src[i] === '-' && src[i + 1] === '0')) && /[xX]/.test(src[i + (src[i] === '-' ? 2 : 1)] || '')) throw new JsonError(i, 'Hex numbers (0x…) are not allowed in JSON. Write the number in decimal.');
      NUM.lastIndex = i;
      const m = NUM.exec(src);
      if (!m) throw new JsonError(i, src[i + 1] === '.' ? 'A number needs a digit before the decimal point (write -0.5, not -.5).' : "A '-' must be followed by a number.");
      const raw = m[0], end = i + raw.length, nx = src[end];
      if (/^-?0$/.test(raw) && /[0-9]/.test(nx || '')) throw new JsonError(i, 'Numbers can’t start with 0 unless they are 0 or a decimal (write 7, not 07).');
      if (nx === '.') throw new JsonError(end, 'A decimal point must be followed by digits (write 1.0 or 1, not 1.).');
      if (nx === 'e' || nx === 'E') throw new JsonError(end, 'An exponent needs digits (write 1e5, not 1e).');
      i = end;
      if (/^-?\d+$/.test(raw) && !Number.isSafeInteger(Number(raw))) bigNums.push({ raw, pos: start });
      return { t: 'num', raw };
    }

    function value(depth) {
      ws();
      if (i >= n) throw new JsonError(i, 'The JSON ends too early: a value is missing at the end.');
      const c = src[i];
      if (c === '{') return container(depth + 1, '{', '}');
      if (c === '[') return container(depth + 1, '[', ']');
      if (c === '"') return { t: 'str', raw: string() };
      if (c === '-' || (c >= '0' && c <= '9')) return number();
      for (const w of ['true', 'false', 'null']) {
        if (src.startsWith(w, i) && !/[\w$]/.test(src[i + w.length] || '')) { i += w.length; return { t: 'lit', raw: w }; }
      }
      throw new JsonError(i, badValue(c));
    }

    function keyError(c) {
      if (c === "'") return 'Property names must be in double quotes, not single quotes.';
      if (CURLY.includes(c)) return curlyMsg;
      if (/[A-Za-z_$]/.test(c)) return `Property names must be in double quotes (write "${word().slice(0, 30)}", not ${word().slice(0, 30)}).`;
      return `Expected a property name in double quotes, but found ${show(c)}.`;
    }

    function container(depth, open, close) {
      const isObj = open === '{';
      if (depth > MAX_DEPTH) throw new JsonError(i, `Nested more than ${MAX_DEPTH} levels deep.`);
      if (depth > depthMax) depthMax = depth;
      const openPos = i;
      const what = isObj ? 'object' : 'list';
      const unclosed = () => `The JSON ends too early: the ${what} opened with ${open} on line ${lineCol(src, openPos).line} is never closed with ${close}.`;
      i++;
      const items = [];
      const seen = new Map();
      ws();
      if (src[i] === close) { i++; return isObj ? { t: 'obj', entries: items } : { t: 'arr', items }; }
      for (;;) {
        ws();
        if (i >= n) throw new JsonError(i, unclosed());
        if (isObj) {
          if (src[i] !== '"') throw new JsonError(i, keyError(src[i]));
          const kpos = i;
          const raw = string();
          const key = JSON.parse(raw);
          if (seen.has(key)) dups.push({ key, pos: kpos, first: seen.get(key) }); else seen.set(key, kpos);
          ws();
          if (i >= n) throw new JsonError(i, unclosed());
          if (src[i] !== ':') throw new JsonError(i, src[i] === '=' ? `Use ':' (not '=') between a property name and its value.` : `Expected ':' after the property name ${raw.length > 40 ? raw.slice(0, 39) + '…"' : raw}, but found ${show(src[i])}.`);
          i++;
          items.push({ key, raw, v: value(depth) });
        } else {
          items.push(value(depth));
        }
        ws();
        const c = src[i];
        if (c === ',') {
          const comma = i;
          i++; ws();
          if (src[i] === close) throw new JsonError(comma, `Trailing comma: remove the last ',' before ${close}.`);
          continue;
        }
        if (c === close) { i++; return isObj ? { t: 'obj', entries: items } : { t: 'arr', items }; }
        if (i >= n) throw new JsonError(i, unclosed());
        if (c === '}' || c === ']') throw new JsonError(i, `Expected ${close} to close the ${what} opened on line ${lineCol(src, openPos).line}, but found ${c}.`);
        if (isObj && (c === '"' || /[A-Za-z_$']/.test(c))) throw new JsonError(i, "Missing ',' between properties.");
        if (!isObj && /["\-0-9{[tfn]/.test(c)) throw new JsonError(i, "Missing ',' between items in the list.");
        throw new JsonError(i, `Expected ',' or ${close} after ${isObj ? 'a property value' : 'an item'}, but found ${show(c)}.`);
      }
    }

    const node = value(0);
    ws();
    if (i < n) {
      const c = src[i];
      throw new JsonError(i, c === '{' || c === '[' || c === '"' ? 'Unexpected text after the JSON ends. Only one value is allowed; wrap several values in [ ] with commas between them.'
        : `Unexpected ${show(c)} after the JSON ends.`);
    }
    return { node, depth: depthMax, dups, bigNums, nbsp };
  }

  function snippet(src, pos) {
    const { line, col, start } = lineCol(src, pos);
    let end = src.indexOf('\n', start); if (end < 0) end = src.length;
    let text = src.slice(start, end).replace(/\r$/, '').replace(/[\t\u00a0]/g, ' ');
    let caret = col - 1;
    const W = 60;
    if (text.length > W) {
      const from = Math.max(0, Math.min(caret - 30, text.length - W));
      const pre = from > 0 ? '…' : '';
      const post = from + W < text.length ? '…' : '';
      text = pre + text.slice(from, from + W) + post;
      caret = caret - from + pre.length;
    }
    return { line, col, text, caret: ' '.repeat(Math.max(0, caret)) + '^' };
  }

  function sanitize(s) {
    s = s && typeof s === 'object' ? s : {};
    return { indent: ['2', '4', 'tab'].includes(s.indent) ? s.indent : '2', sortKeys: s.sortKeys === true };
  }

  // Tokens: [cls, text]. k = key, s = string, n = number, b = true/false, z = null, p = punctuation and spacing.
  function tokens(node, settings, mode) {
    const st = sanitize(settings);
    const min = mode === 'minify';
    const unit = min ? '' : st.indent === 'tab' ? '\t' : ' '.repeat(Number(st.indent));
    const nl = min ? '' : '\n';
    const out = [];
    const emit = (cls, t) => { const last = out[out.length - 1]; if (last && last[0] === cls) last[1] += t; else out.push([cls, t]); };
    const walk = (nd, level) => {
      if (nd.t === 'str') return emit('s', nd.raw);
      if (nd.t === 'num') return emit('n', nd.raw);
      if (nd.t === 'lit') return emit(nd.raw === 'null' ? 'z' : 'b', nd.raw);
      const isObj = nd.t === 'obj';
      let list = isObj ? nd.entries : nd.items;
      if (!list.length) return emit('p', isObj ? '{}' : '[]');
      if (isObj && st.sortKeys) list = list.slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      emit('p', (isObj ? '{' : '[') + nl);
      list.forEach((x, k) => {
        emit('p', unit.repeat(level + 1));
        if (isObj) { emit('k', x.raw); emit('p', min ? ':' : ': '); walk(x.v, level + 1); }
        else walk(x, level + 1);
        emit('p', (k < list.length - 1 ? ',' : '') + nl);
      });
      emit('p', unit.repeat(level) + (isObj ? '}' : ']'));
    };
    walk(node, 0);
    return out;
  }

  const text = toks => toks.map(t => t[1]).join('');
  const format = (node, settings, mode) => text(tokens(node, settings, mode));

  function count(node) {
    let values = 0;
    const walk = nd => { values++; if (nd.t === 'obj') nd.entries.forEach(e => walk(e.v)); else if (nd.t === 'arr') nd.items.forEach(walk); };
    walk(node);
    return values;
  }

  function describe(node, depth) {
    const plural = (k, w) => `${k.toLocaleString('en-US')} ${w}${k === 1 ? '' : 's'}`;
    if (node.t === 'obj') return `object with ${plural(node.entries.length, 'key')}, ${plural(depth, 'level')} deep`;
    if (node.t === 'arr') return `list of ${plural(node.items.length, 'item')}, ${plural(depth, 'level')} deep`;
    if (node.t === 'str') return 'a single text value';
    if (node.t === 'num') return 'a single number';
    return `a single ${node.raw} value`;
  }

  // Main entry: checks the text and returns everything the popup shows.
  function run(src) {
    src = typeof src === 'string' ? src : '';
    if (!src.trim()) return { ok: false, reason: 'empty' };
    let p;
    try { p = parse(src); }
    catch (e) {
      if (!(e instanceof JsonError)) throw e;
      const sn = snippet(src, e.pos);
      return { ok: false, reason: 'error', error: { pos: e.pos, line: sn.line, col: sn.col, message: e.message, snippet: sn.text, caret: sn.caret } };
    }
    const notes = [];
    if (p.dups.length) {
      const d = p.dups[0];
      const more = p.dups.length > 1 ? ` (${p.dups.length} repeated keys in all)` : '';
      const l1 = lineCol(src, d.first).line, l2 = lineCol(src, d.pos).line;
      const where = l1 === l2 ? `line ${l1}` : `lines ${l1} and ${l2}`;
      notes.push(`The key "${d.key.slice(0, 40)}" appears twice in the same object (${where})${more}. Most programs keep only the last one; both are shown here.`);
    }
    if (p.bigNums.length) notes.push(`Long numbers such as ${p.bigNums[0].raw.slice(0, 30)} are kept exactly as written; many programs would round them.`);
    if (p.nbsp) notes.push('Non-breaking spaces copied from the page were treated as ordinary spaces.');
    return {
      ok: true, node: p.node, depth: p.depth, dups: p.dups.length, values: count(p.node), notes,
      kind: p.node.t === 'obj' ? 'object' : p.node.t === 'arr' ? 'list' : 'value',
      summary: 'Valid JSON: ' + describe(p.node, p.depth),
    };
  }

  const api = { MAX_CHARS, MAX_DEPTH, COLOUR_LIMIT, parse, run, tokens, format, text, sanitize, lineCol, snippet };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JsonCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
