// Popup (also used as a small window when Chrome can't open the popup): reads the numbers in the text handed
// over by the right-click menu (or typed in the box), lets you pick which one to work with, and shows
// X% of it (plus/minus X%), the % change to another number, and the amount with GST/VAT added or taken out.
// The percent, tax rate and tax name you choose are remembered. Uses textContent only.
'use strict';
const C = self.PctCore;
const $ = id => document.getElementById(id);
let settings = C.sanitize(undefined);
let source = null; // 'selection' | 'edited' | null
let at = null;
let r = null; // C.analyze() of the box
let baseIndex = 0; // which amount is used
let pctEdited = false, toEdited = false;
let sections = null; // last successful result

if (typeof location !== 'undefined' && /[?&]window=1/.test(location.search || '')) document.body.className = 'window';

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const plain = n => String(C.round(n, 6));

// Fills the small boxes from the text: the % written in it, and the next amount for "% change".
function fillFromText() {
  if (!pctEdited) $('pct').value = r && r.percent ? plain(r.percent.value) : plain(settings.percent);
  if (!toEdited) {
    const o = C.otherFor(r, baseIndex);
    $('to').value = o ? C.fmt(o.value, o.style) : '';
  }
}

function render() {
  const ok = !!(r && r.ok);
  $('result').hidden = !ok;
  sections = null;
  const picks = [];
  if (!ok) {
    $('readas').className = 'readas none';
    $('readas').textContent = !r || r.reason === 'empty'
      ? 'Select a number or price on a page and right-click it, or type one in the box above.'
      : r.reason === 'percentOnly'
        ? 'Only a percentage found. Add the amount too, like "18% of ₹2,500".'
        : 'No number found in this text. Try something like "₹1,499", "$80 to $60" or "2,50,000".';
  } else {
    const base = r.amounts[baseIndex];
    $('readas').className = 'readas';
    $('readas').textContent = `Working with ${C.fmt(base.value, base.style)}`;
    if (r.amounts.length > 1) {
      r.amounts.forEach((a, i) => {
        const b = el('button', '', C.fmt(a.value, a.style));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(i === baseIndex));
        b.addEventListener('click', () => { baseIndex = i; fillFromText(); render(); });
        picks.push(b);
      });
    }
    const p = C.readOne($('pct').value), t = C.readOne($('to').value), rt = C.readOne($('rate').value);
    sections = C.calculate(base, {
      percent: p ? p.value : NaN,
      to: t && t.kind === 'amount' ? t : null,
      rate: rt ? rt.value : NaN,
      taxName: $('taxName').value || settings.taxName,
    });
    for (const s of sections) {
      const li = s.rows.map(x => { const e = el('li'); e.appendChild(el('span', 'label', x.label)); e.appendChild(el('span', 'value', x.value)); e.appendChild(el('span', 'also', x.also || '')); return e; });
      $(s.id + 'Rows').replaceChildren(...li);
      $(s.id + 'Hint').textContent = s.hint || '';
    }
    if (!sections.some(s => s.rows.length)) sections = null;
  }
  if (!ok) for (const id of ['of', 'change', 'tax']) { $(id + 'Rows').replaceChildren(); $(id + 'Hint').textContent = ''; }
  $('picks').replaceChildren(...picks);
  $('note').textContent = ok ? r.notes.join(' ') : '';
  const text = $('text').value;
  if (source === 'selection') $('source').textContent = `Using the text you selected${at ? ' at ' + hhmm(at) : ''}.`;
  else if (source === 'edited' && text) $('source').textContent = 'Using the text in the box.';
  else $('source').textContent = 'Select a number or price on a page, right-click it and choose "Percentages for …". Or type one below.';
  $('copyBtn').disabled = !sections;
  $('clearBtn').disabled = !text;
}

function renderSettings() {
  $('taxName').value = settings.taxName;
  $('rate').value = plain(settings.rate);
}

function analyzeBox() {
  r = C.analyze($('text').value);
  baseIndex = r.ok ? r.baseIndex : 0;
}

function show(last) {
  if (last && typeof last.text === 'string') { $('text').value = last.text; source = last.source || 'selection'; at = last.at || null; }
  else { $('text').value = ''; source = null; at = null; }
  pctEdited = false; toEdited = false;
  analyzeBox(); fillFromText(); render();
}

async function saveSettings(patch) {
  settings = C.sanitize(Object.assign({}, settings, patch));
  await chrome.storage.local.set({ settings });
}

$('text').addEventListener('input', () => {
  source = 'edited'; at = Date.now();
  analyzeBox(); fillFromText(); render();
  const text = $('text').value;
  if (text) chrome.storage.session.set({ last: { text, at, source } });
  else chrome.storage.session.remove('last');
});
$('pct').addEventListener('input', () => { pctEdited = true; render(); });
$('pct').addEventListener('change', async () => { const p = C.readOne($('pct').value); if (p && p.value !== 0) await saveSettings({ percent: p.value }); });
$('to').addEventListener('input', () => { toEdited = true; render(); });
$('rate').addEventListener('input', () => render());
$('rate').addEventListener('change', async () => { const p = C.readOne($('rate').value); if (p && p.value > 0 && p.value <= 100) await saveSettings({ rate: p.value }); });
$('taxName').addEventListener('change', async () => { render(); await saveSettings({ taxName: $('taxName').value }); });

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
