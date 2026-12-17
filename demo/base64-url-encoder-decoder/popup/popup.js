// Popup (also used as a small window when Chrome can't open the popup): encodes or decodes the text handed
// over by the right-click menu (or typed/pasted in the box) as Base64, URL encoding or HTML entities.
// New text is checked first: if it already looks encoded it is decoded, otherwise it is encoded with the
// last encoding you picked. Copy puts the result on the clipboard. Settings are saved locally.
// Uses textContent only.
'use strict';
const C = self.CodecCore;
const $ = id => document.getElementById(id);
let settings = C.sanitize(undefined);
let codec = 'base64', dir = 'encode';
let auto = true;     // true until the user picks an encoding or direction for this text
let source = null;   // 'selection' | 'edited' | null
let at = null;
let cut = false;
let current = null;  // last successful result

if (typeof location !== 'undefined' && /[?&]window=1/.test(location.search || '')) document.body.className = 'window';

function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const count = n => `${n.toLocaleString('en-US')} character${n === 1 ? '' : 's'}`;

function render() {
  const text = $('text').value;
  let why = '';
  if (auto) { const g = C.guess(text, settings); codec = g.codec; dir = g.dir; why = g.why || ''; }
  const r = C.convert(text, codec, dir, settings);
  current = r.ok ? r : null;
  const notes = [];
  if (cut && source === 'selection') notes.push(`Only the first ${C.MAX_CHARS.toLocaleString('en-US')} characters of your selection were kept.`);
  $('errorBox').hidden = true;
  $('gotoBtn').hidden = true;
  $('result').className = '';
  $('output').textContent = '';
  if (r.ok) {
    $('summary').className = 'readas ok';
    $('summary').textContent = C.summary(r);
    $('output').textContent = r.out;
    notes.push(...r.notes, `Result: ${count(r.out.length)} (from ${count(text.length)}).`);
  } else if (r.reason === 'error' || r.reason === 'binary') {
    $('result').className = 'bad';
    $('summary').className = 'readas bad';
    $('summary').textContent = C.summary(r);
    $('errorMsg').textContent = r.reason === 'error' ? r.error.message : r.message;
    $('errorBox').hidden = false;
    $('gotoBtn').hidden = r.reason !== 'error';
    if (r.notes) notes.push(...r.notes);
  } else {
    $('summary').className = 'readas none';
    $('summary').textContent = 'Select text on a page and right-click it, or paste it in the box above.';
  }
  $('why').textContent = why;
  $('note').textContent = notes.join(' ');
  if (source === 'selection') $('source').textContent = `Working on the text you selected${at ? ' at ' + hhmm(at) : ''}.`;
  else if (source === 'edited' && text) $('source').textContent = 'Working on the text in the box.';
  else $('source').textContent = 'Select text on a page, right-click it and choose "Encode or decode this text". Or paste it below.';
  for (const [id, c] of [['b64Btn', 'base64'], ['urlBtn', 'url'], ['htmlBtn', 'html']]) $(id).setAttribute('aria-pressed', String(codec === c));
  $('encBtn').setAttribute('aria-pressed', String(dir === 'encode'));
  $('decBtn').setAttribute('aria-pressed', String(dir === 'decode'));
  $('copyBtn').disabled = !current;
  $('useBtn').disabled = !current;
  $('clearBtn').disabled = !text;
}

function renderSettings() {
  for (const k of ['urlSafe', 'plusSpace', 'wholeUrl', 'htmlAll']) $(k).checked = settings[k];
}

async function saveSettings(patch) {
  settings = C.sanitize(Object.assign({}, settings, patch));
  await chrome.storage.local.set({ settings });
  renderSettings(); render();
}

function show(last) {
  if (last && typeof last.text === 'string') { $('text').value = last.text; source = last.source || 'selection'; at = last.at || null; cut = !!last.cut; }
  else { $('text').value = ''; source = null; at = null; cut = false; }
  auto = true;
  $('status').textContent = '';
  render();
}

function keep(text) {
  if (text) chrome.storage.session.set({ last: { text, at, source } });
  else chrome.storage.session.remove('last');
}

// Pasting over the whole box is new text, so it is checked afresh (like a new right-click).
let pasteAll = false;
$('text').addEventListener('paste', () => { const t = $('text'); pasteAll = !t.value || (t.selectionStart === 0 && t.selectionEnd === t.value.length); });
$('text').addEventListener('input', () => {
  source = 'edited'; at = Date.now(); cut = false;
  if (!$('text').value || pasteAll) auto = true;
  pasteAll = false;
  $('status').textContent = '';
  render();
  keep($('text').value);
});

for (const [id, c] of [['b64Btn', 'base64'], ['urlBtn', 'url'], ['htmlBtn', 'html']]) {
  $(id).addEventListener('click', () => {
    codec = c; auto = false; $('status').textContent = '';
    if (settings.codec !== c) saveSettings({ codec: c }); else render();
  });
}
$('encBtn').addEventListener('click', () => { dir = 'encode'; auto = false; $('status').textContent = ''; render(); });
$('decBtn').addEventListener('click', () => { dir = 'decode'; auto = false; $('status').textContent = ''; render(); });

$('gotoBtn').addEventListener('click', () => {
  const r = C.convert($('text').value, codec, dir, settings);
  if (r.ok || r.reason !== 'error') return;
  const t = $('text'), p = Math.min(r.error.pos, t.value.length);
  t.focus();
  t.setSelectionRange(p, Math.min(p + (t.value[p] === '%' ? 3 : 1), t.value.length));
});

$('copyBtn').addEventListener('click', async () => {
  if (!current) return;
  try { await navigator.clipboard.writeText(current.out); $('status').textContent = `${current.dir === 'decode' ? 'Decoded' : 'Encoded'} text copied to the clipboard.`; }
  catch (e) { $('status').textContent = 'Could not copy. Select the result and copy it by hand.'; }
});

$('useBtn').addEventListener('click', () => {
  if (!current) return;
  $('text').value = current.out.slice(0, C.MAX_CHARS);
  source = 'edited'; at = Date.now(); cut = false; auto = true;
  $('status').textContent = '';
  render();
  keep($('text').value);
});

$('clearBtn').addEventListener('click', async () => {
  await chrome.storage.session.remove('last');
  show(null);
});

for (const k of ['urlSafe', 'plusSpace', 'wholeUrl', 'htmlAll']) $(k).addEventListener('change', () => saveSettings({ [k]: $(k).checked }));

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
