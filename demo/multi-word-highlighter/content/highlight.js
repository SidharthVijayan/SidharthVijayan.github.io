// Multi-Word Highlighter: the on-page part. Injected by the popup (after lib/core.js) only when the popup is opened
// with a click on the toolbar button. It defines a small API in the extension's isolated world and returns the
// current state. Highlighting uses Chrome's CSS Custom Highlight API: the matches are painted on top of the text
// (colours from content/highlight.css, inserted by the popup), so no element, attribute or text is added to or
// changed in the page. Next / previous scrolls to a match and paints it as the current one. Clear, or reloading the
// page, removes every highlight. Nothing is sent anywhere.
(() => {
  if (self.__mwhApi) return self.__mwhApi.state();
  const Core = self.MwhCore;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION', 'IFRAME', 'OBJECT', 'HEAD', 'TITLE']);
  const INLINE = /^(inline|contents|ruby|ruby-base|ruby-text)$/;
  let st = null; // { terms, opts, ranges: [[Range]], order: [{t,i}], ids: [[globalId]], cur: globalId|null, capped }

  function shown(el, cache) {
    if (cache.has(el)) return cache.get(el);
    let v;
    if (typeof el.checkVisibility === 'function') v = el.checkVisibility({ visibilityProperty: true });
    else v = el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    cache.set(el, v);
    return v;
  }
  // Groups the page's shown text nodes into blocks: runs of text inside the same block-level element with no
  // line break or block element between them, so a phrase can cross <b>, <a> or <span> but not a paragraph break.
  function readBlocks() {
    const body = document.body || document.documentElement;
    const blocks = [], vis = new Map(), disp = new Map();
    if (!body) return blocks;
    const display = el => { if (!disp.has(el)) disp.set(el, getComputedStyle(el).display); return disp.get(el); };
    const blockOf = el => { while (el && el !== body && INLINE.test(display(el))) el = el.parentElement; return el || body; };
    const walker = document.createTreeWalker(body, 5 /* SHOW_ELEMENT | SHOW_TEXT */, {
      acceptNode: n => (n.nodeType === 1 && SKIP.has(n.tagName.toUpperCase())) ? 2 /* REJECT */ : 1,
    });
    let cur = null, brk = true, chars = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1) {
        if (n.tagName.toUpperCase() === 'BR' || !INLINE.test(display(n))) brk = true;
        continue;
      }
      const p = n.parentElement;
      if (!p || !n.data || !shown(p, vis)) { if (n.data && n.data.trim()) brk = true; continue; }
      const blk = blockOf(p);
      if (brk || !cur || cur.el !== blk) { cur = { el: blk, nodes: [], text: '' }; blocks.push(cur); brk = false; }
      cur.nodes.push(n); cur.text += n.data;
      chars += n.data.length;
      if (chars > Core.MAX_CHARS) break;
    }
    return blocks;
  }

  function paintCurrent() {
    CSS.highlights.delete('mwh-cur');
    if (!st || st.cur == null) return;
    const o = st.order[st.cur];
    const h = new Highlight(st.ranges[o.t][o.i]);
    h.priority = 1000;
    CSS.highlights.set('mwh-cur', h);
  }
  function clearAll() {
    for (let i = 0; i < Core.COLOURS.length; i++) CSS.highlights.delete('mwh-' + i);
    CSS.highlights.delete('mwh-cur');
  }
  function apply(want) {
    clearAll();
    const terms = (want && want.terms || []).slice(0, Core.MAX_TERMS);
    const opts = { matchCase: !!(want && want.matchCase), wholeWord: !!(want && want.wholeWord) };
    if (!terms.length) { st = null; return state(); }
    const blocks = readBlocks();
    const found = Core.matchBlocks(blocks.map(b => b.text), terms, opts);
    const ranges = found.perTerm.map(list => list.map(m => {
      const blk = blocks[m.b];
      const at = Core.mapOffsets(blk.nodes.map(n => n.data.length), m.s, m.e);
      const r = document.createRange();
      r.setStart(blk.nodes[at.sn], at.so);
      r.setEnd(blk.nodes[at.en], at.eo);
      return r;
    }));
    const ids = terms.map(() => []);
    found.order.forEach((o, g) => ids[o.t].push(g));
    // Longer terms paint on top, so a phrase keeps its own colour where a shorter term sits inside it.
    const rank = terms.map((t, i) => i).sort((a, b) => terms[a].length - terms[b].length || b - a);
    terms.forEach((t, i) => {
      if (!ranges[i].length) return;
      const h = new Highlight(...ranges[i]);
      h.priority = rank.indexOf(i) + 1;
      CSS.highlights.set('mwh-' + i, h);
    });
    st = { terms, opts, ranges, order: found.order, ids, cur: null, capped: found.capped };
    return state();
  }
  function go(t, dir) {
    if (!st) return state();
    const list = t < 0 ? st.order.map((o, g) => g) : (st.ids[t] || []);
    const next = Core.step(list, st.cur, dir < 0 ? -1 : 1);
    if (next == null) return state();
    st.cur = next;
    paintCurrent();
    const o = st.order[next];
    const r = st.ranges[o.t][o.i];
    const el = r.startContainer.parentElement;
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const box = r.getBoundingClientRect();
    if (box && (box.top < 80 || box.bottom > window.innerHeight - 80)) {
      window.scrollBy({ top: box.top + box.height / 2 - window.innerHeight / 2, behavior: 'instant' });
    }
    return state();
  }
  function clear() { clearAll(); st = null; return state(); }
  function state() {
    const base = { url: location.href, title: document.title };
    if (!st) return Object.assign(base, { on: false, terms: [], total: 0, cur: null, opts: null });
    const cur = st.cur == null ? null : (() => {
      const o = st.order[st.cur];
      return { t: o.t, k: st.ids[o.t].indexOf(st.cur) + 1, g: st.cur + 1 };
    })();
    return Object.assign(base, {
      on: true, opts: st.opts, total: st.order.length, cur,
      terms: st.terms.map((term, i) => ({ term, n: st.ranges[i].length, capped: st.capped[i] })),
    });
  }
  self.__mwhApi = { apply, go, clear, state };
  return state();
})();
