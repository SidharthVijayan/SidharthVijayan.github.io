// Video Speed Controller popup. Opening the popup (a click on the toolbar button, or its keyboard shortcut) grants
// activeTab; the popup injects lib/core.js and content/page.js into that tab, which find the page's videos and
// audio players and turn on the S/D/R keys for this page. Speed buttons, the - and + buttons, "Other speed" and the
// S, D and R keys here call self.__vscApi in the page. Nothing is saved and nothing is sent anywhere.
'use strict';
(function () {
  const Core = (typeof SpeedCore !== 'undefined') ? SpeedCore : self.SpeedCore;
  const $ = id => document.getElementById(id);
  const presets = () => [...$('presets').querySelectorAll('button')];
  let tabId = null, st = null, ready = false;

  // These run in the page's isolated world (serialized by chrome.scripting), so they must be self-contained.
  function apiSet(r) { return self.__vscApi ? self.__vscApi.set(r) : null; }
  function apiOpts(o) { return self.__vscApi ? self.__vscApi.opts(o) : null; }
  function apiOff() { return self.__vscApi ? self.__vscApi.off() : null; }
  const run = async (func, args) => { const out = await chrome.scripting.executeScript({ target: { tabId }, func, args: args || [] }); return out && out[0] && out[0].result; };

  const setStatus = (t, cls) => { $('status').textContent = t; $('status').className = cls || 'muted'; };
  function players(s) {
    const v = s.videos, a = s.audios;
    const bits = [];
    if (v) bits.push(Core.plural(v, 'video'));
    if (a) bits.push(a === 1 ? '1 audio player' : `${a} audio players`);
    return bits.join(' and ');
  }
  // The speed the page is at: the playing video's (it can differ from the chosen one when "keep my speed" is off).
  const shown = () => (!st ? 1 : st.count ? st.current : st.rate != null ? st.rate : 1);
  function enable(on) {
    for (const id of ['slowerBtn', 'fasterBtn', 'custom', 'customBtn', 'keysOpt', 'holdOpt', 'alwaysOpt', 'offBtn']) $(id).disabled = !on;
    for (const b of presets()) b.disabled = !on;
  }
  function render() {
    const r = shown();
    $('speed').textContent = Core.format(r);
    for (const b of presets()) b.className = st && st.rate != null && Math.abs(+b.dataset.rate - st.rate) < 0.001 ? 'on' : '';
    $('slowerBtn').disabled = !ready || r <= Core.MIN; $('fasterBtn').disabled = !ready || r >= Core.MAX;
    $('keysOpt').checked = st.keys; $('holdOpt').checked = st.hold; $('alwaysOpt').checked = st.always;
    const list = $('list');
    while (list.firstChild) list.removeChild(list.firstChild);
    st.media.forEach((m, i) => { const li = document.createElement('li'); li.textContent = Core.describe(m, i); list.appendChild(li); });
    if (st.count > st.media.length) { const li = document.createElement('li'); li.className = 'more'; li.textContent = `and ${st.count - st.media.length} more`; list.appendChild(li); }
    const main = st.media.find(m => m.kind === 'video' && !m.paused && m.duration) || st.media.find(m => m.duration);
    $('saved').textContent = main && Math.abs(r - 1) > 0.001 ? `A ${Core.time(main.duration)} ${main.kind} takes ${Core.saved(main.duration, r)} at ${Core.format(r)}.` : '';
  }
  const blockedNote = () => (st.blocked ? ` ${st.blocked === 1 ? 'One embedded frame' : st.blocked + ' embedded frames'} from another site (such as a YouTube player inside an article) can't be reached; open that video on its own site.` : '');

  async function setSpeed(r) {
    if (!ready) return;
    let s;
    try { s = await run(apiSet, [Core.clamp(r)]); } catch (e) { s = null; }
    if (!s) return setStatus('The page changed or reloaded. Close the popup and open it again.', 'warn');
    st = s; render();
    if (!st.count) return setStatus(`Speed set to ${Core.format(st.rate)}. No video or audio is on the page yet; it will play at this speed when it starts.${blockedNote()}`, 'good');
    setStatus(`${players(st)} now ${st.count === 1 ? 'plays' : 'play'} at ${Core.format(st.rate)}.${blockedNote()}`, 'good');
  }
  async function setOpts() {
    if (!ready) return;
    let s;
    try { s = await run(apiOpts, [{ keys: $('keysOpt').checked, hold: $('holdOpt').checked, always: $('alwaysOpt').checked }]); } catch (e) { s = null; }
    if (!s) return setStatus('The page changed or reloaded. Close the popup and open it again.', 'warn');
    st = s; render();
    setStatus(st.keys ? 'Keys S, D and R work on this page while you watch.' : 'Keys are off for this page; use the buttons here.', 'muted');
  }
  async function onOff() {
    if (!ready) return;
    let s;
    try { s = await run(apiOff); } catch (e) { s = null; }
    if (!s) return setStatus('The page changed or reloaded. Close the popup and open it again.', 'warn');
    st = s; ready = false; render(); enable(false);
    setStatus('Turned off: the players are back at 1×, and the keys and badge are gone from this page. Open the popup again to turn it back on.', 'muted');
  }
  function onCustom(e) {
    if (e && e.preventDefault) e.preventDefault();
    const r = Core.parse($('custom').value);
    if (r == null) return setStatus('Type a speed from 0.25 to 4, such as 1.35, 1.35x or 135%.', 'warn');
    $('custom').value = '';
    setSpeed(r);
  }
  function onKey(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type === 'text')) return;
    const action = Core.keyAction(e, false);
    if (!action || !ready) return;
    if (e.preventDefault) e.preventDefault();
    setSpeed(Core.next(action, shown(), st.last));
  }

  async function init() {
    for (const b of presets()) b.addEventListener('click', () => setSpeed(+b.dataset.rate));
    $('slowerBtn').addEventListener('click', () => setSpeed(Core.step(shown(), -1)));
    $('fasterBtn').addEventListener('click', () => setSpeed(Core.step(shown(), 1)));
    $('customForm').addEventListener('submit', onCustom);
    for (const id of ['keysOpt', 'holdOpt', 'alwaysOpt']) $(id).addEventListener('change', setOpts);
    $('offBtn').addEventListener('click', onOff);
    document.addEventListener('keydown', onKey);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab.id;
      const out = await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/core.js', 'content/page.js'] });
      st = out && out[0] && out[0].result;
      if (!st) throw new Error('no result');
    } catch (e) {
      st = null;
      setStatus('Chrome doesn\'t let extensions work on this page (chrome:// pages, the Chrome Web Store, the PDF viewer). Open a page with a video and try again.', 'bad');
      return;
    }
    ready = true; enable(true); render();
    if (!st.count) setStatus(`No video or audio on this page yet. Pick a speed and it is used when one starts; the S, D and R keys work once a video is there.${blockedNote()}`, 'muted');
    else setStatus(`Found ${players(st)}${st.rate != null ? `, set to ${Core.format(st.rate)}` : ''}. Choose a speed, or use S, D and R on the page.${blockedNote()}`, 'muted');
  }
  self.__vscReady = init();
})();
