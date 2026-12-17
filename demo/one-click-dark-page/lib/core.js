// One-Click Dark Page: pure logic shared by the service worker (background.js), the injected script
// (content/dark.js) and the unit tests. No DOM access here, no chrome.* calls.
//
// How the page is darkened ("smart invert"): the whole page gets a CSS filter that inverts its brightness and then
// turns the hues back (invert + hue-rotate 180°), so white backgrounds become dark grey, black text becomes light
// grey and a blue link stays blue. Photos, videos, canvases and embedded frames get the exact opposite filter on top,
// so they show their normal colours. Small images (icons) and SVG images stay inverted so dark icons remain visible
// on the dark page. Elements with a photo as their CSS background (banners) are marked by the injected script and
// turned back too. Everything is in one stylesheet added with chrome.scripting.insertCSS and removed with
// removeCSS, so the page's own HTML is never edited except for the markers, which are removed on turning off.
'use strict';
(function (root) {
  const ATTR = 'data-ocdp'; // marker on elements: "photo" (CSS background photo, turned back) or "icon" (left dark)
  const P = 0.93;           // invert strength: white -> rgb(18,18,18), black -> rgb(237,237,237); not harsh pure black
  // Root filter f(x) = (1 - 2P)·M·x + P, where M = hue-rotate(180deg). M·M = identity (M = 2L - I with L the
  // luminance-row matrix, L·L = L), so the media filter g = contrast(1 / (2P - 1)) ∘ invert(1) ∘ M undoes f exactly
  // for every colour f can reach (only very vivid colours get clipped).
  const ROOT_FILTER = `invert(${P}) hue-rotate(180deg)`;
  const MEDIA_FILTER = `hue-rotate(180deg) invert(1) contrast(${+(1 / (2 * P - 1)).toFixed(5)})`;
  const ICON_MAX = 40;      // images up to 40×40 CSS px count as icons
  const MEDIA = ['img', 'video', 'canvas', 'iframe', 'embed', 'object'];

  // The page's canvas colour (what shows behind everything) from the computed backgrounds of <html> and <body>.
  // A page that sets no background has a white canvas, which a filter on <html> does not reach, so the stylesheet
  // paints <html> with that colour first.
  function parseColor(s) {
    const m = String(s || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/);
    if (!m) return null;
    let a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4];
    return { r: Math.round(+m[1]), g: Math.round(+m[2]), b: Math.round(+m[3]), a };
  }
  function canvasColor(htmlBg, bodyBg) {
    for (const s of [htmlBg, bodyBg]) {
      const c = parseColor(s);
      if (c && c.a >= 0.99) return `rgb(${c.r}, ${c.g}, ${c.b})`;
    }
    return 'rgb(255, 255, 255)';
  }

  // The stylesheet. Screen only (printing uses the page's normal colours) and switched off while anything is full
  // screen (a full-screen video is shown as it is). `canvas` comes from canvasColor().
  function css(canvas) {
    const on = ':root:not(:has(:fullscreen))';
    const media = MEDIA.map(t => `${on} ${t}:not([${ATTR}="icon"]):not([${ATTR}="photo"] ${t})`).join(',\n  ');
    return `@media screen {
  ${on} { filter: ${ROOT_FILTER} !important; background-color: ${canvas || 'rgb(255, 255, 255)'} !important; }
  ${media},
  ${on} [${ATTR}="photo"]:not([${ATTR}="photo"] [${ATTR}="photo"]) { filter: ${MEDIA_FILTER} !important; }
}`;
  }

  // Which marker an element needs. info: { tag, w, h (rendered CSS px), src (current image address, for <img>),
  // bg (computed background-image), viewportH, insideMedia (an ancestor is media or marked "photo"), root (html/body) }
  function classify(info) {
    const tag = String(info.tag || '').toLowerCase();
    const small = info.w > 0 && info.h > 0 && info.w <= ICON_MAX && info.h <= ICON_MAX;
    if (tag === 'img') {
      if (info.insideMedia) return null;
      const svg = /^data:image\/svg\+xml|\.svg(?:[?#]|$)/i.test(String(info.src || ''));
      return small || svg ? 'icon' : null;
    }
    if (info.root || info.insideMedia || MEDIA.includes(tag) || tag === 'svg') return null;
    if (!/url\(/i.test(String(info.bg || ''))) return null;
    if (/url\(\s*["']?data:image\/svg\+xml/i.test(info.bg) || /\.svg(?:[?#"')]|$)/i.test(info.bg)) return null; // drawn icons
    if (!(info.w > ICON_MAX || info.h > ICON_MAX)) return null; // small background images are icons: leave them dark
    if (info.h > 1.5 * (info.viewportH || 800)) return null;    // page-sized textures: turning them back would undo the dark page
    return 'photo';
  }

  // Toolbar badge and tooltip for a tab.
  const NAME = 'One-Click Dark Page';
  function badge(state) {
    if (state === 'on') return { text: 'ON', color: '#4f46e5', title: `${NAME}: this page is dark. Click (or Alt+Shift+D) to turn it back.` };
    if (state && state.error) return { text: '!', color: '#b91c1c', title: `${NAME}: ${state.error}` };
    return { text: '', color: '#4f46e5', title: `${NAME}: click (or Alt+Shift+D) to make this page dark.` };
  }
  // Plain words for the errors chrome.scripting gives on pages extensions can't touch.
  function errorText(message) {
    const m = String(message || '');
    if (/chrome:\/\/|chrome-extension:\/\/|edge:\/\/|about:|devtools:|view-source:|cannot be scripted|extensions gallery|webstore|chromewebstore/i.test(m))
      return "Chrome doesn't let extensions onto this page (Chrome's own pages and the Chrome Web Store).";
    if (/file:\/\//i.test(m)) return 'Files opened from your computer need "Allow access to file URLs" turned on for this extension.';
    if (/error page|showing error/i.test(m)) return "This page didn't load, so there is nothing to darken.";
    return "This page can't be changed right now. Reload it and try again.";
  }

  const api = { ATTR, P, ROOT_FILTER, MEDIA_FILTER, ICON_MAX, MEDIA, NAME, parseColor, canvasColor, css, classify, badge, errorText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DarkPageCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
