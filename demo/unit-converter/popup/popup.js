// Popup (also used as a small window when Chrome can't open the popup): finds the measurements in the
// text handed over by the right-click menu (or typed in the box), converts each one to the other system
// (metric <-> US/imperial), and lets you copy the results and choose US or UK cups, pints and gallons.
// Uses textContent only.
'use strict';
const C = self.UnitCore;
const $ = id => document.getElementById(id);
let settings = C.sanitize(undefined);
let source = null; // 'selection' | 'edited' | null
let at = null;
let current = null; // last successful result

if (typeof location !== 'undefined' && /[?&]window=1/.test(location.search || '')) document.body.className = 'window';

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

function render() {
  const text = $('text').value;
  const r = C.find(text, settings);
  current = r.ok ? r : null;
  const rows = [];
  if (r.ok) {
    $('summary').className = 'readas';
    $('summary').textContent = r.items.length === 1 ? 'Found 1 measurement' : `Found ${r.items.length} measurements`;
    for (const x of r.items) {
      const li = el('li');
      li.appendChild(el('div', 'kind', x.dimLabel));
      li.appendChild(el('div', 'from', x.from + ' ='));
      li.appendChild(el('div', 'to', x.to));
      li.appendChild(el('div', 'also', x.also.length ? 'also ' + x.also.join(' · ') : ''));
      rows.push(li);
    }
  } else {
    $('summary').className = 'readas none';
    $('summary').textContent = r.reason === 'empty'
      ? 'Select a measurement on a page and right-click it, or type one in the box above.'
      : 'No measurement found in this text. Try something like "5 ft 11 in", "180 lb", "25 °C" or "3 cups".';
  }
  $('rows').replaceChildren(...rows);
  $('note').textContent = r.ok ? r.notes.join(' ') : '';
  if (source === 'selection') $('source').textContent = `Converting the text you selected${at ? ' at ' + hhmm(at) : ''}.`;
  else if (source === 'edited' && text) $('source').textContent = 'Converting the text in the box.';
  else $('source').textContent = 'Select a measurement on a page, right-click it and choose "Convert units in …". Or type one below.';
  $('copyBtn').disabled = !current;
  $('clearBtn').disabled = !text;
}

function renderSettings() {
  $('measUs').checked = settings.measures === 'us';
  $('measUk').checked = settings.measures === 'uk';
}

async function saveSettings(patch) {
  settings = C.sanitize(Object.assign({}, settings, patch));
  await chrome.storage.local.set({ settings });
  renderSettings(); render();
}

function show(last) {
  if (last && typeof last.text === 'string') { $('text').value = last.text; source = last.source || 'selection'; at = last.at || null; }
  else { $('text').value = ''; source = null; at = null; }
  render();
}

$('text').addEventListener('input', () => {
  source = 'edited'; at = Date.now();
  render();
  const text = $('text').value;
  if (text) chrome.storage.session.set({ last: { text, at, source } });
  else chrome.storage.session.remove('last');
});

$('copyBtn').addEventListener('click', async () => {
  if (!current) return;
  try { await navigator.clipboard.writeText(C.summary(current)); $('status').textContent = 'Results copied to the clipboard.'; }
  catch (e) { $('status').textContent = 'Could not copy. Select the results and copy them by hand.'; }
});

$('clearBtn').addEventListener('click', async () => {
  await chrome.storage.session.remove('last');
  show(null);
  $('status').textContent = '';
});

$('measUs').addEventListener('change', () => { if ($('measUs').checked) saveSettings({ measures: 'us' }); });
$('measUk').addEventListener('change', () => { if ($('measUk').checked) saveSettings({ measures: 'uk' }); });

// A new right-click while the popup or window is open replaces the text.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.last && changes.last.newValue && changes.last.newValue.source === 'selection' && changes.last.newValue.text !== $('text').value) show(changes.last.newValue);
  if (area === 'local' && changes.settings && changes.settings.newValue) { settings = C.sanitize(changes.settings.newValue); renderSettings(); render(); }
});

self.popupReady = (async () => {
  const [{ settings: s }, { last }] = await Promise.all([chrome.storage.local.get('settings'), chrome.storage.session.get('last')]);
  settings = C.sanitize(s);
  renderSettings();
  show(last);
})();
