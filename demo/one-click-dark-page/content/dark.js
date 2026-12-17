// One-Click Dark Page: injected into the clicked tab (after lib/core.js) only when the page is turned dark.
// The dark look itself is one stylesheet that background.js adds with chrome.scripting.insertCSS. This script only
// tells that stylesheet which elements need special care, by putting a data-ocdp marker on them:
//   "photo" on elements that show a photo as their CSS background (banners, hero images), so they are turned back
//           to their normal colours like <img> and <video> are;
//   "icon"  on small images (up to 40×40 px) and SVG images, so dark icons and logos stay visible on the dark page.
// It reads only element sizes, image addresses and computed background styles, never page text. New elements and
// images that finish loading later are checked too. "Turn back" (or a reload) removes every marker and listener.
'use strict';
(function () {
  const Core = self.DarkPageCore;
  if (self.__ocdpApi) return self.__ocdpApi.state();
  const ATTR = Core.ATTR;
  const MEDIA_SEL = Core.MEDIA.join(',');
  const MAX_SCAN = 30000;
  const marked = new Map(); // element -> marker we set (we never touch markers we didn't set)
  const doc = document;

  const cs = (el, prop) => { try { return getComputedStyle(el)[prop] || ''; } catch (e) { return ''; } };
  const canvas = Core.canvasColor(cs(doc.documentElement, 'backgroundColor'), doc.body ? cs(doc.body, 'backgroundColor') : '');

  function check(el) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return;
    const tag = el.tagName.toLowerCase();
    const isRoot = el === doc.documentElement || el === doc.body;
    const r = el.getBoundingClientRect();
    const parent = el.parentElement;
    let insideMedia = false;
    if (parent) {
      const anc = parent.closest(`${MEDIA_SEL},[${ATTR}="photo"]`);
      insideMedia = !!anc && (anc.getAttribute(ATTR) !== 'icon');
    }
    const want = Core.classify({
      tag, w: r.width, h: r.height, root: isRoot, insideMedia, viewportH: window.innerHeight,
      src: tag === 'img' ? (el.currentSrc || el.getAttribute('src') || '') : '',
      bg: tag === 'img' || Core.MEDIA.includes(tag) ? '' : cs(el, 'backgroundImage'),
    });
    const had = marked.get(el);
    if (want) {
      if (had !== want) { el.setAttribute(ATTR, want); marked.set(el, want); }
    } else if (had) { el.removeAttribute(ATTR); marked.delete(el); }
  }
  function scan(rootEl) {
    if (!rootEl || rootEl.nodeType !== 1) return;
    check(rootEl);
    const all = rootEl.querySelectorAll('*');
    for (let i = 0; i < all.length && i < MAX_SCAN; i++) check(all[i]);
  }

  // Later changes: added elements, class/style/src changes, images that finish loading (their size is known then).
  let pending = new Set(), timer = null;
  function queue(el) {
    if (!el || el.nodeType !== 1) return;
    pending.add(el);
    if (!timer) timer = setTimeout(flush, 120);
  }
  function flush() {
    timer = null;
    const list = [...pending]; pending = new Set();
    for (const el of list) scan(el);
  }
  const mo = new MutationObserver(records => {
    for (const rec of records) {
      if (rec.type === 'childList') rec.addedNodes.forEach(queue);
      else queue(rec.target);
    }
  });
  const onLoad = e => { const t = e.target; if (t && t.nodeType === 1 && t.tagName === 'IMG') queue(t); };

  scan(doc.documentElement);
  mo.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'src', 'srcset'] });
  doc.addEventListener('load', onLoad, true);

  function state() {
    let photo = 0, icon = 0;
    for (const v of marked.values()) { if (v === 'photo') photo++; else icon++; }
    return { on: true, canvas, photo, icon };
  }
  self.__ocdpApi = {
    state,
    remove() {
      mo.disconnect();
      doc.removeEventListener('load', onLoad, true);
      clearTimeout(timer); timer = null; pending.clear();
      for (const el of marked.keys()) el.removeAttribute(ATTR);
      marked.clear();
      delete self.__ocdpApi;
      return true;
    },
  };
  return state();
})();
