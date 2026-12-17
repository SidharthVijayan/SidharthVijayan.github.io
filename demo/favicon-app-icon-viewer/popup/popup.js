// Popup: inject lib/core.js + the read-only content/extract.js into the active tab, run FaviconCore.analyze on
// what it found, and show the page checks and every icon with a preview, its real size and any problems.
(() => {
  const Core = self.FaviconCore;
  const $ = id => document.getElementById(id);
  let res = null, show = 'all';

  function setStatus(text, cls) { $('status').textContent = text; $('status').className = cls || 'muted'; }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  function iconCard(r) {
    const card = el('div', 'icon ' + r.status);
    const thumb = el('div', 'thumb' + (r.preview ? '' : ' none'));
    if (r.preview) { const img = el('img'); img.src = r.preview; img.alt = ''; thumb.appendChild(img); }
    else thumb.textContent = '?';
    card.appendChild(thumb);
    const body = el('div', 'body');
    const tags = el('div', 'tags');
    tags.appendChild(el('span', 'src', r.source));
    tags.appendChild(el('span', 'tag ' + r.status, Core.STATUS_LABEL[r.status]));
    body.appendChild(tags);
    body.appendChild(el('div', 'real', r.loaded ? [r.actual, r.size].filter(Boolean).join(' · ') : 'Not loaded'));
    const decl = [r.sizes ? `sizes="${r.sizes}"` : '', r.type ? `type="${r.type}"` : '', r.purpose ? `purpose="${r.purpose}"` : ''].filter(Boolean).join('  ');
    if (decl) body.appendChild(el('div', 'decl', decl));
    if (r.notes.length) {
      const ul = el('ul', 'notes');
      for (const n of r.notes) ul.appendChild(el('li', n.level, n.text));
      body.appendChild(ul);
    }
    const url = el('div', 'url');
    if (/^https?:/i.test(r.url)) {
      const a = el('a', '', r.display);
      a.href = r.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = 'Open this file in a new tab';
      url.appendChild(a);
    } else url.textContent = r.display;
    body.appendChild(url);
    card.appendChild(body);
    return card;
  }

  function render() {
    const f = Core.filter(res, show);
    const checks = $('checks'), groups = $('groups');
    clear(checks); clear(groups);
    for (const c of f.checks) {
      const li = el('li', c.status);
      li.appendChild(el('span', 'tag ' + c.status, Core.STATUS_LABEL[c.status]));
      li.appendChild(document.createTextNode(' ' + c.text));
      checks.appendChild(li);
    }
    for (const g of Object.keys(Core.GROUPS)) {
      const rows = f.rows.filter(r => r.group === g);
      if (show !== 'all' && !rows.length) continue;
      const h = el('h2', '', Core.GROUPS[g]);
      if (g === 'manifest' && res.manifestUrl) h.appendChild(el('small', '', (res.manifestName ? res.manifestName + ' · ' : '') + res.manifestUrl));
      groups.appendChild(h);
      if (!rows.length) groups.appendChild(el('p', 'none-row', 'None found.'));
      for (const r of rows) groups.appendChild(iconCard(r));
    }
    if (show !== 'all' && !f.checks.length && !f.rows.length) groups.appendChild(el('p', 'none-row', 'Nothing in this group.'));
    for (const b of document.querySelectorAll('#filters .chip')) b.setAttribute('aria-pressed', String(b.dataset.show === show));
  }

  function display(r) {
    res = r;
    $('nFix').textContent = String(res.counts.fix);
    $('nCheck').textContent = String(res.counts.check);
    $('copyBtn').disabled = $('csvBtn').disabled = false;
    setStatus(Core.summary(res), res.counts.fix ? 'bad' : res.counts.check ? 'warn' : 'good');
    render();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(Core.report(res));
      setStatus('Copied the report. Paste it anywhere.', 'good');
    } catch (e) {
      setStatus('Copy was blocked by the browser. Try again.', 'warn');
    }
  }

  function download() {
    const name = Core.fileName(res.url);
    const url = URL.createObjectURL(new Blob([Core.toCsv(res)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setStatus('Saved ' + name + ' to your downloads.', 'good');
  }

  async function init() {
    $('copyBtn').addEventListener('click', copy);
    $('csvBtn').addEventListener('click', download);
    for (const b of document.querySelectorAll('#filters .chip')) b.addEventListener('click', () => { show = b.dataset.show; if (res) render(); });
    let page;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const out = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/core.js', 'content/extract.js'] });
      page = out && out[0] && out[0].result;
      if (!page) throw new Error('no result');
    } catch (e) {
      setStatus('Chrome doesn\'t let extensions read this page. Browser pages (chrome://), the Chrome Web Store and the PDF viewer are off-limits.', 'bad');
      return;
    }
    display(Core.analyze(page));
  }
  self.__faviconReady = init();
})();
