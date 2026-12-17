// Multi-Word Highlighter popup. Opening the popup (a click on the toolbar button) grants activeTab; the popup then
// injects lib/core.js and content/highlight.js into that tab, which report whether this tab already has highlights.
// "Highlight" inserts content/highlight.css (the colours) and asks the page script to find and paint every term;
// ‹ / › jump to the previous / next match of one term or of all terms; "Clear" removes every highlight and the CSS.
// The typed list and the two options are kept in the popup's own localStorage on this computer, so they are there
// next time. Nothing is sent anywhere.
'use strict';
(function () {
  const Core = (typeof MwhCore !== 'undefined') ? MwhCore : self.MwhCore;
  const $ = id => document.getElementById(id);
  const KEY = 'mwh.list';
  let tabId = null, st = null, cssIn = false, ready = false, note = '';

  // Runs in the page's isolated world (serialized by chrome.scripting), so it must be self-contained.
  function call(cmd, a, b) { return self.__mwhApi ? self.__mwhApi[cmd](a, b) : null; }

  function setStatus(text, cls) { $('status').textContent = text; $('status').className = cls || 'muted'; }
  const pageError = () => setStatus('The page changed or was reloaded. Close this popup and open it again.', 'warn');
  const opts = () => ({ matchCase: $('matchCase').checked, wholeWord: $('wholeWord').checked });

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(Object.assign({ list: $('terms').value }, opts()))); } catch (e) { /* storage off: just don't remember */ }
  }

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function navBtn(label, aria, fn, disabled) {
    const b = el('button', 'nav', label); b.type = 'button'; b.title = aria; b.setAttribute('aria-label', aria);
    b.disabled = !!disabled; b.addEventListener('click', fn); return b;
  }
  function render() {
    const on = !!(st && st.on);
    const list = $('list');
    while (list.firstChild) list.removeChild(list.firstChild);
    $('allRow').hidden = !on;
    $('copyBtn').disabled = !on;
    $('clearBtn').disabled = !ready;
    $('goBtn').disabled = !ready;
    if (!on) { setStatus(Core.summary(st) + (note ? ' ' + note : ''), 'muted'); return; }
    const cur = st.cur;
    $('allPos').textContent = cur ? `${cur.g}/${st.total}` : '';
    $('allPrev').disabled = $('allNext').disabled = !st.total;
    st.terms.forEach((x, i) => {
      const li = el('li', 'row' + (x.n ? '' : ' none'));
      const sw = el('span', 'sw'); sw.style.background = Core.COLOURS[i].bg; sw.title = Core.COLOURS[i].name;
      const term = el('span', 'term', x.term); term.title = x.term;
      const n = el('span', 'n', x.n.toLocaleString('en-US') + (x.capped ? '+' : ''));
      const pos = el('span', 'pos', cur && cur.t === i ? `${cur.k}/${x.n}` : '');
      li.append(sw, term, n, pos,
        navBtn('‹', `Previous "${x.term}"`, () => go(i, -1), !x.n),
        navBtn('›', `Next "${x.term}"`, () => go(i, 1), !x.n));
      list.appendChild(li);
    });
    setStatus(Core.summary(st) + (note ? ' ' + note : ''), st.total ? 'good' : 'warn');
  }

  async function run(cmd, a, b) {
    const out = await chrome.scripting.executeScript({ target: { tabId }, func: call, args: [cmd, a === undefined ? null : a, b === undefined ? null : b] });
    const r = out && out[0] && out[0].result;
    if (!r) throw new Error('page script gone');
    return r;
  }
  async function highlight() {
    if (!ready) return;
    const p = Core.parseTerms($('terms').value, opts());
    save();
    note = [p.extra ? `Only the first ${Core.MAX_TERMS} terms are used.` : '', p.tooLong ? `Terms over ${Core.MAX_TERM_LEN} characters were skipped.` : ''].filter(Boolean).join(' ');
    if (!p.terms.length) { await clear(true); return; }
    try {
      if (!cssIn) { await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/highlight.css'] }); cssIn = true; }
      st = await run('apply', Object.assign({ terms: p.terms }, opts()));
      render();
    } catch (e) { pageError(); }
  }
  async function go(t, dir) {
    try { st = await run('go', t, dir); render(); } catch (e) { pageError(); }
  }
  async function clear(quiet) {
    if (!ready) return;
    try {
      st = await run('clear');
      if (cssIn) { await chrome.scripting.removeCSS({ target: { tabId }, files: ['content/highlight.css'] }); cssIn = false; }
      render();
      if (quiet !== true) setStatus('Highlights removed. The page is as it was.', 'muted');
    } catch (e) { pageError(); }
  }
  async function copy() {
    if (!st || !st.on) return;
    try { await navigator.clipboard.writeText(Core.report(st)); setStatus('Counts copied to the clipboard.', 'good'); }
    catch (e) { setStatus('Chrome blocked the clipboard. Try again.', 'warn'); }
  }

  async function init() {
    $('goBtn').addEventListener('click', highlight);
    $('clearBtn').addEventListener('click', clear);
    $('copyBtn').addEventListener('click', copy);
    $('allPrev').addEventListener('click', () => go(-1, -1));
    $('allNext').addEventListener('click', () => go(-1, 1));
    $('terms').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); highlight(); } });
    for (const id of ['matchCase', 'wholeWord']) $(id).addEventListener('change', () => { save(); if (st && st.on) highlight(); });
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab.id;
      const out = await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/core.js', 'content/highlight.js'] });
      st = out && out[out.length - 1] && out[out.length - 1].result;
      if (!st) throw new Error('no result');
    } catch (e) {
      setStatus('Chrome doesn\'t let extensions onto this page (chrome:// pages, the Chrome Web Store, the PDF viewer). Open a normal web page and try again.', 'bad');
      $('terms').disabled = $('matchCase').disabled = $('wholeWord').disabled = true;
      return;
    }
    ready = true;
    if (st.on) {
      cssIn = true;
      $('terms').value = st.terms.map(x => /[,;]/.test(x.term) ? `"${x.term}"` : x.term).join('\n');
      $('matchCase').checked = !!st.opts.matchCase; $('wholeWord').checked = !!st.opts.wholeWord;
    } else {
      const saved = load();
      if (saved) { $('terms').value = String(saved.list || ''); $('matchCase').checked = !!saved.matchCase; $('wholeWord').checked = !!saved.wholeWord; }
    }
    render();
    $('terms').focus();
  }
  self.__mwhReady = init();
})();
