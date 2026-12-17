// Text Case Converter: page side, injected into the active tab with lib/core.js when the popup opens (activeTab +
// scripting; nothing runs on pages until the user clicks the toolbar button). It defines self.__tccApi in the
// extension's isolated world and returns read():
//   read(): finds what to convert: the selected text inside the text box, text area or rich-text editor that has
//     the focus (looking inside open shadow roots and same-origin frames); with nothing selected there, the whole
//     field; or else text selected on the page (read only, the popup offers Copy). Password fields are never read.
//     It changes nothing.
//   apply(mode, opts): changes the remembered text in place, always converting from the original text so modes can
//     be tried one after another without losing anything. In a text box or text area this goes through the
//     browser's own editing (insertText), so the page's listeners see normal typing and Ctrl+Z on the page works.
//     In a rich-text editor each text piece is changed where it is, so bold, italics and links are kept, and the
//     page gets an input event. The converted text is selected afterwards.
//   undo(): puts back the original text.
(() => {
  'use strict';
  if (!self.__tccApi) {
    const Core = self.CaseCore;
    const TEXT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email']);
    let st = null;

    const labelOf = (el, doc) => {
      let s = el.getAttribute('aria-label') || '';
      if (!s && el.id) { try { const l = doc.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) s = l.textContent; } catch (e) { /* ignore */ } }
      if (!s && el.closest) { const l = el.closest('label'); if (l) s = l.textContent; }
      if (!s) s = el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('title') || '';
      return String(s).replace(/\s+/g, ' ').trim().slice(0, 60);
    };
    // The focused element, its document and window, through open shadow roots and same-origin frames.
    function focused() {
      let doc = document, win = window, root = document, ae = document.activeElement;
      for (let guard = 0; ae && guard < 20; guard++) {
        if (ae.shadowRoot && ae.shadowRoot.activeElement) { root = ae.shadowRoot; ae = ae.shadowRoot.activeElement; continue; }
        const tag = String(ae.tagName || '').toLowerCase();
        if (tag === 'iframe' || tag === 'frame') {
          let d = null; try { d = ae.contentDocument; } catch (e) { d = null; }
          if (d && d.activeElement) { doc = d; win = d.defaultView; root = d; ae = d.activeElement; continue; }
        }
        break;
      }
      return { ae, doc, win, root };
    }
    const selOf = f => (f.root && f.root !== f.doc && typeof f.root.getSelection === 'function' ? f.root.getSelection() : null) || f.win.getSelection();
    // Text pieces of a range inside an editor, with what separates them when reading (a line break between blocks).
    function pieces(range, host, win) {
      const doc = host.ownerDocument;
      const blockOf = n => {
        let el = n.parentElement;
        while (el && el !== host && /^inline/.test(win.getComputedStyle(el).display)) el = el.parentElement;
        return el;
      };
      const out = [], joins = [];
      const walker = doc.createTreeWalker(host, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
      let n, pendingBreak = false, lastBlock = null;
      while ((n = walker.nextNode())) {
        if (!range.intersectsNode(n)) continue;
        if (n.nodeType === 1) { if (n.tagName === 'BR') pendingBreak = true; continue; }
        if (!n.parentElement || !n.parentElement.isContentEditable) continue;
        const a = n === range.startContainer ? range.startOffset : 0;
        const b = n === range.endContainer ? range.endOffset : n.nodeValue.length;
        if (b <= a) continue;
        const block = blockOf(n);
        if (out.length) joins.push(pendingBreak || block !== lastBlock ? '\n' : '');
        out.push({ node: n, a, orig: n.nodeValue.slice(a, b), cur: n.nodeValue.slice(a, b) });
        pendingBreak = false; lastBlock = block;
      }
      return { segs: out, joins };
    }

    function read() {
      st = null;
      const f = focused();
      const ae = f.ae;
      const base = { url: String(location.href), framed: f.doc !== document };
      const tag = ae && ae.tagName ? String(ae.tagName).toLowerCase() : '';
      const type = tag === 'input' ? String(ae.getAttribute('type') || '').toLowerCase() : '';
      if (tag === 'input' && type === 'password') return Object.assign(base, { source: 'password' });
      if (tag === 'textarea' || (tag === 'input' && TEXT_TYPES.has(type))) {
        const v = String(ae.value || '');
        let s = null, e = null;
        try { s = ae.selectionStart; e = ae.selectionEnd; } catch (er) { s = null; }
        const whole = s == null || e == null || s === e;
        if (whole) { s = 0; e = v.length; }
        const text = v.slice(s, e);
        const fieldType = tag === 'textarea' ? 'text area' : 'text box';
        if (!text) return Object.assign(base, { source: 'empty', fieldType, label: labelOf(ae, f.doc) });
        const locked = !!(ae.readOnly || ae.disabled);
        if (text.length > Core.MAX) return Object.assign(base, { source: 'toolong', length: text.length });
        st = { kind: 'field', el: ae, doc: f.doc, start: s, end: e, orig: text, cur: text, locked };
        return Object.assign(base, { source: locked ? 'readonly' : 'field', fieldType, label: labelOf(ae, f.doc), whole, text });
      }
      if (ae && ae.isContentEditable) {
        let host = ae;
        while (host.parentElement && host.parentElement.isContentEditable) host = host.parentElement;
        const sel = selOf(f);
        let range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
        const inside = range && host.contains(range.commonAncestorContainer);
        const whole = !inside || range.collapsed;
        if (whole) { range = f.doc.createRange(); range.selectNodeContents(host); }
        const { segs, joins } = pieces(range, host, f.win);
        const text = segs.map((p, k) => p.orig + (k < joins.length ? joins[k] : '')).join('');
        if (!text.trim()) return Object.assign(base, { source: 'empty', fieldType: 'editor', label: labelOf(host, f.doc) });
        if (text.length > Core.MAX) return Object.assign(base, { source: 'toolong', length: text.length });
        st = { kind: 'editor', el: host, doc: f.doc, win: f.win, root: f.root, segs, joins };
        return Object.assign(base, { source: 'editor', fieldType: 'editor', label: labelOf(host, f.doc), whole, text });
      }
      const sel = selOf(f);
      const s = sel && !sel.isCollapsed && sel.rangeCount ? String(sel.toString()) : '';
      if (s.trim()) {
        if (s.length > Core.MAX) return Object.assign(base, { source: 'toolong', length: s.length });
        return Object.assign(base, { source: 'selection', text: s });
      }
      return Object.assign(base, { source: 'none' });
    }

    const fire = el => {
      let ev;
      try { ev = new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }); } catch (e) { ev = new Event('input', { bubbles: true }); }
      el.dispatchEvent(ev);
    };
    function setValue(el, v) {
      const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
      if (d && d.set) d.set.call(el, v); else el.value = v; // native setter, so frameworks notice the change
    }

    // Replaces st.cur with next in the field, through the browser's editing so it joins the page's undo history.
    function putField(next) {
      const el = st.el;
      const v = String(el.value);
      if (v.slice(st.start, st.end) !== st.cur) return { ok: false, why: 'changed' };
      let ok = false, how = 'insertText';
      if (next !== st.cur) {
        try { el.focus({ preventScroll: true }); el.setSelectionRange(st.start, st.end); ok = st.doc.execCommand('insertText', false, next); } catch (e) { ok = false; }
        const want = v.slice(0, st.start) + next + v.slice(st.end);
        if (!ok || String(el.value) !== want) {
          how = 'value';
          setValue(el, want);
          fire(el);
        }
      }
      st.end = st.start + next.length;
      st.cur = next;
      try { el.focus({ preventScroll: true }); el.setSelectionRange(st.start, st.end); } catch (e) { /* email fields have no selection */ }
      return { ok: true, how };
    }
    function putEditor(nexts) {
      for (const p of st.segs) if (!p.node.isConnected || p.node.nodeValue.slice(p.a, p.a + p.cur.length) !== p.cur) return { ok: false, why: 'changed' };
      let changed = false;
      st.segs.forEach((p, k) => {
        const nx = nexts[k];
        if (nx === p.cur) return;
        p.node.nodeValue = p.node.nodeValue.slice(0, p.a) + nx + p.node.nodeValue.slice(p.a + p.cur.length);
        p.cur = nx; changed = true;
      });
      if (changed) fire(st.el);
      try {
        const first = st.segs[0], last = st.segs[st.segs.length - 1];
        const r = st.doc.createRange();
        r.setStart(first.node, first.a); r.setEnd(last.node, last.a + last.cur.length);
        const sel = selOf({ root: st.root, doc: st.doc, win: st.win });
        sel.removeAllRanges(); sel.addRange(r);
      } catch (e) { /* ignore */ }
      return { ok: true, how: 'nodes' };
    }

    function apply(mode, opts) {
      if (!st || !st.el.isConnected) return { ok: false, why: 'gone' };
      if (st.kind === 'field') {
        if (st.locked || st.el.readOnly || st.el.disabled) return { ok: false, why: 'readonly' };
        const next = Core.convert(st.orig, mode, opts);
        const before = st.cur;
        const r = putField(next);
        return Object.assign(r, { text: next, changed: Core.changedCount(before, next) });
      }
      const nexts = Core.convertParts(st.segs.map(p => p.orig), mode, opts, st.joins);
      const before = st.segs.map(p => p.cur).join('');
      const r = putEditor(nexts);
      return Object.assign(r, { text: nexts.map((p, k) => p + (k < st.joins.length ? st.joins[k] : '')).join(''), changed: Core.changedCount(before, nexts.join('')) });
    }
    function undo() {
      if (!st || !st.el.isConnected) return { ok: false, why: 'gone' };
      if (st.kind === 'field') return putField(st.orig);
      return putEditor(st.segs.map(p => p.orig));
    }

    self.__tccApi = { read, apply, undo };
  }
  return self.__tccApi.read();
})();
