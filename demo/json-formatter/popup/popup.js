// Popup (also used as a small window when Chrome can't open the popup): checks the JSON handed over by
// the right-click menu (or typed/pasted in the box), shows it formatted or minified with colours, or shows
// the first syntax error with its line, column and a hint; Copy puts the shown result on the clipboard.
// Settings: indent (2 spaces, 4 spaces, tabs) and sort keys, saved locally. Uses textContent only.
'use strict';
const C = self.JsonCore;
const $ = id => document.getElementById(id);
let settings = C.sanitize(undefined);
let mode = 'pretty'; // 'pretty' | 'minify' (not saved)
let source = null;   // 'selection' | 'edited' | null
let at = null;
let cut = false;
let current = null;  // last successful result
let shownText = '';  // exactly what the output box shows

if (typeof location !== 'undefined' && /[?&]window=1/.test(location.search || '')) document.body.className = 'window';

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function hhmm(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const kb = n => n < 1024 ? `${n} characters` : `${(n / 1024).toFixed(1)} KB`;

function render() {
  const text = $('text').value;
  const r = C.run(text);
  current = r.ok ? r : null;
  shownText = '';
  const notes = [];
  if (cut && source === 'selection') notes.push(`Only the first ${C.MAX_CHARS.toLocaleString('en-US')} characters of your selection were kept.`);
  $('errorBox').hidden = true;
  $('result').className = '';
  if (r.ok) {
    const toks = C.tokens(r.node, settings, mode);
    shownText = C.text(toks);
    $('summary').className = 'readas ok';
    $('summary').textContent = r.summary;
    if (shownText.length > C.COLOUR_LIMIT) {
      $('output').replaceChildren(el('span', 'p', shownText));
      notes.push('Colours are off for very long JSON.');
    } else {
      $('output').replaceChildren(...toks.map(([cls, t]) => el('span', cls, t)));
    }
    notes.unshift(...r.notes);
    notes.push(`${mode === 'minify' ? 'Minified' : 'Formatted'}: ${kb(shownText.length)}.`);
  } else {
    $('output').replaceChildren();
    if (r.reason === 'error') {
      const e = r.error;
      $('result').className = 'bad';
      $('summary').className = 'readas bad';
      $('summary').textContent = `Not valid JSON: line ${e.line}, column ${e.col}`;
      $('errorMsg').textContent = e.message;
      $('snippet').textContent = e.snippet + '\n' + e.caret;
      $('errorBox').hidden = false;
      if (source === 'selection' && !text.includes('\n')) notes.push('Chrome passes right-clicked text as one line, so the line number is always 1. Paste the JSON into the box to see its real line numbers.');
    } else {
      $('summary').className = 'readas none';
      $('summary').textContent = 'Select JSON on a page and right-click it, or paste it in the box above.';
    }
  }
  $('note').textContent = notes.join(' ');
  if (source === 'selection') $('source').textContent = `Checking the text you selected${at ? ' at ' + hhmm(at) : ''}.`;
  else if (source === 'edited' && text) $('source').textContent = 'Checking the text in the box.';
  else $('source').textContent = 'Select JSON on a page, right-click it and choose "Format as JSON". Or paste it below.';
  $('formatBtn').setAttribute('aria-pressed', String(mode === 'pretty'));
  $('minifyBtn').setAttribute('aria-pressed', String(mode === 'minify'));
  $('copyBtn').disabled = !current;
  $('clearBtn').disabled = !text;
}

function renderSettings() {
  $('ind2').checked = settings.indent === '2';
  $('ind4').checked = settings.indent === '4';
  $('indTab').checked = settings.indent === 'tab';
  $('sortKeys').checked = settings.sortKeys;
}

async function saveSettings(patch) {
  settings = C.sanitize(Object.assign({}, settings, patch));
  await chrome.storage.local.set({ settings });
  renderSettings(); render();
}

function show(last) {
  if (last && typeof last.text === 'string') { $('text').value = last.text; source = last.source || 'selection'; at = last.at || null; cut = !!last.cut; }
  else { $('text').value = ''; source = null; at = null; cut = false; }
  $('status').textContent = '';
  render();
}

$('text').addEventListener('input', () => {
  source = 'edited'; at = Date.now(); cut = false;
  render();
  const text = $('text').value;
  if (text) chrome.storage.session.set({ last: { text, at, source } });
  else chrome.storage.session.remove('last');
});

$('formatBtn').addEventListener('click', () => { mode = 'pretty'; $('status').textContent = ''; render(); });
$('minifyBtn').addEventListener('click', () => { mode = 'minify'; $('status').textContent = ''; render(); });

$('gotoBtn').addEventListener('click', () => {
  const r = C.run($('text').value);
  if (r.ok || r.reason !== 'error') return;
  const t = $('text');
  t.focus();
  t.setSelectionRange(r.error.pos, Math.min(r.error.pos + 1, t.value.length));
  // Scroll the box so the selected spot is in view (about one line per 17px).
  t.scrollTop = Math.max(0, (r.error.line - 2) * 17);
});

$('copyBtn').addEventListener('click', async () => {
  if (!current) return;
  try { await navigator.clipboard.writeText(shownText); $('status').textContent = `${mode === 'minify' ? 'Minified' : 'Formatted'} JSON copied to the clipboard.`; }
  catch (e) { $('status').textContent = 'Could not copy. Select the result and copy it by hand.'; }
});

$('clearBtn').addEventListener('click', async () => {
  await chrome.storage.session.remove('last');
  show(null);
});

for (const [id, v] of [['ind2', '2'], ['ind4', '4'], ['indTab', 'tab']]) $(id).addEventListener('change', () => { if ($(id).checked) saveSettings({ indent: v }); });
$('sortKeys').addEventListener('change', () => saveSettings({ sortKeys: $('sortKeys').checked }));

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
