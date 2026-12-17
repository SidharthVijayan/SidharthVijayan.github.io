// Placeholder Text Finder core: pure functions, no DOM, no network. Shared by the popup and Node tests.
// Takes what content/extract.js read from the page and looks for content that was meant to be replaced before
// launch: lorem ipsum and other filler, editor notes (TODO, FIXME, TBD, [insert …]), unfilled template tags
// ({{name}}, {% %}, ${ }, %%FIELD%%, *|MERGE|*, [COMPANY NAME]), broken values ([object Object], $NaN),
// test emails and dummy phone numbers, dummy names and prices, links to example/local/staging addresses or
// nowhere, and placeholder images. Each finding is sorted into Fix (almost surely left over) or Check (often
// left over, sometimes on purpose) and written out as a summary, a text report and a CSV.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlaceholderCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GROUPS = {
    fix: { label: 'Fix', note: 'Almost certainly left over from a draft or template. Replace or remove before the page goes live.' },
    check: { label: 'Check', note: 'Often left over, but sometimes on purpose. Have a quick look.' },
  };
  const GROUP_ORDER = ['fix', 'check'];
  const CODES = {
    'lorem': { group: 'fix', label: 'Lorem ipsum' },
    'filler': { group: 'fix', label: 'Filler text' },
    'todo': { group: 'fix', label: 'Editor note' },
    'bracket-note': { group: 'fix', label: 'Editor note' },
    'tbd': { group: 'check', label: 'TBD / TBC' },
    'xxx': { group: 'check', label: 'XXX marker' },
    'tag': { group: 'fix', label: 'Unfilled template tag' },
    'field': { group: 'fix', label: 'Fill-in field' },
    'broken-value': { group: 'fix', label: 'Broken value' },
    'test-email': { group: 'fix', label: 'Test email' },
    'maybe-test-email': { group: 'check', label: 'Test-looking email' },
    'dummy-phone': { group: 'fix', label: 'Dummy phone number' },
    'dummy-name': { group: 'check', label: 'Dummy name' },
    'name-field': { group: 'fix', label: 'Dummy name' },
    'dummy-value': { group: 'fix', label: 'Dummy price or number' },
    'dummy-date': { group: 'check', label: 'Dummy date' },
    'example-link': { group: 'fix', label: 'Link to example site' },
    'local-link': { group: 'fix', label: 'Link to local address' },
    'staging-link': { group: 'check', label: 'Link to staging site' },
    'stub-link': { group: 'fix', label: 'Stub link' },
    'dead-link': { group: 'check', label: 'Link goes nowhere' },
    'placeholder-image': { group: 'fix', label: 'Placeholder image' },
    'placeholder-file': { group: 'check', label: 'Placeholder-looking image' },
  };

  // Text rules, tried in this order on every piece of text. Overlapping matches keep the first rule's.
  const TEXT_RULES = [
    ['lorem', /\blorem\b(?:\s+ipsum\b)?|\bipsum dolor\b|\bdolor sit amet\b|\bconsectetur adipiscing\b|\bsed do eiusmod\b/gi],
    ['todo', /\b(?:TODO|FIXME)\b:?/g],
    ['bracket-note', /\[(?:insert|add|enter|placeholder|todo|tbd|tk|your|link to|fill in)\b[^\]\n]{0,60}\]/gi],
    ['filler', /\b(?:dummy|placeholder|filler) (?:text|copy|content|title|heading|image)\b|\b(?:your|sample|some) (?:text|copy|content|title|heading|headline|description|tagline) (?:goes )?here\b|\b(?:text|copy|content|title|heading|headline|description|image|caption|subtitle|tagline|quote) goes here\b|\binsert (?:[\w'-]+ ){0,3}here\b|\bthe quick brown fox jumps over the lazy dog\b/gi],
    ['tag', /\{\{[^{}\n]{0,80}\}\}|\{%[^%\n]{0,80}%\}|\$\{[^{}\n]{0,60}\}|<%=?[^%\n]{0,80}%>|%%[A-Za-z_][\w .-]{0,40}%%|\*\|[A-Za-z_][\w:]{0,40}\|\*|\{(?:first_?name|last_?name|full_?name|name|email|company|city|date|phone)\}/gi],
    ['field', /\[(?:[A-Z]+[ _])*(?:NAME|CITY|DATE|COMPANY|CLIENT|PRODUCT|EMAIL|PHONE|ADDRESS|URL|LINK|TITLE|BRAND|PRICE|NUMBER|YEAR|STATE|COUNTRY)(?:[ _][A-Z]+)*\]/g],
    ['broken-value', /\[object Object\]|[$€£₹]\s?NaN\b|\bNaN\s?%/g],
    ['name-field', /\bfirst[ _]?name last[ _]?name\b/gi],
    ['dummy-name', /\b(?:John|Jane) (?:Q\. )?Doe\b|\b(?:Your|Full|Company|Business|Client|Author) Name\b/g],
    ['dummy-value', /[$€£₹]\s?(?:XX+|xx+)(?:[.,](?:XX|xx))?(?![\w])|\b(?:XX|xx)\s?%/g],
    ['dummy-phone', /\(?\bX{3}\)?[\s.-]?X{3}[\s.-]?X{4}\b/gi],
    ['dummy-date', /\b00\/00\/(?:00)?00\b|\b(?:DD|MM)\/(?:MM|DD)\/YYYY\b/g],
    ['tbd', /\b(?:TBD|TBC|TBA)\b/g],
    ['xxx', /\b(?:XXX+|xxx+)\b/g],
  ];
  const WHOLE_BROKEN = /^(?:undefined|null|NaN)$/;
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
  const PHONE = /\+?\(?\d[\d\s().-]{5,18}\d/g;
  const DUMMY_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net|edu)|example|test|invalid|localhost|test\.com|domain\.com|email\.com|yourdomain\.com|yourcompany\.com|yoursite\.com|yourwebsite\.com|company\.com|website\.com|sample\.com|fake\.com|foo\.com|mydomain\.com|placeholder\.com)$/i;
  const DUMMY_LOCAL = /^(?:test(?:ing)?\d*|asdf\w*|qwerty\w*|foo|bar|foobar|john\.?doe|jane\.?doe|your\.?name|your[._-]?email|yourname|name|user(?:name)?|someone|email|me|xxx+|abc|abc123|demo|sample|dummy|fake|noreply-test)$/i;
  const LOCAL_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|[\w.-]+\.(?:local|localhost|test|internal|lan))$/i;
  const EXAMPLE_HOST = /(?:^|\.)(?:example\.(?:com|org|net|edu)|example|invalid|yoursite\.com|yourdomain\.com|yourwebsite\.com|yourcompany\.com|domain\.com|website\.com|test\.com|mydomain\.com)$/i;
  const STAGING_HOST = /^(?:staging|stage|stg|dev|develop|uat|qa|preview|test|sandbox)[\d-]*\.|\.(?:staging|stage|dev|uat)\./i;
  const IMAGE_SERVICE = /(?:^|\.)(?:placeholder\.com|via\.placeholder\.com|placehold\.co|placehold\.it|placeholdit\.imgix\.net|dummyimage\.com|picsum\.photos|placekitten\.com|placebear\.com|loremflickr\.com|lorempixel\.com|fakeimg\.pl|placeimg\.com|baconmockup\.com|fpoimg\.com)$/i;
  const IMAGE_FILE = /(?:^|[/_-])(?:placeholder|dummy|sample[-_]?image|image[-_]?placeholder|no[-_]?image|default[-_]?image|lorem)[\w.-]*\.(?:png|jpe?g|gif|svg|webp|avif)$/i;
  const STUB_TEXT = /^(?:click here|click|here|link|link text|read more|learn more|more|url|button|lorem ipsum)$/i;
  const NOWHERE = /^(?:#?|javascript:\s*(?:void\s*\(?\s*0?\s*\)?\s*;?|;|undefined|null)?)$/i;

  const hostOf = u => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };
  const digits = s => s.replace(/\D/g, '');

  // "Site" of a host name, to tell your own addresses from someone else's. Each name under the reserved
  // example.com/.org/.net is its own site; two-part country suffixes (co.uk, co.in, com.au …) keep three labels.
  function siteOf(host) {
    const h = String(host || '').toLowerCase().replace(/\.$/, '');
    const parts = h.split('.');
    if (parts.length < 3) return h;
    const two = parts.slice(-2).join('.');
    if (/^example\.(?:com|org|net|edu)$/.test(two) || /^(?:co|com|org|net|ac|gov|edu)\.[a-z]{2}$/.test(two)) return parts.slice(-3).join('.');
    return two;
  }

  // A phone-like run of digits that is clearly made up.
  function dummyPhone(raw) {
    const d = digits(raw);
    if (d.length < 7 || d.length > 15) return false;
    if (/^(\d)\1+$/.test(d)) return true; // 0000000000, 9999999999, 5555555
    const last10 = d.slice(-10), last7 = d.slice(-7);
    if (/^(?:0123456789|1234567890|9876543210)$/.test(last10) || /^(?:123456789|987654321|1234567)$/.test(d)) return true;
    if (/^55501\d\d$/.test(last7)) return true; // 555-0100 … 555-0199, the range reserved for fiction
    if (/^5{7}$/.test(last7)) return true; // 555-5555
    return false;
  }
  function emailKind(addr, pageHost) {
    const at = addr.lastIndexOf('@');
    const local = addr.slice(0, at), domain = addr.slice(at + 1).toLowerCase().replace(/\.$/, '');
    if (pageHost && siteOf(domain) === siteOf(pageHost)) return null; // the site's own address
    if (DUMMY_DOMAIN.test(domain)) return 'test-email';
    if (DUMMY_LOCAL.test(local)) return 'maybe-test-email';
    return null;
  }
  const snippet = (text, i, len) => {
    const s = Math.max(0, i - 40), e = Math.min(text.length, i + len + 40);
    return { before: (s > 0 ? '…' : '') + text.slice(s, i), match: text.slice(i, i + len), after: text.slice(i + len, e) + (e < text.length ? '…' : '') };
  };

  // Every finding in one piece of text.
  function scanText(text, pageHost) {
    const out = [], taken = [];
    const free = (i, j) => taken.every(([a, b]) => j <= a || i >= b);
    const add = (code, i, len) => { if (!free(i, i + len)) return; taken.push([i, i + len]); out.push({ code, index: i, length: len }); };
    if (WHOLE_BROKEN.test(text.trim())) add('broken-value', text.indexOf(text.trim()), text.trim().length);
    for (const [code, re] of TEXT_RULES) {
      re.lastIndex = 0; let m;
      while ((m = re.exec(text))) {
        if (!m[0]) { re.lastIndex++; continue; }
        add(code, m.index, m[0].length);
        if (code === 'lorem') break; // one lorem ipsum finding per piece of text is enough
      }
    }
    EMAIL.lastIndex = 0; let m;
    while ((m = EMAIL.exec(text))) { const k = emailKind(m[0], pageHost); if (k) add(k, m.index, m[0].length); }
    PHONE.lastIndex = 0;
    while ((m = PHONE.exec(text))) {
      let s = m[0], i = m.index;
      const lead = s.match(/^[\s.-]+/); if (lead) { s = s.slice(lead[0].length); i += lead[0].length; }
      if (dummyPhone(s)) add('dummy-phone', i, s.length);
    }
    return out.sort((a, b) => a.index - b.index);
  }

  const WHERE_ATTR = { alt: 'Image alt text', title: 'Tooltip (title)', 'aria-label': 'ARIA label' };

  function analyze(page) {
    page = page || {};
    const items = [], seen = new Set();
    const pageHost = hostOf(page.url || '');
    let order = 0;
    const push = (code, o) => {
      const key = [code, o.where, o.path || '', o.match].join('\u0001');
      if (seen.has(key)) return;
      seen.add(key);
      const c = CODES[code];
      items.push(Object.assign({ code, group: c.group, label: c.label, before: '', after: '', path: '', hidden: false, tag: '', order: order++ }, o));
    };
    const scan = (text, base) => { for (const f of scanText(text, pageHost)) push(f.code, Object.assign({}, base, snippet(text, f.index, f.length))); };

    if (page.title) scan(page.title, { where: 'Page title' });
    const meta = page.meta || {};
    if (meta.description) scan(meta.description, { where: 'Meta description' });
    if (meta.ogTitle) scan(meta.ogTitle, { where: 'Social title (og:title)' });
    if (meta.ogDescription) scan(meta.ogDescription, { where: 'Social description (og:description)' });
    for (const t of page.texts || []) scan(t.text, { where: 'Text', path: t.path, hidden: !!t.hidden, tag: t.tag });
    for (const a of page.attrs || []) scan(a.text, { where: WHERE_ATTR[a.attr] || a.attr, path: a.path, hidden: !!a.hidden, tag: a.tag });

    for (const l of page.links || []) {
      const base = { where: 'Link', path: l.path, hidden: !!l.hidden, tag: l.tag, before: l.text ? `"${l.text}" → ` : '(no text) → ', after: '' };
      const raw = l.raw || '';
      if (/^mailto:/i.test(raw)) {
        const addr = decodeSafe(raw.slice(7).split('?')[0]).split(',')[0].trim();
        const k = addr.includes('@') ? emailKind(addr, pageHost) : null;
        if (k) push(k, Object.assign(base, { where: 'Email link', match: raw }));
        continue;
      }
      if (/^tel:/i.test(raw)) {
        if (dummyPhone(decodeSafe(raw.slice(4)))) push('dummy-phone', Object.assign(base, { where: 'Phone link', match: raw }));
        continue;
      }
      if (NOWHERE.test(raw)) {
        if (l.control) continue; // menu toggles and other script buttons often use href="#"
        if (STUB_TEXT.test(l.text || '')) push('stub-link', Object.assign(base, { match: raw || '(empty href)' }));
        else push('dead-link', Object.assign(base, { match: raw || '(empty href)' }));
        continue;
      }
      if (!/^https?:/i.test(l.href || '')) continue;
      const host = hostOf(l.href);
      if (!host) continue;
      if (LOCAL_HOST.test(host)) { if (!LOCAL_HOST.test(pageHost)) push('local-link', Object.assign(base, { match: raw })); }
      else if (STAGING_HOST.test(host)) { if (host !== pageHost && !STAGING_HOST.test(pageHost)) push('staging-link', Object.assign(base, { match: raw })); }
      else if (EXAMPLE_HOST.test(host) && siteOf(host) !== siteOf(pageHost)) push('example-link', Object.assign(base, { match: raw }));
    }
    for (const im of page.images || []) {
      const base = { where: 'Image', path: im.path, hidden: !!im.hidden, tag: im.tag, match: im.raw };
      const host = hostOf(im.src || '');
      let file = '';
      try { file = new URL(im.src).pathname; } catch (e) { file = im.raw || ''; }
      if (host && IMAGE_SERVICE.test(host)) push('placeholder-image', base);
      else if (IMAGE_FILE.test(file)) push('placeholder-file', base);
    }

    const rank = { fix: 0, check: 1 };
    items.sort((a, b) => rank[a.group] - rank[b.group] || a.order - b.order);
    const byGroup = { fix: 0, check: 0 };
    for (const it of items) byGroup[it.group]++;
    return {
      url: page.url || '', title: page.title || '', items, byGroup, truncated: !!page.truncated,
      counted: { texts: (page.texts || []).length + (page.attrs || []).length, links: (page.links || []).length, images: (page.images || []).length },
    };
  }
  function decodeSafe(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function summary(res) {
    const c = res.counted;
    const what = `${plural(c.texts, 'text block')}, ${plural(c.links, 'link')} and ${plural(c.images, 'image')} checked`;
    const tail = res.truncated ? ' Very long page: only the first part was checked.' : '';
    if (!res.items.length) return `No leftover placeholder text found (${what}).${tail}`;
    return `Found ${res.byGroup.fix} to fix and ${res.byGroup.check} to check (${what}).${tail}`;
  }
  function filter(res, group) { return group === 'all' ? res.items : res.items.filter(i => i.group === group); }
  const shown = it => it.before + it.match + it.after;
  function report(res) {
    const lines = ['Placeholder Text Finder report', res.url, summary(res), ''];
    for (const g of GROUP_ORDER) {
      const list = res.items.filter(i => i.group === g);
      if (!list.length) continue;
      lines.push(`${GROUPS[g].label.toUpperCase()} (${list.length})`);
      for (const it of list) {
        lines.push(`- ${it.label}: "${it.match}" in ${it.where}${it.hidden ? ' (hidden)' : ''}`);
        if (it.before || it.after) lines.push(`  ${shown(it)}`);
        if (it.path) lines.push(`  Element: ${it.path}`);
      }
      lines.push('');
    }
    return lines.join('\n').replace(/\n+$/, '\n');
  }
  const cell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  function toCsv(res) {
    const rows = [['Status', 'Issue', 'Found', 'Where', 'Context', 'Hidden', 'Element']];
    for (const it of res.items) rows.push([GROUPS[it.group].label, it.label, it.match, it.where, shown(it), it.hidden ? 'yes' : 'no', it.path]);
    return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  function fileName(url) {
    let host = 'page';
    try { host = new URL(url).hostname.replace(/^www\./, '') || 'page'; } catch (e) { /* keep default */ }
    return `placeholders-${host.replace(/[^a-z0-9.-]+/gi, '-')}.csv`;
  }

  return { GROUPS, GROUP_ORDER, CODES, TEXT_RULES, scanText, dummyPhone, emailKind, siteOf, analyze, summary, filter, report, toCsv, fileName };
});
