// Popup (also used as a small window when Chrome can't open the popup): reads the time in the text handed
// over by the right-click menu (or typed in the box), converts it to your time zone and your chosen
// cities, and lets you copy the result and pick cities and a 12/24-hour clock. Uses textContent only.
'use strict';
const C = self.TimeZoneCore;
const $ = id => document.getElementById(id);
const LOCAL = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let settings = C.sanitize(undefined);
let source = null; // 'selection' | 'edited' | null
let at = null;
let current = null; // last successful parse

if (typeof location !== 'undefined' && /[?&]window=1/.test(location.search || '')) document.body.className = 'window';

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

function render() {
  const text = $('text').value;
  const r = C.parse(text, { now: Date.now(), local: LOCAL });
  current = r.ok ? r : null;
  const rows = [];
  $('alt').textContent = '';
  if (r.ok) {
    $('readAs').className = 'readas';
    $('readAs').textContent = 'Read as: ' + C.sourceText(r, settings.hour12);
    $('rel').textContent = C.relative(r.now, r.start);
    const out = C.convert(r, settings);
    for (const x of out.rows) {
      const li = el('li', x.mine ? 'mine' : '');
      const left = el('div');
      left.appendChild(el('div', 'place', x.mine ? `Your time (${C.cityLabel(LOCAL)})` : x.label));
      left.appendChild(el('div', 'off', x.offset));
      const right = el('div');
      right.appendChild(el('div', 't', x.time));
      right.appendChild(el('div', 'd', x.date + (x.shift ? ` · ${x.shift}` : '')));
      li.appendChild(left); li.appendChild(right);
      rows.push(li);
    }
    if (out.altRow) $('alt').textContent = `${out.altRow.label}: ${out.altRow.time}, ${out.altRow.date}`;
  } else {
    $('readAs').className = 'readas none';
    $('readAs').textContent = r.reason === 'empty'
      ? 'Select a time on a page and right-click it, or type one in the box above.'
      : r.reason === 'bad-date' ? 'That date does not exist. Check the day and month.'
      : 'No time found in this text. Try something like "3 PM EST", "14:00 GMT" or "9:30am PT on Friday".';
    $('rel').textContent = '';
  }
  $('rows').replaceChildren(...rows);
  $('note').textContent = r.ok ? r.notes.join(' ') : '';
  if (source === 'selection') $('source').textContent = `Converting the text you selected${at ? ' at ' + hhmm(at) : ''}.`;
  else if (source === 'edited' && text) $('source').textContent = 'Converting the text in the box.';
  else $('source').textContent = 'Select a time on a page, right-click it and choose "Convert … to my time". Or type one below.';
  $('copyBtn').disabled = !current;
  $('clearBtn').disabled = !text;
}

function renderSettings() {
  const items = settings.cities.map(z => {
    const li = el('li');
    li.appendChild(el('span', '', `${C.cityLabel(z)} `));
    const b = el('button', '', 'Remove');
    b.type = 'button';
    b.setAttribute('aria-label', `Remove ${C.cityLabel(z)}`);
    b.addEventListener('click', () => saveSettings({ cities: settings.cities.filter(c => c !== z) }));
    li.appendChild(b);
    return li;
  });
  $('cityList').replaceChildren(...items);
  const opts = [el('option', '', 'Add a city…')];
  opts[0].value = '';
  for (const c of C.CITIES.slice().sort((a, b) => a.label.localeCompare(b.label))) {
    if (settings.cities.includes(c.zone)) continue;
    const o = el('option', '', c.label); o.value = c.zone; opts.push(o);
  }
  $('addCity').replaceChildren(...opts);
  $('addCity').value = '';
  const full = settings.cities.length >= C.MAX_CITIES;
  $('addCity').disabled = full; $('addBtn').disabled = full;
  $('cityNote').textContent = full ? `Up to ${C.MAX_CITIES} cities. Remove one to add another.` : (settings.cities.length ? '' : 'No cities chosen: only your own time is shown.');
  $('hour24').checked = !settings.hour12;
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
  try { await navigator.clipboard.writeText(C.summary(current, settings)); $('status').textContent = 'Times copied to the clipboard.'; }
  catch (e) { $('status').textContent = 'Could not copy. Select the times and copy them by hand.'; }
});

$('clearBtn').addEventListener('click', async () => {
  await chrome.storage.session.remove('last');
  show(null);
  $('status').textContent = '';
});

$('addBtn').addEventListener('click', async () => {
  const z = $('addCity').value;
  if (z) await saveSettings({ cities: settings.cities.concat([z]) });
});
$('hour24').addEventListener('change', () => saveSettings({ hour12: !$('hour24').checked }));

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
