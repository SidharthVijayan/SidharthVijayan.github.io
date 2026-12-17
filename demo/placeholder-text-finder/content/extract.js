// Injected on click via chrome.scripting.executeScript({ files: ['content/extract.js'] }).
// READ-ONLY: walks the page once in document order and returns
//   - every piece of text on the page (text nodes, grouped per parent element) with the element's CSS path and
//     whether it is shown, skipping scripts, styles, <template>, <noscript>, form fields and code samples
//     (<code>, <pre>, <kbd>, <samp>), so documentation examples are not flagged;
//   - image alt text, title tooltips and aria-labels;
//   - every link (<a href>, <area href>) with its address as written and as resolved, its text, and whether it is a
//     script-driven control (role="button", aria-expanded/-controls/-haspopup, data-toggle);
//   - every image address (<img src>, <source srcset> first URL);
//   - the page title, meta description and social (og:) title/description.
// It never changes the page and sends nothing. The last expression's value goes back to the popup.
(() => {
  const MAX_ELEMENTS = 60000, MAX_CHARS = 400000, MAX_LINKS = 10000, MAX_IMAGES = 5000, MAX_TEXT = 2000;
  const SKIP = new Set(['script', 'style', 'template', 'noscript', 'textarea', 'select', 'option', 'code', 'pre', 'kbd', 'samp', 'iframe', 'object']);
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const tagOf = e => String(e.tagName || '').toLowerCase();
  const pathOf = el => {
    const parts = [];
    for (let e = el; e && e.parentElement; e = e.parentElement) {
      const tag = tagOf(e);
      const same = [...e.parentElement.children].filter(x => tagOf(x) === tag);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag);
    }
    return parts.join(' > ');
  };
  const shownCache = new Map();
  const shown = el => {
    if (shownCache.has(el)) return shownCache.get(el);
    let v = true;
    try {
      if (!el.getClientRects().length) v = false;
      else { const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.visibility === 'collapse') v = false; }
    } catch (e) { v = true; }
    shownCache.set(el, v);
    return v;
  };
  const base = String(document.baseURI || location.href);
  const resolve = raw => { try { return String(new URL(raw, base)); } catch (e) { return ''; } };
  const texts = [], attrs = [], links = [], images = [];
  const meta = { description: '', ogTitle: '', ogDescription: '' };
  let count = 0, chars = 0, truncated = false;

  const linkText = el => {
    let t = tagOf(el) === 'area' ? clean(el.getAttribute('alt')) : clean(el.textContent);
    if (!t && el.querySelector) { const img = el.querySelector('img[alt]'); if (img) t = clean(img.getAttribute('alt')); }
    if (!t) t = clean(el.getAttribute('aria-label')) || clean(el.getAttribute('title'));
    return cut(t, 160);
  };
  const isControl = el => (String(el.getAttribute('role') || '').toLowerCase() === 'button') ||
    ['aria-expanded', 'aria-controls', 'aria-haspopup', 'data-toggle', 'data-bs-toggle'].some(a => el.hasAttribute(a));

  const root = document.documentElement;
  const stack = root ? [root] : [];
  while (stack.length) {
    const el = stack.pop();
    if (++count > MAX_ELEMENTS || chars > MAX_CHARS) { truncated = true; break; }
    const tag = tagOf(el);
    if (tag === 'meta') {
      const key = String(el.getAttribute('name') || el.getAttribute('property') || '').toLowerCase();
      const c = cut(clean(el.getAttribute('content')), MAX_TEXT);
      if (key === 'description' && !meta.description) meta.description = c;
      if (key === 'og:title' && !meta.ogTitle) meta.ogTitle = c;
      if (key === 'og:description' && !meta.ogDescription) meta.ogDescription = c;
      continue;
    }
    if (tag === 'head') { // only <meta> matters in <head>; the <title> comes from document.title
      for (const k of el.children) if (tagOf(k) === 'meta') stack.push(k);
      continue;
    }
    if (SKIP.has(tag)) continue;
    const path = pathOf(el);
    // Direct text of this element (adjacent text nodes joined).
    let own = '';
    for (const n of el.childNodes) if (n.nodeType === 3) own += n.nodeValue + ' ';
    own = clean(own);
    if (own) { const t = cut(own, MAX_TEXT); chars += t.length; texts.push({ text: t, tag, path, hidden: !shown(el) }); }
    for (const a of ['alt', 'title', 'aria-label']) {
      if (!el.hasAttribute(a)) continue;
      const v = cut(clean(el.getAttribute(a)), MAX_TEXT);
      if (v) { chars += v.length; attrs.push({ attr: a, text: v, tag, path, hidden: !shown(el) }); }
    }
    if ((tag === 'a' || tag === 'area') && el.hasAttribute('href') && links.length < MAX_LINKS) {
      const raw = String(el.getAttribute('href')).trim().slice(0, 2000);
      links.push({ raw, href: resolve(raw).slice(0, 2000), text: linkText(el), control: isControl(el), tag, path, hidden: !shown(el) });
    }
    if ((tag === 'img' || tag === 'source') && images.length < MAX_IMAGES) {
      let raw = String(el.getAttribute('src') || '').trim();
      if (!raw && el.hasAttribute('srcset')) raw = String(el.getAttribute('srcset')).trim().split(/\s+/)[0] || '';
      if (raw && !/^data:/i.test(raw)) images.push({ raw: raw.slice(0, 2000), src: resolve(raw).slice(0, 2000), tag, path, hidden: tag === 'source' ? false : !shown(el) });
    }
    const kids = el.children;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }

  return {
    url: String(location.href), title: cut(clean(document.title || ''), MAX_TEXT), meta,
    texts, attrs, links, images, truncated, elements: Math.min(count, MAX_ELEMENTS),
  };
})();
