// Pixel Ruler: the on-page ruler. Injected by the popup (after lib/core.js) only when the user presses "Start
// measuring" (or changes a setting while it is on). Adds one element at the end of the page: a transparent,
// fixed layer over the window (closed shadow root, crosshair cursor, hidden when printing) that takes the mouse
// while measuring. It draws crosshair guides with the pointer's position, outlines the element under the pointer
// with its size, and shows the box dragged out (width × height, diagonal) with ends snapped to nearby element
// edges. It only reads the positions and sizes of elements (getBoundingClientRect), never their text, and changes
// nothing on the page. Esc, "Stop measuring" or a reload removes the layer and every listener; the last
// measurement is kept in memory for the popup.
(() => {
  const Core = self.PixelRulerCore;
  const want = Core.normalize(self.__prWant);
  if (self.__prApi) { self.__prApi.update(want); return self.__prApi.state(); }

  let s = want, drag = null, m = null, a = null, b = null, hoverEl = null, last = { x: -1, y: -1, alt: false }, hintTimer = 0;
  const sx = () => window.scrollX || 0, sy = () => window.scrollY || 0;

  const host = document.createElement('div');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair; contain: strict; touch-action: none;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = [
    ':host { all: initial; }',
    '.wrap { position: absolute; inset: 0; overflow: hidden; font: 12px/1.35 system-ui, -apple-system, "Segoe UI", Arial, sans-serif; }',
    '.wrap * { position: absolute; box-sizing: border-box; pointer-events: none; margin: 0; }',
    '.gh { left: 0; right: 0; height: 0; border-top: 1px dashed; opacity: .75; }',
    '.gv { top: 0; bottom: 0; width: 0; border-left: 1px dashed; opacity: .75; }',
    '.gh.snap, .gv.snap { border-style: solid; opacity: 1; }',
    '.hover { border: 1px dashed; }',
    '.box { border: 1px solid; }',
    '.tag, .label { background: #0f172a; color: #f8fafc; padding: 3px 7px; border-radius: 5px; white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.3); }',
    '.label { font-size: 13px; padding: 5px 9px; }',
    '.label b { font-weight: 700; display: block; font-size: 15px; position: static; }',
    '.label span { position: static; display: block; color: #cbd5e1; font-size: 11px; }',
    '.hint { left: 50%; bottom: 20px; transform: translateX(-50%); background: #0f172a; color: #f8fafc; font-size: 13px; padding: 8px 14px; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.3); white-space: nowrap; transition: opacity .4s; }',
    '.hint.gone { opacity: 0; }',
    '[hidden] { display: none !important; }',
    '@media print { :host, .wrap { display: none !important; } }',
  ].join('\n');
  const mk = cls => { const e = document.createElement('div'); e.className = cls; e.hidden = true; return e; };
  const wrap = document.createElement('div'); wrap.className = 'wrap';
  const gh = mk('gh'), gv = mk('gv'), hover = mk('hover'), hoverTag = mk('tag'), box = mk('box'), label = mk('label'), coord = mk('tag'), hint = mk('hint');
  const labelSize = document.createElement('b'), labelInfo = document.createElement('span');
  label.append(labelSize, labelInfo);
  wrap.append(hover, hoverTag, box, gh, gv, coord, label, hint);
  root.append(style, wrap);

  const colour = () => Core.COLORS[s.color].hex;
  const place = (el, x, y) => { el.style.left = x + 'px'; el.style.top = y + 'px'; };
  // Window size of the label/tag: measured when on screen, estimated otherwise (fake pages in tests).
  const sizeOf = (el, w, h) => { const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null; return r && r.width ? { w: r.width, h: r.height } : { w, h }; };

  // Elements around (x, y) (window coordinates), never our own layer, the page root or body.
  function elsAt(x, y) {
    const out = [];
    const pts = [[x, y], [x - Core.SNAP, y], [x + Core.SNAP, y], [x, y - Core.SNAP], [x, y + Core.SNAP]];
    for (const [px, py] of pts) {
      for (const el of document.elementsFromPoint(px, py) || []) {
        if (el === host || el === document.documentElement || el === document.body || out.includes(el)) continue;
        out.push(el);
        if (out.length >= 24) return out;
      }
    }
    return out;
  }
  function topEl(x, y) {
    for (const el of document.elementsFromPoint(x, y) || []) if (el !== host && el !== document.documentElement && el !== document.body) return el;
    return null;
  }
  // The pointer position in window coordinates, snapped to element edges unless snapping is off or Alt is held.
  function point(x, y, alt) {
    if (!s.snap || alt) return { x, y, sx: false, sy: false };
    return Core.snapPoint({ x, y }, elsAt(x, y).map(el => el.getBoundingClientRect()), Core.SNAP);
  }
  const name = el => Core.elName(el.tagName, el.id, typeof el.className === 'string' ? el.className : '');

  function paintGuides(p) {
    const show = s.guides && p;
    gh.hidden = gv.hidden = coord.hidden = !show;
    if (!show) return;
    for (const g of [gh, gv]) g.style.borderColor = colour();
    gh.style.top = p.y + 'px'; gv.style.left = p.x + 'px';
    gh.className = 'gh' + (p.sy ? ' snap' : ''); gv.className = 'gv' + (p.sx ? ' snap' : '');
    coord.textContent = `x ${Core.fmt(p.x)} · y ${Core.fmt(p.y)}`;
    const c = sizeOf(coord, 110, 22);
    place(coord, p.x + 12 + c.w > window.innerWidth - 4 ? p.x - c.w - 12 : p.x + 12, p.y + 12 + c.h > window.innerHeight - 4 ? p.y - c.h - 12 : p.y + 12);
  }
  function paintHover() {
    const show = !!hoverEl && !drag;
    hover.hidden = hoverTag.hidden = !show;
    if (!show) return;
    const r = hoverEl.getBoundingClientRect();
    hover.style.borderColor = colour();
    place(hover, r.left, r.top); hover.style.width = (r.right - r.left) + 'px'; hover.style.height = (r.bottom - r.top) + 'px';
    hoverTag.textContent = `${name(hoverEl)} ${Core.sizeText(Core.fromRect(r))}`;
    const t = sizeOf(hoverTag, 140, 22);
    place(hoverTag, Math.max(4, Math.min(window.innerWidth - t.w - 4, r.left)), r.top - t.h - 4 >= 4 ? r.top - t.h - 4 : Math.min(window.innerHeight - t.h - 4, r.bottom + 4));
  }
  function paintMeasure() {
    box.hidden = label.hidden = !m;
    if (!m) return;
    const l = m.left - sx(), t = m.top - sy();
    box.style.borderColor = colour();
    box.style.background = colour() + '26';
    place(box, l, t);
    box.style.width = Math.max(1, m.w) + 'px'; box.style.height = Math.max(1, m.h) + 'px';
    labelSize.textContent = Core.sizeText(m);
    labelInfo.textContent = Core.detailText(m);
    label.style.borderLeft = '4px solid ' + colour();
    const z = sizeOf(label, 190, 44);
    const pos = Core.labelPos({ left: l, top: t, right: l + m.w, bottom: t + m.h }, window.innerWidth, window.innerHeight, z.w, z.h);
    place(label, pos.x, pos.y);
  }
  function paint(p) { paintHover(); paintMeasure(); paintGuides(p); }

  function setMeasure(next) { m = next; self.__prLast = m ? Object.assign({}, m) : self.__prLast; }
  function fromPoints(pa, pb, shift) {
    const end = shift ? Core.constrain(pa, pb) : pb;
    const out = Core.measure(pa, end);
    out.left += sx(); out.top += sy();
    return { m: out, end };
  }

  function onDown(e) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const p = point(e.clientX, e.clientY, e.altKey);
    drag = { x0: e.clientX, y0: e.clientY, moved: false };
    a = { x: p.x + sx(), y: p.y + sy() };
    if (host.setPointerCapture && e.pointerId != null) { try { host.setPointerCapture(e.pointerId); } catch (_) { /* not a real pointer */ } }
    paint(p);
  }
  function onMove(e) {
    last = { x: e.clientX, y: e.clientY, alt: e.altKey };
    const p = point(e.clientX, e.clientY, e.altKey);
    if (drag) {
      if (Math.abs(e.clientX - drag.x0) >= Core.MIN_DRAG || Math.abs(e.clientY - drag.y0) >= Core.MIN_DRAG) drag.moved = true;
      if (drag.moved) {
        const r = fromPoints({ x: a.x - sx(), y: a.y - sy() }, p, e.shiftKey);
        b = { x: r.end.x + sx(), y: r.end.y + sy() };
        setMeasure(r.m);
      }
    } else hoverEl = topEl(e.clientX, e.clientY);
    paint(p);
  }
  function onUp(e) {
    if (!drag) return;
    e.preventDefault(); e.stopPropagation();
    if (!drag.moved) {
      // A click: measure the box of the element under the pointer.
      const el = topEl(e.clientX, e.clientY);
      if (el) {
        const r = el.getBoundingClientRect();
        const mm = Core.fromRect(r);
        mm.left += sx(); mm.top += sy(); mm.el = name(el);
        a = { x: mm.left, y: mm.top }; b = { x: mm.left + mm.w, y: mm.top + mm.h };
        setMeasure(mm);
      }
    }
    drag = null;
    hoverEl = topEl(e.clientX, e.clientY);
    paint(point(e.clientX, e.clientY, e.altKey));
  }
  function target(e) {
    let t = (e.composedPath && e.composedPath()[0]) || e.target || document.activeElement;
    if (!t || t.nodeType !== 1 || t === host) t = document.activeElement;
    if (!t || t.nodeType !== 1) return null;
    return { tag: t.tagName, type: t.getAttribute && t.getAttribute('type'), editable: !!t.isContentEditable, role: t.getAttribute && t.getAttribute('role') };
  }
  function onKey(e) {
    const act = Core.keyAction({ key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, typing: Core.isTyping(target(e)) }, !!(m && a && b));
    if (!act) return;
    e.preventDefault(); e.stopPropagation();
    if (act.type === 'exit') { api.remove(); return; }
    b = { x: b.x + act.dx, y: b.y + act.dy };
    const out = Core.measure(a, b);
    setMeasure(out);
    paint(last.x >= 0 ? point(last.x, last.y, last.alt) : null);
  }
  function onScroll() { hoverEl = null; paint(last.x >= 0 ? point(last.x, last.y, last.alt) : null); }
  function onLeave() { hoverEl = null; last = { x: -1, y: -1, alt: false }; paint(null); }
  function stop(e) { e.preventDefault(); e.stopPropagation(); }
  function showHint() {
    hint.textContent = Core.HINT;
    hint.hidden = false; hint.className = 'hint';
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { hint.className = 'hint gone'; }, 5000);
  }

  const api = {
    update(next) { s = Core.normalize(next); paint(last.x >= 0 ? point(last.x, last.y, last.alt) : null); showHint(); },
    state() { return { on: true, settings: Object.assign({}, s), last: m ? Object.assign({}, m) : (self.__prLast || null) }; },
    remove() {
      host.removeEventListener('pointerdown', onDown, true);
      host.removeEventListener('pointermove', onMove, true);
      host.removeEventListener('pointerup', onUp, true);
      host.removeEventListener('pointerleave', onLeave, true);
      host.removeEventListener('click', stop, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      clearTimeout(hintTimer);
      host.remove();
      delete self.__prApi;
      return true;
    },
  };
  host.addEventListener('pointerdown', onDown, true);
  host.addEventListener('pointermove', onMove, true);
  host.addEventListener('pointerup', onUp, true);
  host.addEventListener('pointerleave', onLeave, true);
  host.addEventListener('click', stop, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  document.documentElement.appendChild(host);
  self.__prApi = api;
  paint(null);
  showHint();
  return api.state();
})();
