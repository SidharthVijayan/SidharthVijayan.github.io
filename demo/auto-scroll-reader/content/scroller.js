// Auto-Scroll Reader: the scroller. Injected by the popup (after lib/core.js) only when the user presses "Start
// scrolling" (or changes a setting while it is on). It scrolls the page (or, when the page itself doesn't scroll,
// the page's main scrolling panel) down at the chosen speed, one animation frame at a time, and adds one small
// element at the end of the page: a fixed control in the bottom-right corner (closed shadow root, hidden when
// printing) with slower / pause / faster / stop and the speed. Space pauses and resumes, Up/Down change the speed,
// Esc stops (never while typing in a field). It reads only scroll positions and sizes, never the page's text, and
// changes nothing on the page. Esc, "Stop", the control's × or a reload removes the control and every listener.
(() => {
  const Core = self.AutoScrollCore;
  const want = self.__asWant || {};
  if (self.__asApi) { self.__asApi.update(want); return self.__asApi.state(); }

  let s = Core.normalize(want);
  const se = document.scrollingElement || document.documentElement;

  // Where to scroll: the page, or the biggest scrolling panel in the middle of the window when the page can't scroll.
  function findScroller() {
    const cands = [{ kind: 'page', el: null, max: se.scrollHeight - se.clientHeight }];
    const seen = new Set();
    const w = window.innerWidth, h = window.innerHeight;
    for (const [x, y] of [[w / 2, h / 2], [w / 2, h / 3], [w / 2, h * 2 / 3], [w / 3, h / 2]]) {
      for (const el of document.elementsFromPoint(x, y) || []) {
        if (seen.has(el) || el === host || el === document.documentElement) continue;
        seen.add(el);
        if (!Core.scrollsY(getComputedStyle(el).overflowY)) continue;
        const r = el.getBoundingClientRect();
        const vis = Math.max(0, Math.min(r.right, w) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, h) - Math.max(r.top, 0));
        cands.push({ kind: 'panel', el, max: el.scrollHeight - el.clientHeight, area: vis });
      }
    }
    return Core.pickScroller(cands);
  }
  const metrics = sc => sc.kind === 'page'
    ? { top: window.scrollY || se.scrollTop || 0, max: Math.max(0, se.scrollHeight - se.clientHeight) }
    : { top: sc.el.scrollTop, max: Math.max(0, sc.el.scrollHeight - sc.el.clientHeight) };
  const move = (sc, n) => (sc.kind === 'page' ? window : sc.el).scrollBy({ top: n, left: 0, behavior: 'instant' });

  let sc = null, running = false, counting = 0, end = false, raf = 0, tst = null, countTimer = 0, hintTimer = 0;

  const host = document.createElement('div');
  host.style.cssText = 'all: initial; position: fixed; left: 0; right: 0; bottom: 0; height: 0; z-index: 2147483647; pointer-events: none;';
  sc = findScroller();
  if (!sc) return { on: false, reason: 'noscroll' };
  { const m = metrics(sc); if (m.max - m.top <= 0.5) return { on: false, reason: 'end' }; }

  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = [
    ':host { all: initial; }',
    '.wrap { position: absolute; left: 0; right: 0; bottom: 0; height: 0; font: 13px/1.3 system-ui, -apple-system, "Segoe UI", Arial, sans-serif; }',
    '.bar { position: absolute; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 4px; background: #0f172a; color: #f8fafc; border-radius: 999px; padding: 5px 6px; box-shadow: 0 4px 16px rgba(0,0,0,.35); pointer-events: auto; user-select: none; }',
    '.bar button { all: unset; width: 30px; height: 30px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: 700; cursor: pointer; color: #f8fafc; background: #1e293b; }',
    '.bar button:hover { background: #334155; }',
    '.bar button.main { background: #0d9488; }',
    '.bar span { min-width: 92px; text-align: center; font-weight: 600; padding: 0 6px; white-space: nowrap; }',
    '.hint { position: absolute; left: 50%; bottom: 70px; transform: translateX(-50%); background: #0f172a; color: #f8fafc; padding: 8px 14px; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.3); white-space: nowrap; transition: opacity .4s; pointer-events: none; }',
    '.hint.gone { opacity: 0; }',
    '[hidden] { display: none !important; }',
    '@media print { :host, .wrap { display: none !important; } }',
  ].join('\n');
  const wrap = document.createElement('div'); wrap.className = 'wrap';
  const bar = document.createElement('div'); bar.className = 'bar';
  const btn = (txt, label, act, cls) => {
    const b = document.createElement('button');
    b.textContent = txt; b.title = label; b.setAttribute('aria-label', label); b.tabIndex = -1;
    if (cls) b.className = cls;
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); }); // keep focus (and Space) on the page
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); act(); });
    return b;
  };
  const bSlow = btn('−', 'Slower (↓)', () => api.slower());
  const bMain = btn('❚❚', 'Pause (Space)', () => api.toggle(), 'main');
  const bFast = btn('+', 'Faster (↑)', () => api.faster());
  const label = document.createElement('span');
  const bStop = btn('×', 'Stop (Esc)', () => api.remove());
  bar.append(bSlow, bMain, bFast, label, bStop);
  const hint = document.createElement('div'); hint.className = 'hint'; hint.hidden = true;
  wrap.append(bar, hint);
  root.append(style, wrap);

  function state() {
    const m = metrics(sc);
    return { on: true, running, counting, end, paused: !running && !counting && !end, speed: s.speed, settings: Object.assign({}, s), remaining: Math.max(0, m.max - m.top), scroller: sc.kind };
  }
  function paint() {
    const st = state();
    bar.hidden = !(s.bar || counting);
    label.textContent = Core.barText(st);
    const play = !running && !counting;
    bMain.textContent = play ? '▶' : '❚❚';
    bMain.title = play ? 'Resume (Space)' : 'Pause (Space)';
    bMain.setAttribute('aria-label', bMain.title);
  }

  function frame(t) {
    raf = 0;
    if (!running) return;
    const m = metrics(sc);
    const r = Core.tick(tst, t, m.top, s.speed, m.max);
    tst = r.st;
    if (r.move) move(sc, r.move);
    if (r.end) { running = false; end = true; paint(); return; }
    raf = requestAnimationFrame(frame);
  }
  function run() {
    if (!sc || (sc.el && !sc.el.isConnected)) sc = findScroller() || sc;
    const m = metrics(sc);
    if (m.max - m.top <= 0.5) { running = false; end = true; paint(); return; }
    end = false; running = true; tst = null;
    if (!raf) raf = requestAnimationFrame(frame);
    paint();
  }
  function pause() {
    running = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (counting) { clearTimeout(countTimer); counting = 0; }
    paint();
  }
  function countdown() {
    counting = Core.COUNTDOWN; paint();
    const next = () => { counting--; if (counting > 0) { paint(); countTimer = setTimeout(next, 1000); } else { counting = 0; run(); } };
    countTimer = setTimeout(next, 1000);
  }
  function showHint() {
    hint.textContent = Core.HINT;
    hint.hidden = false; hint.className = 'hint';
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { hint.className = 'hint gone'; }, 4000);
  }
  function target(e) {
    let t = (e.composedPath && e.composedPath()[0]) || e.target || document.activeElement;
    if (!t || t.nodeType !== 1 || t === host) t = document.activeElement;
    if (!t || t.nodeType !== 1) return null;
    return { tag: t.tagName, type: t.getAttribute && t.getAttribute('type'), editable: !!t.isContentEditable, role: t.getAttribute && t.getAttribute('role') };
  }
  function onKey(e) {
    const act = Core.keyAction({ key: e.key, repeat: e.repeat, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, typing: Core.isTyping(target(e)) });
    if (!act) return;
    e.preventDefault(); e.stopPropagation();
    if (act.type === 'stop') api.remove();
    else if (act.type === 'toggle') api.toggle();
    else if (act.type === 'faster') api.faster();
    else if (act.type === 'slower') api.slower();
  }

  const api = {
    update(next) { s = Core.normalize(Object.assign({}, s, next)); paint(); return state(); },
    toggle() { if (running || counting) pause(); else run(); return state(); },
    faster() { s.speed = Core.faster(s.speed); paint(); return state(); },
    slower() { s.speed = Core.slower(s.speed); paint(); return state(); },
    state,
    remove() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(countTimer); clearTimeout(hintTimer);
      window.removeEventListener('keydown', onKey, true);
      host.remove();
      delete self.__asApi;
      return true;
    },
  };
  window.addEventListener('keydown', onKey, true);
  document.documentElement.appendChild(host);
  self.__asApi = api;
  showHint();
  if (s.countdown) countdown(); else run();
  return state();
})();
