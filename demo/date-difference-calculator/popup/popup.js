// Popup (also used as a small window when Chrome can't open the popup): reads the dates in the text handed
// over by the right-click menu (or typed in the box), lets you pick which one to work with, and shows its
// weekday, how long until or since it (days, weeks, months, weekdays), the time to another date, and the
// date plus or minus N days, weeks, months or years. The amount, unit and date order you choose are
// remembered. Uses textContent only.
'use strict';
const C = self.DateCore;
const $ = id => document.getElementById(id);
let settings = C.sanitize(undefined);
let source = null; // 'selection' | 'edited' | null
let at = null;
let r = null; // C.analyze() of the box
let baseIndex = 0; // which date is used
let toEdited = false;
let sections = null; // last successful result

if (typeof location !== 'undefined' && /[?&]window=1/.test(location.search || '')) document.body.className = 'window';

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const now = () => C.today(new Date());

// Fills "Compare with" from the text: the next date after the one in use.
function fillFromText() {
  if (toEdited) return;
  const o = C.otherFor(r, baseIndex);
  $('to').value = o ? C.shortDate(o, settings.order) : '';
}

function render() {
  const ok = !!(r && r.ok);
  $('result').hidden = !ok;
  sections = null;
  const picks = [];
  if (!ok) {
    $('readas').className = 'readas none';
    $('readas').textContent = !r || r.reason === 'empty'
      ? 'Select a date on a page and right-click it, or type one in the box above.'
      : 'No date found in this text. Try something like "25 Dec 2026", "2026-12-25" or "March 3".';
  } else {
    const base = r.dates[baseIndex];
    $('readas').className = 'readas';
    $('readas').textContent = C.fmtDate(base, settings.order);
    if (r.dates.length > 1) {
      r.dates.forEach((d, i) => {
        const b = el('button', '', C.shortDate(d, settings.order));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(i === baseIndex));
        b.addEventListener('click', () => { baseIndex = i; fillFromText(); render(); });
        picks.push(b);
      });
    }
    const today = now();
    sections = C.calculate(base, {
      today,
      to: C.readOne($('to').value, { order: settings.order, today }),
      toText: $('to').value,
      amount: C.readAmount($('amount').value),
      unit: $('unit').value || settings.unit,
      order: settings.order,
    });
    for (const s of sections) {
      const li = s.rows.map(x => { const e = el('li'); e.appendChild(el('span', 'label', x.label)); e.appendChild(el('span', 'value', x.value)); e.appendChild(el('span', 'also', x.also || '')); return e; });
      $(s.id + 'Rows').replaceChildren(...li);
      if ($(s.id + 'Hint')) $(s.id + 'Hint').textContent = s.hint || '';
    }
  }
  if (!ok) for (const id of ['today', 'between', 'add']) { $(id + 'Rows').replaceChildren(); if ($(id + 'Hint')) $(id + 'Hint').textContent = ''; }
  $('picks').replaceChildren(...picks);
  $('note').textContent = ok ? r.notes.join(' ') : '';
  const text = $('text').value;
  if (source === 'selection') $('source').textContent = `Using the text you selected${at ? ' at ' + hhmm(at) : ''}.`;
  else if (source === 'edited' && text) $('source').textContent = 'Using the text in the box.';
  else $('source').textContent = 'Select a date on a page, right-click it and choose "Date difference for …". Or type one below.';
  $('copyBtn').disabled = !sections;
  $('clearBtn').disabled = !text;
}

function renderSettings() {
  $('order').value = settings.order;
  $('amount').value = String(settings.amount);
  $('unit').value = settings.unit;
}

function analyzeBox() {
  r = C.analyze($('text').value, { order: settings.order, today: now() });
  baseIndex = r.ok ? Math.min(baseIndex, r.dates.length - 1) : 0;
}

function show(last) {
  if (last && typeof last.text === 'string') { $('text').value = last.text; source = last.source || 'selection'; at = last.at || null; }
  else { $('text').value = ''; source = null; at = null; }
  toEdited = false; baseIndex = 0;
  analyzeBox(); fillFromText(); render();
}

async function saveSettings(patch) {
  settings = C.sanitize(Object.assign({}, settings, patch));
  await chrome.storage.local.set({ settings });
}

$('text').addEventListener('input', () => {
  source = 'edited'; at = Date.now(); baseIndex = 0;
  analyzeBox(); fillFromText(); render();
  const text = $('text').value;
  if (text) chrome.storage.session.set({ last: { text, at, source } });
  else chrome.storage.session.remove('last');
});
$('to').addEventListener('input', () => { toEdited = true; render(); });
$('amount').addEventListener('input', () => render());
$('amount').addEventListener('change', async () => { const n = C.readAmount($('amount').value); if (n !== null) await saveSettings({ amount: n }); });
$('unit').addEventListener('change', async () => { render(); await saveSettings({ unit: $('unit').value }); });
$('order').addEventListener('change', async () => {
  await saveSettings({ order: $('order').value });
  analyzeBox(); fillFromText(); render();
});

$('copyBtn').addEventListener('click', async () => {
  if (!sections) return;
  try { await navigator.clipboard.writeText(C.summary(sections)); $('status').textContent = 'Results copied to the clipboard.'; }
  catch (e) { $('status').textContent = 'Could not copy. Select the results and copy them by hand.'; }
});

$('clearBtn').addEventListener('click', async () => {
  await chrome.storage.session.remove('last');
  show(null);
  $('status').textContent = '';
});

// A new right-click while the popup or window is open replaces the text.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.last && changes.last.newValue && changes.last.newValue.source === 'selection' && changes.last.newValue.text !== $('text').value) show(changes.last.newValue);
});

self.popupReady = (async () => {
  const [{ settings: s }, { last }] = await Promise.all([chrome.storage.local.get('settings'), chrome.storage.session.get('last')]);
  settings = C.sanitize(s);
  renderSettings();
  show(last);
})();
