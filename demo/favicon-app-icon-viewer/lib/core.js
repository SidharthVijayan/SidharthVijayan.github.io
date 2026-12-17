// FaviconCore: pure logic shared by the popup and the injected script (no DOM, no chrome.*, no network).
//  - relKind(): which <link rel> values are icons (icon, apple-touch-icon, mask-icon) or the web app manifest;
//  - parseSizes(): the sizes attribute ("16x16 32x32", "any");
//  - sniff(): reads the first bytes of an image file to get its real format and size (PNG, ICO with every size
//    inside it, GIF, JPEG, WebP, BMP, SVG);
//  - analyze(): turns what the page script found into icon rows (real size vs declared size, type, square,
//    Apple size, broken files) and page checks (missing favicon, no 48x48+, no Apple touch icon, manifest
//    192/512 and maskable icons), each marked Fix, Check, Info or OK;
//  - summary(), report(), toCsv(), fileName() for the popup.
(function (root) {
  'use strict';
  const FMT = { png: 'PNG', ico: 'ICO', svg: 'SVG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', bmp: 'BMP' };
  const MIME = { png: 'image/png', ico: 'image/x-icon', svg: 'image/svg+xml', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
  const TYPES = {
    'image/png': 'png', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/ico': 'ico', 'image/icon': 'ico',
    'image/svg+xml': 'svg', 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp',
  };
  const RANK = { ok: 0, info: 1, check: 2, fix: 3 };
  const GROUPS = {
    favicon: 'Favicon (browser tab, bookmarks, search results)',
    apple: 'Apple touch icon (iPhone and iPad home screen)',
    manifest: 'Web app manifest icons (installed app, Android)',
  };
  const STATUS_LABEL = { fix: 'Fix', check: 'Check', info: 'Info', ok: 'OK' };

  function relKind(rel) {
    const t = String(rel || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (t.includes('manifest')) return 'manifest';
    if (t.includes('apple-touch-icon') || t.includes('apple-touch-icon-precomposed')) return 'apple';
    if (t.includes('mask-icon')) return 'mask';
    if (t.includes('icon')) return 'icon';
    return null;
  }

  function parseSizes(s) {
    const out = { any: false, list: [], bad: [] };
    for (const tok of String(s || '').trim().split(/\s+/).filter(Boolean)) {
      const m = /^(\d+)[xX](\d+)$/.exec(tok);
      if (/^any$/i.test(tok)) out.any = true;
      else if (m && +m[1] > 0 && +m[2] > 0) out.list.push([+m[1], +m[2]]);
      else out.bad.push(tok);
    }
    return out;
  }

  const typeFormat = t => TYPES[String(t || '').toLowerCase().split(';')[0].trim()] || null;
  const dim = d => d[0] + '×' + d[1];
  const dims = list => list.map(dim).join(', ');
  const eq = (a, b) => a[0] === b[0] && a[1] === b[1];

  // Real format and size from the file's first bytes.
  function sniff(input) {
    const b = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
    const n = b.length;
    const be32 = i => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const le16 = i => b[i] | (b[i + 1] << 8);
    const le24 = i => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
    const le32 = i => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24));
    const str = (i, len) => String.fromCharCode(...b.subarray(i, i + len));
    const none = { format: null, w: 0, h: 0, sizes: [] };
    if (n >= 24 && b[0] === 0x89 && str(1, 3) === 'PNG') { const w = be32(16), h = be32(20); return { format: 'png', w, h, sizes: [[w, h]] }; }
    if (n >= 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) {
      const count = le16(4);
      if (!count || n < 6 + 16 * count) return none;
      const seen = new Map();
      for (let k = 0; k < count; k++) {
        const o = 6 + 16 * k;
        let w = b[o] || 256, h = b[o + 1] || 256;
        const off = le32(o + 12);
        if (off > 0 && off + 24 <= n && b[off] === 0x89 && str(off + 1, 3) === 'PNG') { w = be32(off + 16); h = be32(off + 20); }
        seen.set(w + 'x' + h, [w, h]);
      }
      const sizes = [...seen.values()].sort((x, y) => x[0] * x[1] - y[0] * y[1]);
      const big = sizes[sizes.length - 1];
      return { format: 'ico', w: big[0], h: big[1], sizes };
    }
    if (n >= 10 && str(0, 4) === 'GIF8') { const w = le16(6), h = le16(8); return { format: 'gif', w, h, sizes: [[w, h]] }; }
    if (n >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
      let i = 2;
      while (i + 9 < n) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          const h = (b[i + 5] << 8) | b[i + 6], w = (b[i + 7] << 8) | b[i + 8];
          return { format: 'jpeg', w, h, sizes: [[w, h]] };
        }
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += 2; continue; }
        i += 2 + ((b[i + 2] << 8) | b[i + 3]);
      }
      return { format: 'jpeg', w: 0, h: 0, sizes: [] };
    }
    if (n >= 30 && str(0, 4) === 'RIFF' && str(8, 4) === 'WEBP') {
      const kind = str(12, 4);
      let w = 0, h = 0;
      if (kind === 'VP8X') { w = 1 + le24(24); h = 1 + le24(27); }
      else if (kind === 'VP8 ') { w = le16(26) & 0x3fff; h = le16(28) & 0x3fff; }
      else if (kind === 'VP8L') { const v = le32(21); w = 1 + (v & 0x3fff); h = 1 + ((v >>> 14) & 0x3fff); }
      return { format: 'webp', w, h, sizes: w ? [[w, h]] : [] };
    }
    if (n >= 26 && b[0] === 0x42 && b[1] === 0x4d) { const w = le32(18), h = Math.abs(le32(22)); return { format: 'bmp', w, h, sizes: [[w, h]] }; }
    const head = str(0, Math.min(n, 2048)).replace(/^\uFEFF|^\xEF\xBB\xBF/, '').trimStart();
    if (/^</.test(head) && /<svg[\s>]/i.test(head)) return { format: 'svg', w: 0, h: 0, sizes: [] };
    return none;
  }

  function formatBytes(n) {
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(/\.0$/, '') + ' KB';
    return (n / 1024 / 1024).toFixed(1).replace(/\.0$/, '') + ' MB';
  }

  const shortUrl = u => {
    const s = String(u || '');
    if (/^data:/i.test(s)) return 'inline image (data: URL)';
    return s.length > 160 ? s.slice(0, 159) + '…' : s;
  };

  function realSizes(p) {
    if (!p || !p.ok) return [];
    if (p.format === 'ico') return p.sizes || [];
    if (p.format === 'svg') return [];
    return p.w && p.h ? [[p.w, p.h]] : [];
  }

  function actualText(p) {
    if (!p || !p.ok) return '';
    if (p.format === 'svg') return 'SVG (scales to any size)';
    if (p.format === 'ico') return 'ICO with ' + dims(p.sizes);
    const s = p.w && p.h ? p.w + '×' + p.h : 'size unknown';
    return p.format ? s + ' ' + FMT[p.format] : s;
  }

  function makeRow(group, source, ref, probes) {
    const p = probes[ref.href] || { ok: false, error: 'not checked' };
    const notes = [];
    let status = 'ok';
    const add = (level, text) => { notes.push({ level, text }); if (RANK[level] > RANK[status]) status = level; };
    const real = realSizes(p);
    const decl = parseSizes(ref.sizes);
    if (!p.ok) {
      add('fix', `Doesn't load: ${p.error || 'not an image file'}`);
    } else {
      const fmt = p.format;
      if (decl.list.length && real.length) {
        if (fmt === 'ico') {
          const missing = decl.list.filter(d => !real.some(r => eq(r, d)));
          if (missing.length) add('fix', `sizes says ${dims(missing)} but the ICO holds ${dims(real)}`);
        } else if (!decl.list.some(d => eq(d, real[0]))) add('fix', `sizes says ${dims(decl.list)} but the file is ${dim(real[0])}`);
      }
      if (decl.any && fmt && fmt !== 'svg') add('check', `sizes="any" is meant for SVG icons; this is a ${FMT[fmt]} file`);
      if (decl.bad.length) add('check', `sizes value "${decl.bad.join(' ')}" isn't valid (write it like 32x32)`);
      const tf = typeFormat(ref.type);
      if (ref.type && tf && fmt && tf !== fmt) add('check', `type says ${ref.type} but the file is ${FMT[fmt]}`);
      if (fmt !== 'ico' && real.length && real[0][0] !== real[0][1]) add('check', `Not square (${dim(real[0])}), so it gets squashed or padded`);
      if (group === 'apple') {
        if (fmt === 'svg') add('fix', 'iPhone and iPad don\'t use SVG here; use a 180×180 PNG');
        else if (real.length && Math.max(real[0][0], real[0][1]) < 180) add('check', 'Smaller than 180×180, so it can look blurry on iPhone and iPad home screens');
      }
      if (source === 'mask-icon' && fmt && fmt !== 'svg') add('check', 'Safari pinned-tab icons must be a one-colour SVG');
    }
    return {
      group, source, url: ref.href, display: shortUrl(ref.href), sizes: ref.sizes || '', type: ref.type || '', purpose: ref.purpose || '',
      actual: actualText(p), format: p.ok && p.format ? FMT[p.format] : '', bytes: p.bytes || 0, size: formatBytes(p.bytes),
      real, loaded: !!p.ok, status, notes, preview: p.ok ? (p.preview || '') : '', inline: /^data:/i.test(ref.href || ''),
    };
  }

  function analyze(page) {
    const probes = page.probes || {};
    const links = page.links || [];
    const defaults = page.defaults || {};
    const rows = [], checks = [];
    const check = (status, code, text) => checks.push({ status, code, text });
    const SRC = { icon: '<link rel="icon">', apple: 'apple-touch-icon', mask: 'mask-icon' };
    for (const l of links) {
      if (l.kind === 'icon') rows.push(makeRow('favicon', `<link rel="${String(l.rel || 'icon').toLowerCase().replace(/\s+/g, ' ')}">`, l, probes));
      if (l.kind === 'mask') rows.push(makeRow('favicon', SRC.mask, l, probes));
    }
    const iconLinks = links.filter(l => l.kind === 'icon');
    const defFav = defaults.favicon ? probes[defaults.favicon] : null;
    if (!iconLinks.length && defFav && defFav.ok) rows.push(makeRow('favicon', '/favicon.ico (browser default)', { href: defaults.favicon }, probes));
    for (const l of links) if (l.kind === 'apple') rows.push(makeRow('apple', SRC.apple, l, probes));
    const appleLinks = links.filter(l => l.kind === 'apple');
    const defApple = defaults.apple ? probes[defaults.apple] : null;
    if (!appleLinks.length && defApple && defApple.ok) rows.push(makeRow('apple', '/apple-touch-icon.png (Safari default)', { href: defaults.apple }, probes));
    const man = page.manifest;
    if (man && man.ok && !man.invalid) {
      for (const i of man.icons || []) rows.push(makeRow('manifest', 'manifest icon', { href: i.src, sizes: i.sizes, type: i.type, purpose: i.purpose }, probes));
    }

    // Page checks.
    const favRows = rows.filter(r => r.group === 'favicon' && r.source !== SRC.mask);
    if (!iconLinks.length) {
      if (defFav && defFav.ok) check('check', 'no-link', 'No <link rel="icon"> tag. Browsers fall back to /favicon.ico, which works here, but a tag lets you offer PNG or SVG sizes too.');
      else check('fix', 'no-favicon', 'No favicon: there is no <link rel="icon"> tag and /favicon.ico doesn\'t load, so tabs, bookmarks and search results show a blank icon.');
    } else if (!favRows.some(r => r.loaded)) check('fix', 'favicon-broken', 'None of the favicons load, so tabs and bookmarks show a blank icon.');
    const working = favRows.filter(r => r.loaded);
    if (working.length && !working.some(r => r.format === 'SVG' || r.real.some(d => Math.min(d[0], d[1]) >= 48))) {
      check('check', 'favicon-small', 'No favicon of 48×48 or larger (or SVG). Google Search asks for at least 48×48, and small icons look blurry on sharp screens.');
    }
    if (!appleLinks.length) {
      if (defApple && defApple.ok) check('info', 'apple-default', 'No apple-touch-icon tag, but Safari finds /apple-touch-icon.png on its own.');
      else check('check', 'no-apple', 'No Apple touch icon: when someone adds this page to an iPhone or iPad home screen, iOS shows a screenshot of the page instead. Add a 180×180 PNG.');
    } else if (!rows.some(r => r.group === 'apple' && r.loaded)) {
      check('fix', 'apple-broken', 'The Apple touch icon doesn\'t load.');
    }
    if (!man) check('info', 'no-manifest', 'No web app manifest. You only need one if the site should be installable as an app (Chrome, Android).');
    else if (!man.ok) check('fix', 'manifest-broken', `The web app manifest doesn't load (${man.status ? 'the server answered ' + man.status : man.error || 'unreachable'}).`);
    else if (man.invalid) check('fix', 'manifest-invalid', 'The web app manifest isn\'t valid JSON, so browsers ignore it.');
    else if (!(man.icons || []).length) check('fix', 'manifest-no-icons', 'The web app manifest lists no icons, so an installed app gets a generic icon.');
    else {
      const has = s => rows.some(r => r.group === 'manifest' && r.loaded && (r.format === 'SVG' ? parseSizes(r.sizes).any || parseSizes(r.sizes).list.some(d => d[0] >= s) : r.real.some(d => d[0] === s && d[1] === s)));
      const missing = [192, 512].filter(s => !has(s)).map(s => s + '×' + s);
      if (missing.length) check('fix', 'manifest-sizes', `No working ${missing.join(' or ')} icon in the manifest. Chrome asks for 192×192 and 512×512 to install the site as an app.`);
      if (!(man.icons || []).some(i => /\bmaskable\b/i.test(i.purpose || ''))) check('info', 'no-maskable', 'No maskable icon: Android may shrink the icon inside a white circle. Add one with "purpose": "maskable".');
    }
    if (page.truncated) check('info', 'truncated', 'This page lists more than 40 icon files; only the first 40 were checked.');

    const all = [...checks, ...rows];
    const count = s => all.filter(x => x.status === s).length;
    return {
      url: page.url || '', manifestUrl: man ? man.href : '', manifestName: man ? man.name || '' : '',
      checks, rows, counts: { fix: count('fix'), check: count('check'), info: count('info'), ok: count('ok') },
    };
  }

  const plural = (n, w) => (n ? n : 'no') + ' ' + w + (n === 1 ? '' : 's');

  function summary(res) {
    const n = res.rows.length;
    if (!res.counts.fix && !res.counts.check) return `All good: ${plural(n, 'icon')} found and checked.`;
    const parts = [];
    if (res.counts.fix) parts.push(res.counts.fix + ' to fix');
    if (res.counts.check) parts.push(res.counts.check + ' to check');
    return `${parts.join(', ')} (${plural(n, 'icon')} found).`;
  }

  function filter(res, show) {
    const keep = x => show === 'all' || x.status === show;
    return { checks: res.checks.filter(keep), rows: res.rows.filter(keep) };
  }

  function report(res) {
    const out = ['Favicon & App Icon Viewer report', 'Page: ' + res.url, summary(res), ''];
    out.push('Page checks');
    if (!res.checks.length) out.push('- [OK] Nothing missing');
    for (const c of res.checks) out.push(`- [${STATUS_LABEL[c.status]}] ${c.text}`);
    for (const g of Object.keys(GROUPS)) {
      const rows = res.rows.filter(r => r.group === g);
      out.push('', GROUPS[g] + (g === 'manifest' && res.manifestUrl ? ' — ' + res.manifestUrl : ''));
      if (!rows.length) out.push('- none');
      for (const r of rows) {
        const bits = [r.actual || 'not loaded', r.sizes ? `sizes="${r.sizes}"` : '', r.type ? `type="${r.type}"` : '', r.purpose ? `purpose="${r.purpose}"` : '', r.size].filter(Boolean);
        out.push(`- [${STATUS_LABEL[r.status]}] ${r.source}: ${bits.join(', ')}`);
        out.push('  ' + r.display);
        for (const nte of r.notes) out.push(`  ${STATUS_LABEL[nte.level]}: ${nte.text}`);
      }
    }
    return out.join('\n') + '\n';
  }

  const cell = v => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s; };

  function toCsv(res) {
    const lines = [['Group', 'Source', 'Status', 'URL', 'Declared sizes', 'Real size', 'Format', 'Bytes', 'Type', 'Purpose', 'Notes']];
    for (const c of res.checks) lines.push(['Page check', c.code, STATUS_LABEL[c.status], res.url, '', '', '', '', '', '', c.text]);
    for (const r of res.rows) {
      lines.push([GROUPS[r.group].split(' (')[0], r.source, STATUS_LABEL[r.status], r.inline ? r.display : r.url, r.sizes, r.actual, r.format, r.bytes || '', r.type, r.purpose, r.notes.map(n => n.text).join('; ')]);
    }
    return lines.map(l => l.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  function fileName(url) {
    let host = 'page';
    try { host = new URL(url).hostname.replace(/^www\./, '') || 'page'; } catch (e) { /* keep default */ }
    return 'icons-' + host.replace(/[^a-z0-9.-]+/gi, '-') + '.csv';
  }

  const api = { FMT, MIME, GROUPS, STATUS_LABEL, relKind, parseSizes, typeFormat, sniff, formatBytes, analyze, summary, filter, report, toCsv, fileName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FaviconCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
