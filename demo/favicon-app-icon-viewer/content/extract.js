// Injected on click, right after lib/core.js, via chrome.scripting.executeScript({ files: [...] }).
// READ-ONLY. It lists the page's icon tags (<link rel="icon">, apple-touch-icon, mask-icon) and its web app
// manifest, then loads each icon file the way the browser does, from the address the page gives, to learn its
// real format and size: fetch() reads the file's first bytes where the site allows it (same site, or a server that
// allows it), and an Image() gives the size otherwise. It reads the manifest JSON for its icon list. When the page
// has no icon tag it also tries /favicon.ico (and /apple-touch-icon.png), which browsers fall back to.
// It never changes the page and sends nothing anywhere else. The last expression's value (a promise) goes to the popup.
(async () => {
  const Core = self.FaviconCore;
  const MAX_FILES = 40, TIMEOUT = 8000, PREVIEW_MAX = 200 * 1024, MAX_ICONS_IN_MANIFEST = 60;
  const base = String(document.baseURI || location.href);
  const abs = (h, b) => { try { return new URL(h, b || base).href; } catch (e) { return ''; } };
  const attr = (el, k) => String(el.getAttribute(k) || '').trim();
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);

  const links = [];
  for (const el of document.querySelectorAll('link[rel][href]')) {
    const kind = Core.relKind(el.getAttribute('rel'));
    if (!kind) continue;
    const raw = attr(el, 'href');
    const href = abs(raw);
    if (!raw || !href) continue;
    links.push({
      kind, rel: attr(el, 'rel').slice(0, 100), raw: raw.slice(0, 2000), href, sizes: attr(el, 'sizes').slice(0, 200),
      type: attr(el, 'type').toLowerCase().slice(0, 100), media: attr(el, 'media').slice(0, 200), color: attr(el, 'color').slice(0, 50),
      credentials: String(el.getAttribute('crossorigin') || '').toLowerCase() === 'use-credentials',
    });
  }

  const web = /^https?:$/.test(location.protocol);
  const defaults = {
    favicon: web && !links.some(l => l.kind === 'icon') ? location.origin + '/favicon.ico' : null,
    apple: web && !links.some(l => l.kind === 'apple') ? location.origin + '/apple-touch-icon.png' : null,
  };

  let manifest = null;
  const ml = links.find(l => l.kind === 'manifest');
  if (ml) {
    manifest = { href: ml.href, ok: false, status: 0, error: '', invalid: false, name: '', icons: [] };
    try {
      const r = await timeout(fetch(ml.href, { credentials: ml.credentials ? 'include' : 'same-origin' }), TIMEOUT);
      manifest.status = r.status;
      if (!r.ok) manifest.error = 'the server answered ' + r.status;
      else {
        manifest.ok = true;
        let j = null;
        try { j = JSON.parse((await r.text()).replace(/^\uFEFF/, '')); } catch (e) { j = null; }
        if (!j || typeof j !== 'object' || Array.isArray(j)) manifest.invalid = true;
        else {
          manifest.name = String(j.name || j.short_name || '').slice(0, 200);
          const from = r.url || ml.href;
          manifest.icons = (Array.isArray(j.icons) ? j.icons : []).filter(i => i && typeof i.src === 'string' && i.src.trim())
            .slice(0, MAX_ICONS_IN_MANIFEST)
            .map(i => ({ raw: i.src.slice(0, 2000), src: abs(i.src.trim(), from), sizes: String(i.sizes || '').slice(0, 200), type: String(i.type || '').toLowerCase().slice(0, 100), purpose: String(i.purpose || '').slice(0, 100) }))
            .filter(i => i.src);
        }
      }
    } catch (e) {
      manifest.error = /timed out/.test(e && e.message) ? 'timed out' : 'blocked or unreachable';
    }
  }

  const urls = [];
  const want = u => { if (u && !urls.includes(u)) urls.push(u); };
  for (const l of links) if (l.kind !== 'manifest') want(l.href);
  if (manifest) for (const i of manifest.icons) want(i.src);
  want(defaults.favicon); want(defaults.apple);
  const truncated = urls.length > MAX_FILES;

  const toBase64 = bytes => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const getBytes = async url => {
    try {
      const r = await timeout(fetch(url, { credentials: 'same-origin' }), TIMEOUT);
      if (!r.ok) return { status: r.status };
      return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()), contentType: String(r.headers.get('content-type') || '') };
    } catch (e) {
      return { error: /timed out/.test(e && e.message) ? 'timed out' : 'blocked' };
    }
  };
  const loadImage = url => new Promise(resolve => {
    const img = new Image();
    const t = setTimeout(() => { img.onload = img.onerror = null; resolve(null); }, TIMEOUT);
    img.onload = () => { clearTimeout(t); resolve({ w: img.naturalWidth, h: img.naturalHeight }); };
    img.onerror = () => { clearTimeout(t); resolve(null); };
    img.src = url;
  });

  async function probe(url) {
    const out = { ok: false, status: 0, error: '', format: null, w: 0, h: 0, sizes: [], bytes: 0, contentType: '', preview: '' };
    const [f, img] = await Promise.all([getBytes(url), loadImage(url)]);
    out.status = f.status || 0;
    if (f.bytes) {
      const s = Core.sniff(f.bytes);
      Object.assign(out, { format: s.format, w: s.w, h: s.h, sizes: s.sizes, bytes: f.bytes.length, contentType: f.contentType.slice(0, 100) });
      if (s.format && (s.format === 'svg' || s.w || img)) out.ok = true;
      if (s.format && !s.w && img && s.format !== 'svg') { out.w = img.w; out.h = img.h; out.sizes = [[img.w, img.h]]; }
      if (!s.format && img) { out.ok = true; out.w = img.w; out.h = img.h; out.sizes = [[img.w, img.h]]; }
      if (!out.ok) out.error = 'not an image file';
      if (out.ok && out.format && f.bytes.length <= PREVIEW_MAX) out.preview = 'data:' + Core.MIME[out.format] + ';base64,' + toBase64(f.bytes);
    } else if (f.status) {
      out.error = 'the server answered ' + f.status;
    } else if (img) {
      out.ok = true; out.w = img.w; out.h = img.h; out.sizes = [[img.w, img.h]];
      out.preview = url;
    } else out.error = f.error === 'timed out' ? 'timed out' : 'blocked or not found';
    if (out.ok) out.status = 0;
    return out;
  }

  const probes = {};
  const list = urls.slice(0, MAX_FILES);
  const results = await Promise.all(list.map(probe));
  list.forEach((u, i) => { probes[u] = results[i]; });

  return { url: String(location.href), title: String(document.title || '').slice(0, 300), links, defaults, manifest, probes, truncated };
})();
