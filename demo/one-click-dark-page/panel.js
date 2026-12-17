'use strict';
(async function () {
  const btn = document.getElementById('toggleBtn');
  const stateEl = document.getElementById('state');
  const detail = document.getElementById('detail');
  const KEY = 'demo-dark-css';
  const sampleWin = () => window.parent.document.getElementById('sampleFrame').contentWindow;
  async function load(win, file) {
    const src = await fetch(new URL(file, new URL('./', location.href))).then(r => r.text());
    return new win.Function('document', 'location', 'self', 'window', 'globalThis', 'src', 'return eval(src);')(win.document, win.location, win, win, win, src);
  }
  function show(on, st) {
    stateEl.textContent = on ? 'Dark' : 'Normal';
    stateEl.className = 's' + (on ? ' on' : '');
    btn.textContent = on ? 'Turn it back' : 'Make this page dark';
    detail.textContent = on && st ? `${st.photo || 0} photo banner(s) kept in normal colours, ${st.icon || 0} small icon(s) kept visible.` : '';
    try { window.parent.__demoSetBadge && window.parent.__demoSetBadge(on ? 'ON' : ''); } catch (e) {}
  }
  btn.addEventListener('click', async () => {
    const win = sampleWin();
    const doc = win.document;
    const style = doc.getElementById(KEY);
    if (style) {
      style.remove();
      if (win.__ocdpApi) win.__ocdpApi.remove();
      show(false);
      return;
    }
    await load(win, 'lib/core.js');
    const st = await load(win, 'content/dark.js');
    const s = doc.createElement('style');
    s.id = KEY;
    s.textContent = win.DarkPageCore.css(st && st.canvas);
    doc.documentElement.appendChild(s);
    show(true, st);
  });
  show(false);
})();
