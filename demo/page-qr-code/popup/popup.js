// Page QR Code popup. Opening the popup (a click on the toolbar button) grants activeTab, which lets
// the popup see the address and title of the tab you are on (tab.url, tab.title) without the "tabs"
// permission or any host access. Nothing is injected into the page and nothing is stored.
// QrCore (lib/core.js) makes the QR code locally; the popup draws it on a canvas, and the download and
// copy buttons work from the click on the button (no downloads or clipboardWrite permission).
'use strict';
(function () {
  const Core = (typeof QrCore !== 'undefined') ? QrCore : self.QrCore;
  const $ = id => document.getElementById(id);
  let pageUrl = '', current = null;

  function setStatus(text, cls) { $('status').textContent = text; $('status').className = cls || 'muted'; }
  function setButtons(on) { for (const id of ['pngBtn', 'svgBtn', 'copyImgBtn']) $(id).disabled = !on; }

  function canvasFor(qr, scale) {
    const c = document.createElement('canvas'), n = qr.size + 8;
    c.width = c.height = n * scale;
    Core.drawTo(c.getContext('2d'), qr, scale, 4);
    return c;
  }

  function render() {
    const text = $('text').value;
    $('copyBtn').disabled = !text.length;
    $('resetBtn').disabled = !pageUrl || text === pageUrl;
    const list = $('notes');
    list.textContent = '';
    const r = text.length > Core.MAX_INPUT ? { ok: false, reason: 'too-many-chars' } : Core.encode(text, { level: $('level').value });
    current = r.ok ? r : null;
    setButtons(!!current);
    const canvas = $('qr');
    if (!r.ok) {
      canvas.className = 'hidden'; canvas.width = canvas.height = 0;
      $('empty').textContent = Core.failMessage(r);
      $('info').textContent = '';
      return;
    }
    $('empty').textContent = '';
    canvas.className = '';
    const n = r.size + 8, css = Math.max(1, Math.floor(240 / n));
    canvas.width = canvas.height = n * css * 2; // drawn at twice the shown size, so it stays sharp
    canvas.style.width = canvas.style.height = (n * css) + 'px';
    Core.drawTo(canvas.getContext('2d'), r, css * 2, 4);
    canvas.setAttribute('aria-label', 'QR code for: ' + text.slice(0, 200));
    $('info').textContent = Core.info(r);
    for (const note of Core.notes(text)) {
      const li = document.createElement('li');
      li.textContent = note.text;
      list.appendChild(li);
    }
  }

  function download(href, name) {
    const a = document.createElement('a');
    a.href = href; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function downloadPng() {
    if (!current) return;
    const s = Core.pngSize(current, Number($('pngSize').value), 4);
    const name = Core.fileName($('text').value, 'png');
    download(canvasFor(current, s.scale).toDataURL('image/png'), name);
    setStatus('Saved ' + name + ' (' + s.px + '×' + s.px + ' px) to your downloads.', 'good');
  }
  function downloadSvg() {
    if (!current) return;
    const name = Core.fileName($('text').value, 'svg');
    download('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(Core.toSvg(current, 4)), name);
    setStatus('Saved ' + name + ' (sharp at any size, good for print) to your downloads.', 'good');
  }
  async function copyImage() {
    if (!current) return;
    const s = Core.pngSize(current, Number($('pngSize').value), 4);
    const c = canvasFor(current, s.scale);
    const blob = new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(new Error('no image')), 'image/png'));
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setStatus('Copied the QR code image (' + s.px + '×' + s.px + ' px). Paste it into a slide, document or chat.', 'good');
    } catch (e) {
      setStatus('Copy was blocked by the browser. Try again, or use Save PNG.', 'warn');
    }
  }
  async function copyText() {
    const text = $('text').value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied the text in the QR code (' + text.length + ' characters).', 'good');
    } catch (e) {
      setStatus('Copy was blocked by the browser. Try again.', 'warn');
    }
  }

  async function init() {
    $('text').addEventListener('input', () => { setStatus(''); render(); });
    $('level').addEventListener('change', () => { setStatus(''); render(); });
    $('resetBtn').addEventListener('click', () => { $('text').value = pageUrl; setStatus(''); render(); });
    $('pngBtn').addEventListener('click', downloadPng);
    $('svgBtn').addEventListener('click', downloadSvg);
    $('copyImgBtn').addEventListener('click', copyImage);
    $('copyBtn').addEventListener('click', copyText);
    let tab = null;
    try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch (e) { tab = null; }
    const url = tab && tab.url;
    if (!url) {
      $('page').textContent = 'No address available for this tab.';
      setStatus('This tab\'s address can\'t be read. Chrome keeps its own pages (chrome://, the Web Store) and blank tabs off-limits to extensions. You can still type or paste any link or text above.', 'bad');
      render();
      return;
    }
    pageUrl = url;
    $('page').textContent = (tab.title ? tab.title + ' — ' : '') + url;
    $('page').title = url;
    $('text').value = url;
    render();
    setStatus('Point your phone\'s camera at the code to open this page.', 'muted');
  }
  self.__qrReady = init();
})();
