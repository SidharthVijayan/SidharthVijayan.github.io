// Text Case Converter popup. Opening the popup (a click on the toolbar button, or its keyboard shortcut) grants
// activeTab; the popup then injects lib/core.js and content/page.js into that tab once, which return the selected
// text in the focused text box / text area / rich-text editor (or the whole field if nothing in it is selected), or
// text selected elsewhere on the page. A case button (or the U, L, T, S, C keys) changes the field in place through
// self.__tccApi.apply(); for text that isn't editable, and for text typed in "Convert other text", the result is
// shown here to copy. Undo puts the original back. Nothing is saved and nothing is sent anywhere.
'use strict';
(function () {
  const Core = (typeof CaseCore !== 'undefined') ? CaseCore : self.CaseCore;
  const $ = id => document.getElementById(id);
  const BTN = { upper: 'upperBtn', lower: 'lowerBtn', title: 'titleBtn', sentence: 'sentenceBtn', capitalize: 'capitalizeBtn' };
  let tabId = null, page = null, target = 'none', text = '', result = '', mode = null, canUndo = false;

  // These run in the page's isolated world (serialized by chrome.scripting), so they must be self-contained.
  function apiApply(m, o) { return self.__tccApi ? self.__tccApi.apply(m, o) : { ok: false, why: 'gone' }; }
  function apiUndo() { return self.__tccApi ? self.__tccApi.undo() : { ok: false, why: 'gone' }; }
  const run = async (func, args) => { const out = await chrome.scripting.executeScript({ target: { tabId }, func, args: args || [] }); return out && out[0] && out[0].result; };

  const setStatus = (t, cls) => { $('status').textContent = t; $('status').className = cls || 'muted'; };
  const opts = () => ({ keepCaps: $('keepCaps').checked });
  const live = () => target === 'field' || target === 'editor';
  const where = () => {
    if (!page) return '';
    const what = page.fieldType === 'editor' ? 'editor' : page.fieldType;
    return `the ${what}${page.label ? ' “' + page.label + '”' : ''}`;
  };

  function show() {
    for (const [m, id] of Object.entries(BTN)) { $(id).disabled = !text; $(id).className = m === mode ? 'on' : ''; }
    $('before').hidden = !text;
    $('beforeText').textContent = Core.preview(text, 240);
    $('after').hidden = !mode;
    $('afterText').textContent = mode ? Core.preview(result, 240) : '';
    $('copyBtn').disabled = !text;
    $('copyBtn').textContent = mode ? 'Copy result' : 'Copy text';
    $('undoBtn').hidden = !canUndo;
  }
  function sourceLine() {
    const n = Core.plural(text.length, 'character');
    if (target === 'field' || target === 'editor') return page.whole ? `Nothing was selected, so the whole of ${where()} will change (${n}).` : `Your selection in ${where()} (${n}). It changes in place.`;
    if (target === 'readonly') return `Your selection in ${where()}, which is read-only (${n}). Copy the result instead.`;
    if (target === 'selection') return `Text selected on the page (${n}). It isn't in a text box, so copy the result and paste it where you need it.`;
    if (target === 'typed') return `The text typed below (${n}).`;
    return '';
  }

  async function choose(m) {
    if (!text || !Core.MODE[m]) return;
    mode = m;
    const name = Core.MODE[m].name;
    if (live()) {
      let r;
      try { r = await run(apiApply, [m, opts()]); } catch (e) { r = null; }
      if (!r || !r.ok) {
        show();
        return setStatus(r && r.why === 'changed' ? 'The text on the page changed since the popup opened. Close the popup, select the text again and reopen it.' : 'The text box is gone (the page changed). Select the text again and reopen the popup.', 'warn');
      }
      result = r.text; canUndo = result !== text;
      show();
      return setStatus(result === text ? `Already in ${name}; nothing changed.` : `Changed to ${name} in ${where()} (${Core.plural(Core.changedCount(text, result), 'character')} changed). Undo puts it back.`, 'good');
    }
    result = Core.convert(text, m, opts());
    show();
    setStatus(result === text ? `Already in ${name}.` : `Converted to ${name}. Press Copy result to copy it.`, 'good');
  }

  async function onUndo() {
    let r;
    try { r = await run(apiUndo); } catch (e) { r = null; }
    if (!r || !r.ok) return setStatus('The text box is gone or changed, so it can\'t be put back. Ctrl+Z on the page may still work.', 'warn');
    canUndo = false; mode = null; result = '';
    show();
    setStatus(`Put ${where()} back as it was.`, 'good');
  }

  async function copyText(s) {
    try { await navigator.clipboard.writeText(s); return true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = s; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (er) { ok = false; }
      document.body.removeChild(ta); return ok;
    }
  }
  async function onCopy() {
    const s = mode ? result : text;
    if (!(await copyText(s))) return setStatus('Couldn\'t reach the clipboard. Try again.', 'warn');
    setStatus(mode ? `Copied the ${Core.MODE[mode].name} text.` : 'Copied the text.', 'good');
  }

  function onOwn() {
    const v = $('own').value;
    if (v) {
      if (v.length > Core.MAX) return setStatus(`That text is too long (over ${Core.plural(Core.MAX, 'character')}).`, 'warn');
      target = 'typed'; text = v;
      $('source').textContent = sourceLine();
      if (mode) result = Core.convert(text, mode, opts()); else setStatus('Choose a case for the text you typed.', 'muted');
      return show();
    }
    if (target === 'typed') { target = page && page.text ? page.source : 'none'; text = page && page.text ? page.text : ''; mode = null; result = ''; $('source').textContent = sourceLine(); show(); }
  }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' && e.target.type !== 'checkbox') return;
    const m = Core.MODES.find(x => x.keyHint === String(e.key || '').toUpperCase());
    if (m && text) { if (e.preventDefault) e.preventDefault(); choose(m.key); }
  }

  async function init() {
    for (const [m, id] of Object.entries(BTN)) $(id).addEventListener('click', () => choose(m));
    $('copyBtn').addEventListener('click', onCopy);
    $('undoBtn').addEventListener('click', onUndo);
    $('own').addEventListener('input', onOwn);
    $('keepCaps').addEventListener('change', () => { if (mode) choose(mode); });
    document.addEventListener('keydown', onKey);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab.id;
      const out = await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/core.js', 'content/page.js'] });
      page = out && out[0] && out[0].result;
      if (!page) throw new Error('no result');
    } catch (e) {
      page = null;
      setStatus('Chrome doesn\'t let extensions change this page (chrome:// pages, the Chrome Web Store, the PDF viewer). Type or paste text below to convert it.', 'bad');
      $('typeBox').open = true; show(); return;
    }
    const msg = {
      password: ['That\'s a password field, which is never read or changed.', 'warn'],
      empty: [`${where().replace(/^the/, 'The')} is empty. Type something first, or select text elsewhere.`, 'muted'],
      toolong: [`That is too much text at once (${Core.plural(page.length || 0, 'character')}; the limit is ${Core.plural(Core.MAX, 'character')}). Select a smaller part.`, 'warn'],
      none: ['Select some text in a text box or on the page, then click the button again. Or type below.', 'muted'],
    }[page.source];
    if (msg) { setStatus(msg[0], msg[1]); $('typeBox').open = true; show(); return; }
    target = page.source; text = page.text;
    $('source').textContent = sourceLine();
    setStatus(live() ? 'Choose a case. The text changes on the page as you click.' : 'Choose a case to convert the text.', 'muted');
    show();
  }
  self.__tccReady = init();
})();
