// Pixel Ruler popup. Opening the popup (a click on the toolbar button) grants activeTab; the popup then asks the
// tab, with one small function, whether the ruler is already on and what the last measurement was. "Start
// measuring" injects lib/core.js and content/ruler.js into that tab and closes the popup so you can drag on the
// page; while it is on, changing a setting updates it straight away and "Stop measuring" removes it. The last
// measurement can be copied (on a button press). Nothing is saved.
'use strict';
(function () {
  const Core = (typeof PixelRulerCore !== 'undefined') ? PixelRulerCore : self.PixelRulerCore;
  const $ = id => document.getElementById(id);
  let tabId = null, on = false, s = Core.normalize(Core.DEFAULTS), ready = false, last = null;

  // These run in the page's isolated world (serialized by chrome.scripting), so they must be self-contained.
  function probe() {
    const st = self.__prApi ? self.__prApi.state() : null;
    return { on: !!st, settings: st ? st.settings : null, last: st ? st.last : (self.__prLast || null) };
  }
  function setWant(want) { self.__prWant = want; return true; }
  function removeRuler() { return self.__prApi ? self.__prApi.remove() : false; }

  function setStatus(text, cls) { $('status').textContent = text; $('status').className = cls || 'muted'; }
  const pageError = () => setStatus('The page changed or was closed. Open the popup again.', 'warn');

  function build() {
    for (const [k, c] of Object.entries(Core.COLORS)) {
      const lab = document.createElement('label');
      const inp = document.createElement('input');
      inp.type = 'radio'; inp.name = 'color'; inp.value = k;
      inp.addEventListener('change', () => { if (inp.checked) change('color', k); });
      const sp = document.createElement('span');
      sp.textContent = c.label; sp.style.background = c.hex;
      lab.title = c.label;
      lab.append(inp, sp);
      $('colors').appendChild(lab);
    }
    $('snap').addEventListener('change', () => change('snap', $('snap').checked));
    $('guides').addEventListener('change', () => change('guides', $('guides').checked));
    $('toggleBtn').addEventListener('click', toggle);
    $('copyBtn').addEventListener('click', copy);
  }
  function show() {
    for (const inp of document.querySelectorAll('input[type=radio]')) inp.checked = s[inp.name] === inp.value;
    $('snap').checked = s.snap; $('guides').checked = s.guides;
    $('toggleBtn').textContent = on ? 'Stop measuring' : 'Start measuring';
    $('toggleBtn').className = on ? 'primary on' : 'primary';
    $('toggleBtn').disabled = !ready;
    $('lastBox').hidden = !last;
    if (last) { $('lastSize').textContent = Core.sizeText(last); $('lastInfo').textContent = Core.detailText(last); }
  }

  async function draw() {
    await chrome.scripting.executeScript({ target: { tabId }, func: setWant, args: [s] });
    const out = await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/core.js', 'content/ruler.js'] });
    const r = out && out[out.length - 1] && out[out.length - 1].result;
    if (r && r.settings) s = Core.normalize(r.settings);
    on = true;
  }
  async function change(name, value) {
    s = Core.normalize(Object.assign({}, s, { [name]: value }));
    show();
    if (!on) return;
    try { await draw(); setStatus(Core.summary({ on })); } catch (e) { pageError(); }
  }
  async function toggle() {
    try {
      if (on) {
        await chrome.scripting.executeScript({ target: { tabId }, func: removeRuler });
        on = false;
        show();
        setStatus('Measuring stopped. The page is back as it was.', 'muted');
      } else {
        await draw();
        show();
        setStatus('Measuring is on. Drag on the page…', 'good');
        // Close the popup so the page is free to drag on (it would close on the first click anyway).
        setTimeout(() => window.close(), 150);
      }
    } catch (e) { pageError(); }
  }
  async function copy() {
    if (!last) return;
    const text = Core.copyText(last);
    try { await navigator.clipboard.writeText(text); setStatus(`Copied: ${text}`, 'good'); }
    catch (e) { setStatus('Chrome did not allow copying. Select the size and copy it by hand.', 'warn'); }
  }

  async function init() {
    build();
    show();
    let st;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab.id;
      const out = await chrome.scripting.executeScript({ target: { tabId }, func: probe });
      st = out && out[0] && out[0].result;
      if (!st) throw new Error('no result');
    } catch (e) {
      setStatus('Chrome doesn\'t let extensions onto this page (chrome:// pages, the Chrome Web Store, the PDF viewer). Open a normal web page and try again.', 'bad');
      for (const f of document.querySelectorAll('fieldset, .opt input')) f.disabled = true;
      return;
    }
    on = !!st.on;
    if (st.settings) s = Core.normalize(st.settings);
    last = st.last || null;
    ready = true;
    show();
    setStatus(Core.summary({ on, last }), on ? 'good' : 'muted');
  }
  self.__popupReady = init();
})();
