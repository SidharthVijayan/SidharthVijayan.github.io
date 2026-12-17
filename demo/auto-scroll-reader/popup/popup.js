// Auto-Scroll Reader popup. Opening the popup (a click on the toolbar button) grants activeTab; the popup then asks
// the tab, with one small function, whether the scroller is already on there. "Start scrolling" injects lib/core.js
// and content/scroller.js into that tab and closes the popup so the page is free to read; while it is on, Pause /
// Resume and Stop work from here, and moving the speed slider or changing an option updates it straight away.
// Nothing is saved.
'use strict';
(function () {
  const Core = (typeof AutoScrollCore !== 'undefined') ? AutoScrollCore : self.AutoScrollCore;
  const $ = id => document.getElementById(id);
  let tabId = null, st = null, s = Core.normalize(Core.DEFAULTS), ready = false;

  // These run in the page's isolated world (serialized by chrome.scripting), so they must be self-contained.
  function probe() { return self.__asApi ? self.__asApi.state() : { on: false }; }
  function setWant(want) { self.__asWant = want; return true; }
  function toggleScroll() { return self.__asApi ? self.__asApi.toggle() : { on: false }; }
  function removeScroller() { return self.__asApi ? self.__asApi.remove() : false; }

  const on = () => !!(st && st.on);
  function setStatus(text, cls) { $('status').textContent = text; $('status').className = cls || 'muted'; }
  const pageError = () => setStatus('The page changed or was closed. Open the popup again.', 'warn');

  function show() {
    $('speed').max = String(Core.SPEEDS.length - 1);
    $('speed').value = String(Core.speedIndex(s.speed));
    $('speedOut').textContent = Core.speedText(s.speed);
    $('bar').checked = s.bar; $('countdown').checked = s.countdown;
    const running = on() && (st.running || st.counting);
    $('toggleBtn').textContent = !on() ? 'Start scrolling' : running ? 'Pause' : 'Resume';
    $('toggleBtn').disabled = !ready;
    $('stopBtn').textContent = 'Stop';
    $('stopBtn').disabled = !ready || !on();
  }
  function status() {
    const cls = !st || !st.on ? (st && st.reason ? 'warn' : 'muted') : (st.running || st.counting) ? 'good' : 'muted';
    setStatus(Core.summary(st), cls);
  }

  async function draw() {
    await chrome.scripting.executeScript({ target: { tabId }, func: setWant, args: [s] });
    const out = await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/core.js', 'content/scroller.js'] });
    const r = out && out[out.length - 1] && out[out.length - 1].result;
    st = r || { on: false };
    if (st.settings) s = Core.normalize(st.settings);
  }
  async function change(name, value) {
    s = Core.normalize(Object.assign({}, s, { [name]: value }));
    show();
    if (!on()) return;
    try { await draw(); show(); status(); } catch (e) { pageError(); }
  }
  async function toggle() {
    try {
      if (!on()) {
        await draw();
        show(); status();
        // Close the popup so the page can be read (it would close on the first click on the page anyway).
        if (on()) setTimeout(() => window.close(), 150);
      } else {
        const out = await chrome.scripting.executeScript({ target: { tabId }, func: toggleScroll });
        st = (out && out[0] && out[0].result) || { on: false };
        show(); status();
      }
    } catch (e) { pageError(); }
  }
  async function stop() {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, func: removeScroller });
      st = { on: false };
      show();
      setStatus('Stopped. The page stays where it is.', 'muted');
    } catch (e) { pageError(); }
  }

  async function init() {
    $('speed').addEventListener('input', () => change('speed', Core.SPEEDS[+$('speed').value]));
    $('bar').addEventListener('change', () => change('bar', $('bar').checked));
    $('countdown').addEventListener('change', () => change('countdown', $('countdown').checked));
    $('toggleBtn').addEventListener('click', toggle);
    $('stopBtn').addEventListener('click', stop);
    show();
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
    if (st.settings) s = Core.normalize(st.settings);
    ready = true;
    show(); status();
  }
  self.__popupReady = init();
})();
