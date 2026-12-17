// Popup: "Pick a colour" opens Chrome's built-in eyedropper (the EyeDropper web API, no permission needed).
// The colour of the pixel you click is shown as HEX, RGB and HSL with its nearest CSS colour name, copied in
// the format you choose and added to your recent picks (colour and time only, kept in chrome.storage.local).
// You can also type a colour to convert it. Uses textContent only; makes no network requests.
'use strict';
const C = self.ColourCore;
const $ = id => document.getElementById(id);
let settings = C.sanitize(undefined);
let history = [];
let current = null; // { c, from: 'pick' | 'typed' | 'history' }
let picking = false;
const hasDropper = typeof self.EyeDropper === 'function';

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const LABEL = { hex: 'HEX', rgb: 'RGB', hsl: 'HSL' };

function render() {
  const has = !!current;
  $('result').hidden = !has;
  $('empty').hidden = has;
  if (has) {
    const d = C.describe(current.c, settings);
    $('swatch').style.setProperty('--swatch', d.swatch);
    $('swatch').className = 'swatch ' + (current.c.a < 0.5 ? 'light' : d.dark ? 'dark' : 'light');
    $('swatchHex').textContent = d.hex;
    $('name').textContent = d.name;
    $('hexVal').textContent = d.hex;
    $('rgbVal').textContent = d.rgb;
    $('hslVal').textContent = d.hsl;
  }
  const curHex = has ? C.toHex(Object.assign({}, current.c, { a: 1 }), false) : null;
  const buttons = history.map(h => {
    const b = el('button');
    b.type = 'button';
    b.style.background = h.hex;
    const shown = settings.upper ? h.hex.toUpperCase() : h.hex;
    b.title = shown + (h.at ? ' · picked at ' + hhmm(h.at) : '');
    b.setAttribute('aria-label', shown);
    b.setAttribute('aria-pressed', String(!!(has && current.from === 'history' && curHex === h.hex)));
    b.addEventListener('click', () => { current = { c: C.parse(h.hex), from: 'history' }; $('status').textContent = ''; render(); });
    return b;
  });
  $('history').replaceChildren(...buttons);
  $('historyEmpty').hidden = history.length > 0;
  $('clearBtn').disabled = history.length === 0;
  $('pickBtn').disabled = !hasDropper || picking;
  $('pickBtn').textContent = picking ? 'Click any pixel… (Esc to cancel)' : 'Pick a colour';
  if (!hasDropper) $('how').textContent = 'This version of Chrome does not offer the eyedropper here. You can still type a colour below.';
}

async function copy(fmt, auto) {
  if (!current) return false;
  const text = C.format(current.c, fmt, settings);
  try {
    await navigator.clipboard.writeText(text);
    $('status').textContent = (auto ? `Picked ${C.toHex(current.c, settings.upper)}. ` : '') + `${text} copied to the clipboard.`;
    return true;
  } catch (e) {
    $('status').textContent = (auto ? `Picked ${C.toHex(current.c, settings.upper)}. ` : '') + 'Could not copy. Select the value and copy it by hand.';
    return false;
  }
}

async function pick() {
  if (!hasDropper || picking) return;
  picking = true; $('status').textContent = ''; render();
  let result = null;
  try { result = await new self.EyeDropper().open(); }
  catch (e) { $('status').textContent = e && e.name === 'AbortError' ? 'Pick cancelled.' : 'Could not pick a colour here. Try again.'; }
  picking = false;
  let c = result && C.parse(result.sRGBHex);
  // A fully transparent answer means Chrome could not read that spot (for example outside its window on
  // some systems); say so rather than show a made-up colour. Picked colours are otherwise always opaque.
  if (c && c.a === 0) { c = null; $('status').textContent = 'Chrome could not read the colour there. Try a spot inside a Chrome window.'; }
  else if (c) c.a = 1;
  if (c) {
    current = { c, from: 'pick' };
    history = C.addToHistory(history, c, Date.now());
    $('typed').value = ''; $('typedNote').textContent = '';
    render();
    await chrome.storage.local.set({ history });
    if (settings.autoCopy !== 'off') await copy(settings.autoCopy, true);
    else $('status').textContent = `Picked ${C.toHex(c, settings.upper)}.`;
  } else render();
}

async function saveSettings(patch) {
  settings = C.sanitize(Object.assign({}, settings, patch));
  await chrome.storage.local.set({ settings });
}

$('pickBtn').addEventListener('click', pick);
$('copyHex').addEventListener('click', () => copy('hex'));
$('copyRgb').addEventListener('click', () => copy('rgb'));
$('copyHsl').addEventListener('click', () => copy('hsl'));
$('typed').addEventListener('input', () => {
  const v = $('typed').value;
  const c = C.parse(v);
  $('status').textContent = '';
  if (c) { current = { c, from: 'typed' }; $('typedNote').textContent = ''; }
  else $('typedNote').textContent = v.trim() ? 'Not a colour I can read. Try #1e90ff, rgb(30, 144, 255), hsl(210, 100%, 56%) or tomato.' : '';
  render();
});
$('clearBtn').addEventListener('click', async () => {
  history = [];
  await chrome.storage.local.remove('history');
  if (current && current.from === 'history') current = null;
  $('status').textContent = 'History cleared.';
  render();
});
$('autoCopy').addEventListener('change', () => saveSettings({ autoCopy: $('autoCopy').value }));
$('upper').addEventListener('change', async () => { await saveSettings({ upper: $('upper').checked }); render(); });

// Another open popup or window may pick or clear at the same time.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.history) { history = C.cleanHistory(changes.history.newValue); render(); }
});

self.popupReady = (async () => {
  const { settings: s, history: h } = await chrome.storage.local.get(['settings', 'history']);
  settings = C.sanitize(s);
  history = C.cleanHistory(h);
  $('autoCopy').value = settings.autoCopy;
  $('upper').checked = settings.upper;
  if (history.length) current = { c: C.parse(history[0].hex), from: 'history' };
  render();
})();
