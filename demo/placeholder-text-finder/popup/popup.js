// Popup: inject the read-only extractor into the active tab, run PlaceholderCore on the result, show it.
(() => {
  const Core = self.PlaceholderCore;
  const $ = id => document.getElementById(id);
  let res = null, group = 'all', tabId = null;

  function setStatus(text, cls) { $('status').textContent = text; $('status').className = cls || 'muted'; }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  // Runs in the page when "Show" is pressed: scrolls the element into view and draws an outline box for 2.5 s
  // in a separate element that is then removed. The page's own elements are not changed.
  function showOnPage(path) {
    const target = document.querySelector(path);
    if (!target) return false;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = target.getBoundingClientRect();
    const box = document.createElement('div');
    box.setAttribute('data-placeholder-finder', '');
    box.style.cssText = `position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;` +
      'box-sizing:border-box;border:3px solid #f59e0b;border-radius:6px;box-shadow:0 0 0 9999px rgba(15,23,42,.18);pointer-events:none;z-index:2147483647;';
    document.documentElement.appendChild(box);
    setTimeout(() => box.remove(), 2500);
    return true;
  }

  async function show(it) {
    try {
      const out = await chrome.scripting.executeScript({ target: { tabId }, func: showOnPage, args: [it.path] });
      if (out && out[0] && out[0].result) setStatus('Showing it on the page.', 'good');
      else setStatus('That element is no longer on the page. Click the toolbar button again to re-check.', 'warn');
    } catch (e) {
      setStatus('Could not show it on the page.', 'warn');
    }
  }

  function render() {
    const list = $('list');
    while (list.firstChild) list.removeChild(list.firstChild);
    const items = Core.filter(res, group);
    $('groupNote').textContent = group === 'all' ? '' : Core.GROUPS[group].note;
    for (const it of items) {
      const li = el('li', it.group);
      const head = el('div', 'tags');
      head.appendChild(el('span', 'tag ' + it.group, it.label));
      head.appendChild(el('span', 'where', it.where));
      if (it.hidden) head.appendChild(el('span', 'tag hid', 'hidden'));
      if (it.path && !it.hidden) {
        const b = el('button', 'show', 'Show');
        b.type = 'button';
        b.title = 'Scroll to it and outline it for a moment';
        b.addEventListener('click', () => show(it));
        head.appendChild(b);
      }
      li.appendChild(head);
      const text = el('div', 'text');
      if (it.before) text.appendChild(document.createTextNode(it.before));
      text.appendChild(el('mark', '', it.match));
      if (it.after) text.appendChild(document.createTextNode(it.after));
      li.appendChild(text);
      if (it.path) li.appendChild(el('div', 'meta', it.path));
      list.appendChild(li);
    }
    for (const b of document.querySelectorAll('#filters .chip')) b.setAttribute('aria-pressed', String(b.dataset.group === group));
  }

  function display(r) {
    res = r;
    $('nAll').textContent = String(res.items.length);
    $('nFix').textContent = String(res.byGroup.fix);
    $('nCheck').textContent = String(res.byGroup.check);
    $('copyBtn').disabled = $('csvBtn').disabled = !res.items.length;
    setStatus(Core.summary(res), res.byGroup.fix ? 'bad' : res.byGroup.check ? 'warn' : 'good');
    render();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(Core.report(res));
      setStatus('Copied the report (' + res.items.length + ' found). Paste it anywhere.', 'good');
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
    for (const b of document.querySelectorAll('#filters .chip')) b.addEventListener('click', () => { group = b.dataset.group; if (res) render(); });
    let page;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab.id;
      const out = await chrome.scripting.executeScript({ target: { tabId }, files: ['content/extract.js'] });
      page = out && out[0] && out[0].result;
      if (!page) throw new Error('no result');
    } catch (e) {
      setStatus('Chrome doesn\'t let extensions read this page. Browser pages (chrome://), the Chrome Web Store and the PDF viewer are off-limits.', 'bad');
      return;
    }
    display(Core.analyze(page));
  }
  self.__placeholderReady = init();
})();
