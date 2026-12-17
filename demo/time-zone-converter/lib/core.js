// Time Zone Converter core: pure parsing and conversion shared by the service worker, the popup and the
// Node tests. No chrome.* calls here. Uses only the browser's built-in time zone data (Intl), no network.
'use strict';
(function (root) {
  const MAX_CHARS = 2000;
  const MAX_CITIES = 8;

  // City list for the "show in" rows and for reading a city name as the source time zone.
  const CITIES = [
    ['Pacific/Honolulu', 'Honolulu'], ['America/Anchorage', 'Anchorage'], ['America/Los_Angeles', 'Los Angeles'],
    ['America/Vancouver', 'Vancouver'], ['America/Denver', 'Denver'], ['America/Phoenix', 'Phoenix'],
    ['America/Chicago', 'Chicago'], ['America/Mexico_City', 'Mexico City'], ['America/New_York', 'New York'],
    ['America/Toronto', 'Toronto'], ['America/Bogota', 'Bogotá'], ['America/Halifax', 'Halifax'],
    ['America/Sao_Paulo', 'São Paulo'], ['America/Argentina/Buenos_Aires', 'Buenos Aires'],
    ['Atlantic/Reykjavik', 'Reykjavík'], ['Europe/London', 'London'], ['Europe/Dublin', 'Dublin'],
    ['Europe/Lisbon', 'Lisbon'], ['Africa/Lagos', 'Lagos'], ['Europe/Paris', 'Paris'], ['Europe/Berlin', 'Berlin'],
    ['Europe/Madrid', 'Madrid'], ['Europe/Rome', 'Rome'], ['Europe/Amsterdam', 'Amsterdam'],
    ['Europe/Stockholm', 'Stockholm'], ['Europe/Warsaw', 'Warsaw'], ['Africa/Johannesburg', 'Johannesburg'],
    ['Africa/Cairo', 'Cairo'], ['Europe/Athens', 'Athens'], ['Europe/Kyiv', 'Kyiv'], ['Asia/Jerusalem', 'Jerusalem'],
    ['Europe/Istanbul', 'Istanbul'], ['Europe/Moscow', 'Moscow'], ['Africa/Nairobi', 'Nairobi'],
    ['Asia/Riyadh', 'Riyadh'], ['Asia/Dubai', 'Dubai'], ['Asia/Karachi', 'Karachi'], ['Asia/Kolkata', 'Kolkata'],
    ['Asia/Kathmandu', 'Kathmandu'], ['Asia/Dhaka', 'Dhaka'], ['Asia/Bangkok', 'Bangkok'], ['Asia/Jakarta', 'Jakarta'],
    ['Asia/Singapore', 'Singapore'], ['Asia/Kuala_Lumpur', 'Kuala Lumpur'], ['Asia/Manila', 'Manila'],
    ['Asia/Hong_Kong', 'Hong Kong'], ['Asia/Shanghai', 'Shanghai'], ['Australia/Perth', 'Perth'],
    ['Asia/Seoul', 'Seoul'], ['Asia/Tokyo', 'Tokyo'], ['Australia/Adelaide', 'Adelaide'],
    ['Australia/Brisbane', 'Brisbane'], ['Australia/Sydney', 'Sydney'], ['Australia/Melbourne', 'Melbourne'],
    ['Pacific/Auckland', 'Auckland'],
  ].map(([zone, label]) => ({ zone, label }));
  // Other names people write for the same places.
  const CITY_ALIASES = {
    'San Francisco': 'America/Los_Angeles', 'Seattle': 'America/Los_Angeles', 'Washington DC': 'America/New_York',
    'Boston': 'America/New_York', 'Miami': 'America/New_York', 'Atlanta': 'America/New_York', 'Dallas': 'America/Chicago',
    'Houston': 'America/Chicago', 'Mumbai': 'Asia/Kolkata', 'Delhi': 'Asia/Kolkata', 'New Delhi': 'Asia/Kolkata',
    'Bengaluru': 'Asia/Kolkata', 'Bangalore': 'Asia/Kolkata', 'Chennai': 'Asia/Kolkata', 'Hyderabad': 'Asia/Kolkata',
    'Calcutta': 'Asia/Kolkata', 'Beijing': 'Asia/Shanghai', 'Munich': 'Europe/Berlin', 'Frankfurt': 'Europe/Berlin',
    'Zurich': 'Europe/Zurich', 'Brussels': 'Europe/Brussels', 'Vienna': 'Europe/Vienna', 'Abu Dhabi': 'Asia/Dubai',
    'Doha': 'Asia/Qatar', 'Taipei': 'Asia/Taipei', 'Wellington': 'Pacific/Auckland', 'Montreal': 'America/Toronto',
  };
  const DEFAULTS = Object.freeze({ cities: ['America/New_York', 'Europe/London', 'Asia/Kolkata', 'Australia/Sydney'], hour12: true });

  // Abbreviations: fixed UTC offsets, as written. `region` is the place whose clocks it describes and
  // `other` is the same region's abbreviation for the other half of the year (used for the DST check).
  const ABBR = {
    UTC: { off: 0, name: 'Coordinated Universal Time' }, GMT: { off: 0, name: 'Greenwich Mean Time' },
    EST: { off: -300, name: 'Eastern Standard Time', region: 'America/New_York', other: 'EDT' },
    EDT: { off: -240, name: 'Eastern Daylight Time', region: 'America/New_York', other: 'EST' },
    CST: { off: -360, name: 'Central Standard Time (US)', region: 'America/Chicago', other: 'CDT', note: 'CST is read as US Central Standard Time (UTC−6). China Standard Time is UTC+8: write "CST China" or "Beijing" for that.' },
    CDT: { off: -300, name: 'Central Daylight Time (US)', region: 'America/Chicago', other: 'CST' },
    MST: { off: -420, name: 'Mountain Standard Time', region: 'America/Denver', other: 'MDT' },
    MDT: { off: -360, name: 'Mountain Daylight Time', region: 'America/Denver', other: 'MST' },
    PST: { off: -480, name: 'Pacific Standard Time', region: 'America/Los_Angeles', other: 'PDT' },
    PDT: { off: -420, name: 'Pacific Daylight Time', region: 'America/Los_Angeles', other: 'PST' },
    AKST: { off: -540, name: 'Alaska Standard Time', region: 'America/Anchorage', other: 'AKDT' },
    AKDT: { off: -480, name: 'Alaska Daylight Time', region: 'America/Anchorage', other: 'AKST' },
    HST: { off: -600, name: 'Hawaii Standard Time' },
    AST: { off: -240, name: 'Atlantic Standard Time', region: 'America/Halifax', other: 'ADT' },
    ADT: { off: -180, name: 'Atlantic Daylight Time', region: 'America/Halifax', other: 'AST' },
    NST: { off: -210, name: 'Newfoundland Standard Time', region: 'America/St_Johns', other: 'NDT' },
    NDT: { off: -150, name: 'Newfoundland Daylight Time', region: 'America/St_Johns', other: 'NST' },
    BRT: { off: -180, name: 'Brasília Time' }, ART: { off: -180, name: 'Argentina Time' },
    WET: { off: 0, name: 'Western European Time', region: 'Europe/Lisbon', other: 'WEST' },
    WEST: { off: 60, name: 'Western European Summer Time', region: 'Europe/Lisbon', other: 'WET' },
    BST: { off: 60, name: 'British Summer Time', region: 'Europe/London', other: 'GMT' },
    CET: { off: 60, name: 'Central European Time', region: 'Europe/Berlin', other: 'CEST' },
    CEST: { off: 120, name: 'Central European Summer Time', region: 'Europe/Berlin', other: 'CET' },
    EET: { off: 120, name: 'Eastern European Time', region: 'Europe/Athens', other: 'EEST' },
    EEST: { off: 180, name: 'Eastern European Summer Time', region: 'Europe/Athens', other: 'EET' },
    WAT: { off: 60, name: 'West Africa Time' }, CAT: { off: 120, name: 'Central Africa Time' },
    SAST: { off: 120, name: 'South Africa Standard Time' }, EAT: { off: 180, name: 'East Africa Time' },
    MSK: { off: 180, name: 'Moscow Time' }, GST: { off: 240, name: 'Gulf Standard Time' },
    PKT: { off: 300, name: 'Pakistan Standard Time' },
    IST: { off: 330, name: 'India Standard Time', note: 'IST is read as India Standard Time (UTC+5:30). It can also mean Irish or Israel time: write "Dublin" or "Jerusalem" for those.' },
    NPT: { off: 345, name: 'Nepal Time' }, ICT: { off: 420, name: 'Indochina Time' }, WIB: { off: 420, name: 'Western Indonesia Time' },
    SGT: { off: 480, name: 'Singapore Time' }, HKT: { off: 480, name: 'Hong Kong Time' }, PHT: { off: 480, name: 'Philippine Time' },
    AWST: { off: 480, name: 'Australian Western Standard Time' }, JST: { off: 540, name: 'Japan Standard Time' },
    KST: { off: 540, name: 'Korea Standard Time' },
    ACST: { off: 570, name: 'Australian Central Standard Time', region: 'Australia/Adelaide', other: 'ACDT' },
    ACDT: { off: 630, name: 'Australian Central Daylight Time', region: 'Australia/Adelaide', other: 'ACST' },
    AEST: { off: 600, name: 'Australian Eastern Standard Time', region: 'Australia/Sydney', other: 'AEDT' },
    AEDT: { off: 660, name: 'Australian Eastern Daylight Time', region: 'Australia/Sydney', other: 'AEST' },
    NZST: { off: 720, name: 'New Zealand Standard Time', region: 'Pacific/Auckland', other: 'NZDT' },
    NZDT: { off: 780, name: 'New Zealand Daylight Time', region: 'Pacific/Auckland', other: 'NZST' },
  };
  // Generic names that follow daylight saving time automatically.
  const GENERIC = {
    ET: ['America/New_York', 'Eastern Time'], CT: ['America/Chicago', 'Central Time'], MT: ['America/Denver', 'Mountain Time'],
    PT: ['America/Los_Angeles', 'Pacific Time'], AET: ['Australia/Sydney', 'Australian Eastern Time'],
    CET_GENERIC: ['Europe/Berlin', 'Central European Time'], UK: ['Europe/London', 'UK time'],
  };
  // Long written names (any case). Fixed ones point to ABBR, generic ones to GENERIC.
  const LONG = [
    ['eastern standard time', 'EST'], ['eastern daylight time', 'EDT'], ['central standard time', 'CST'], ['central daylight time', 'CDT'],
    ['mountain standard time', 'MST'], ['mountain daylight time', 'MDT'], ['pacific standard time', 'PST'], ['pacific daylight time', 'PDT'],
    ['central european summer time', 'CEST'], ['central european time', 'g:CET_GENERIC'], ['british summer time', 'BST'],
    ['greenwich mean time', 'GMT'], ['coordinated universal time', 'UTC'], ['india standard time', 'IST'], ['indian standard time', 'IST'],
    ['japan standard time', 'JST'], ['singapore time', 'SGT'], ['gulf standard time', 'GST'],
    ['australian eastern time', 'g:AET'], ['eastern time', 'g:ET'], ['central time', 'g:CT'], ['mountain time', 'g:MT'],
    ['pacific time', 'g:PT'], ['uk time', 'g:UK'],
  ];
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const WD_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Chrome may name a zone by an older alias (Asia/Calcutta for Asia/Kolkata); compare zones by the
  // name Intl resolves them to.
  const resolvedCache = new Map();
  function resolved(zone) {
    if (!resolvedCache.has(zone)) { let r = null; try { r = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone; } catch (e) { /* not a zone */ } resolvedCache.set(zone, r); }
    return resolvedCache.get(zone);
  }
  const sameZone = (a, b) => a === b || (resolved(a) !== null && resolved(a) === resolved(b));
  const cityLabel = zone => { const c = CITIES.find(x => sameZone(x.zone, zone)); return c ? c.label : zone.split('/').pop().replace(/_/g, ' '); };

  // ---- Intl helpers -------------------------------------------------------------------------------
  const fmtCache = new Map();
  function partsIn(zone, ms) {
    let f = fmtCache.get(zone);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
      fmtCache.set(zone, f);
    }
    const o = {};
    for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
    return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: WEEKDAYS.indexOf(o.weekday.toLowerCase().slice(0, 3)) };
  }
  function validZone(zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch (e) { return false; } }
  function zoneOffset(zone, ms) { // minutes east of UTC at that instant
    const p = partsIn(zone, ms);
    return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000) / 60000);
  }
  // Wall clock time in a zone -> UTC milliseconds. `gap` is true when that wall time is skipped by a DST change.
  function wallToUtc(w, zone) {
    const guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi);
    let t = guess - zoneOffset(zone, guess) * 60000;
    const o2 = zoneOffset(zone, t);
    t = guess - o2 * 60000;
    const back = partsIn(zone, t);
    const gap = back.h !== w.h || back.mi !== w.mi || back.d !== w.d;
    return { ms: t, gap };
  }
  function wallOf(zone, ms) { return zone.fixed !== undefined ? fixedParts(zone.fixed, ms) : partsIn(zone.iana, ms); }
  function fixedParts(off, ms) {
    const d = new Date(ms + off * 60000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay() };
  }
  const dayNum = p => Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
  const fromDayNum = n => { const d = new Date(n * 86400000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay() }; };

  function offsetLabel(min) {
    if (!min) return 'UTC';
    const a = Math.abs(min), h = Math.floor(a / 60), m = a % 60;
    return `UTC${min < 0 ? '−' : '+'}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
  }
  function timeText(h, mi, hour12) {
    if (!hour12) return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
    return `${h % 12 === 0 ? 12 : h % 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const dateText = p => `${WD_NAMES[p.wd]} ${p.d} ${MON_NAMES[p.m - 1]}`;
  const fullDateText = p => `${dateText(p)} ${p.y}`;

  // ---- Settings ---------------------------------------------------------------------------------
  function sanitize(s) {
    s = s && typeof s === 'object' ? s : {};
    const out = { cities: [], hour12: typeof s.hour12 === 'boolean' ? s.hour12 : DEFAULTS.hour12 };
    const list = Array.isArray(s.cities) ? s.cities : DEFAULTS.cities;
    for (const z of list) if (typeof z === 'string' && validZone(z) && !out.cities.includes(z) && out.cities.length < MAX_CITIES) out.cities.push(z);
    return out;
  }

  // ---- Parsing ------------------------------------------------------------------------------------
  const notLower = s => s !== s.toLowerCase(); // "May", "Fri", "EST" yes; "may", "sun" no
  const ABBR_RE = new RegExp(`(?<![\\w/])(${Object.keys(ABBR).concat(['ET', 'CT', 'MT', 'PT', 'AET']).sort((a, b) => b.length - a.length).join('|')})(?![\\w/])`, 'g');
  const OFFSET_RE = /(?<![\w])(UTC|GMT)\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?(?!\d)/gi;
  const BARE_RE = /(?<![\w])(UTC|GMT)(?![\w+\-−])/gi;
  const LONG_RE = new RegExp(`\\b(${LONG.map(l => esc(l[0])).join('|')})\\b`, 'gi');
  const IANA_RE = /\b((?:America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Indian)\/[A-Z][A-Za-z_]+(?:\/[A-Z][A-Za-z_]+)?)\b/g;
  const CITY_NAMES = CITIES.map(c => [c.label, c.zone]).concat(Object.entries(CITY_ALIASES))
    .concat([['Sao Paulo', 'America/Sao_Paulo'], ['Bogota', 'America/Bogota'], ['Reykjavik', 'Atlantic/Reykjavik'], ['Kiev', 'Europe/Kyiv']]);
  const CITY_RE = new RegExp(`\\b(${CITY_NAMES.map(c => esc(c[0])).sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');

  function zoneFromAbbr(a) {
    if (ABBR[a]) return Object.assign({ fixed: ABBR[a].off, abbr: a, label: a }, ABBR[a]);
    const g = GENERIC[a];
    return { iana: g[0], label: `${g[1]} (${a})`, generic: true };
  }
  function zoneTokens(text) {
    const out = [];
    const add = (m, z) => out.push(Object.assign({ start: m.index, end: m.index + m[0].length, raw: m[0] }, z));
    for (const m of text.matchAll(OFFSET_RE)) {
      const sign = m[2] === '+' ? 1 : -1, h = +m[3], mi = m[4] ? +m[4] : 0;
      if (h > 14 || mi > 59) continue;
      const off = sign * (h * 60 + mi);
      add(m, { fixed: off, label: offsetLabel(off), offsetForm: true });
    }
    for (const m of text.matchAll(LONG_RE)) {
      const k = LONG.find(l => l[0] === m[1].toLowerCase())[1];
      add(m, k.startsWith('g:') ? Object.assign(zoneFromAbbr(k.slice(2)), { label: GENERIC[k.slice(2)][1] }) : Object.assign(zoneFromAbbr(k), { label: `${k}` }));
    }
    for (const m of text.matchAll(IANA_RE)) if (validZone(m[1])) add(m, { iana: m[1], label: m[1] });
    for (const m of text.matchAll(ABBR_RE)) add(m, zoneFromAbbr(m[1]));
    for (const m of text.matchAll(BARE_RE)) add(m, zoneFromAbbr(m[1].toUpperCase()));
    // "10 a.m. Pacific": a bare region word only counts right after a time (checked in parse).
    for (const m of text.matchAll(/\b(Eastern|Central|Mountain|Pacific)\b/g)) { const k = { Eastern: 'ET', Central: 'CT', Mountain: 'MT', Pacific: 'PT' }[m[1]]; add(m, Object.assign(zoneFromAbbr(k), { label: GENERIC[k][1], weak: true })); }
    for (const m of text.matchAll(CITY_RE)) { const z = CITY_NAMES.find(c => c[0] === m[1])[1]; if (validZone(z)) add(m, { iana: z, label: m[1], city: true }); }
    // Drop tokens inside longer ones (e.g. "GMT" inside "GMT+1", "CST" next to "China").
    out.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    const kept = [];
    for (const t of out) if (!kept.some(k => t.start < k.end && t.end > k.start)) kept.push(t);
    // "CST China" / "China Standard Time"
    for (const t of kept) if (t.abbr === 'CST' && /^\s*\(?\s*China\b/i.test(text.slice(t.end))) Object.assign(t, { fixed: 480, label: 'CST (China)', name: 'China Standard Time', region: undefined, note: undefined });
    return kept;
  }
  const MONTH_WORD = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const DATE_RES = [
    { re: /\b(\d{4})-(\d{2})-(\d{2})(?=T|\b)/g, get: m => ({ y: +m[1], m: +m[2], d: +m[3] }) },
    { re: new RegExp(`\\b${MONTH_WORD}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi'), get: m => notLower(m[1]) && ({ m: MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, d: +m[2], y: m[3] ? +m[3] : null }) },
    { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_WORD}\\.?(?:,?\\s+(\\d{4})\\b)?`, 'gi'), get: m => notLower(m[2]) && ({ m: MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, d: +m[1], y: m[3] ? +m[3] : null }) },
  ];
  const WEEKDAY_RE = /\b(Sun(?:day)?|Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?)\b\.?/gi;
  const REL_RE = /\b(today|tonight|tomorrow|yesterday)\b/gi;

  function dateTokens(text) {
    const out = [];
    for (const { re, get } of DATE_RES) for (const m of text.matchAll(re)) {
      const v = get(m);
      if (!v || v.m < 1 || v.m > 12 || v.d < 1 || v.d > 31) continue;
      if (v.y !== null && v.y !== undefined) { const t = new Date(Date.UTC(v.y, v.m - 1, v.d)); if (t.getUTCDate() !== v.d) continue; }
      if (!out.some(o => m.index < o.end && m.index + m[0].length > o.start)) out.push(Object.assign({ start: m.index, end: m.index + m[0].length, raw: m[0], kind: 'date' }, v));
    }
    for (const m of text.matchAll(WEEKDAY_RE)) {
      const full = m[1].length > 4 && /day$/i.test(m[1]);
      if (!full && !notLower(m[1])) continue; // "sun", "wed" in lower case are words
      out.push({ start: m.index, end: m.index + m[0].length, raw: m[0], kind: 'weekday', wd: WEEKDAYS.indexOf(m[1].slice(0, 3).toLowerCase()) });
    }
    for (const m of text.matchAll(REL_RE)) out.push({ start: m.index, end: m.index + m[0].length, raw: m[0], kind: 'rel', add: { today: 0, tonight: 0, tomorrow: 1, yesterday: -1 }[m[1].toLowerCase()] });
    return out.sort((a, b) => a.start - b.start);
  }

  const T = '(?:(noon|midnight)|(?<![\\d:.,$£€₹])(\\d{1,2})(?:[:h](\\d{2}))?(?::(\\d{2})(?:\\.\\d+)?)?(?!\\d)\\s*(am|pm|a\\.m\\.|p\\.m\\.|a|p)?(?![A-Ya-y]))';
  const TIME_RE = new RegExp(`${T}(?:\\s*(?:-|–|—|to|until|till|through)\\s*${T})?`, 'gi');

  function readClock(g, hasZoneAfter) {
    const [word, hs, ms, ss, ap] = g;
    if (word) return { h: word.toLowerCase() === 'noon' ? 12 : 0, mi: 0, explicit: true };
    if (hs === undefined) return null;
    let h = +hs; const mi = ms ? +ms : 0;
    const apm = ap ? ap.toLowerCase().replace(/\./g, '')[0] : null;
    if (mi > 59 || (ss && +ss > 59)) return null;
    if (apm) { if (h < 1 || h > 12) return null; h = (h % 12) + (apm === 'p' ? 12 : 0); return { h, mi, explicit: true, ap: apm }; }
    if (h > 23) return null;
    if (ms) return { h, mi, explicit: true, h24: true };
    return hasZoneAfter ? { h, mi, explicit: true, bare: true } : { h, mi, explicit: false, bare: true };
  }

  // Finds time expressions (with an optional range end) in text where zone and date words are masked.
  function timeTokens(text, zones) {
    let masked = text;
    for (const z of zones) if (z.offsetForm || z.iana) masked = masked.slice(0, z.start) + ' '.repeat(z.end - z.start) + masked.slice(z.end);
    const out = [];
    TIME_RE.lastIndex = 0;
    let m;
    while ((m = TIME_RE.exec(masked))) {
      const mEnd = m.index + m[0].replace(/\s+$/, '').length; // the \s* before am/pm may swallow trailing spaces
      const after = masked.slice(mEnd);
      const zoneNext = zones.some(z => z.start >= mEnd && /^\s*\(?\s*$/.test(text.slice(mEnd, z.start)));
      const isoZ = /^Z\b/.test(after);
      const isoOff = /^[+\-−]\d{2}:?\d{2}\b/.exec(after);
      let a = readClock(m.slice(1, 6), zoneNext || isoZ || !!isoOff);
      let b = m[6] !== undefined || m[7] !== undefined ? readClock(m.slice(6, 11), zoneNext || isoZ || !!isoOff) : null;
      if (b && a && m[5] === undefined && b.ap && !m[1]) { // "3-4 PM": start takes the end's am/pm
        const hs = +m[2];
        if (hs >= 1 && hs <= 12) { let h = (hs % 12) + (b.ap === 'p' ? 12 : 0); if (h > b.h && b.ap === 'p') h -= 12; a = { h, mi: a.mi, explicit: true, ap: b.ap }; }
      }
      if (b && a && a.bare && b.bare && !a.ap && !b.ap && b.h < a.h && b.h + 12 > a.h && b.h + 12 <= 23) b.h += 12; // "9 to 5 PT"
      if (b && !b.explicit) b = null;
      if (b && a && !a.explicit && b.explicit) a.explicit = true;
      if (!a || !a.explicit) {
        if (b === null && m[6] === undefined && m[7] === undefined) { TIME_RE.lastIndex = m.index + 1; continue; }
        TIME_RE.lastIndex = m.index + 1; continue;
      }
      if (m[6] === undefined && m[7] === undefined) b = null;
      let end = mEnd;
      let inline = null;
      if (isoZ) { inline = { fixed: 0, label: 'UTC', start: end, end: end + 1, raw: 'Z' }; end += 1; }
      else if (isoOff) {
        const s = isoOff[0], sign = s[0] === '+' ? 1 : -1, digits = s.slice(1).replace(':', '');
        const off = sign * (+digits.slice(0, 2) * 60 + +digits.slice(2));
        inline = { fixed: off, label: offsetLabel(off), start: end, end: end + s.length, raw: s, offsetForm: true }; end += s.length;
      }
      out.push({ start: m.index, end, raw: text.slice(m.index, end).trim(), a, b, inline });
      TIME_RE.lastIndex = end;
    }
    return out;
  }

  // Reads the first time in `text` and converts it. opts: { now (ms), local (IANA zone), cities, hour12 }
  function parse(text, opts = {}) {
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    const local = opts.local && validZone(opts.local) ? opts.local : 'UTC';
    let src = typeof text === 'string' ? text : '';
    const truncated = src.length > MAX_CHARS;
    if (truncated) src = src.slice(0, MAX_CHARS);
    src = src.replace(/[\u00a0\u202f\u2009]/g, ' ');
    const zones = zoneTokens(src);
    const times = timeTokens(src, zones);
    if (!times.length) return { ok: false, reason: src.trim() ? 'no-time' : 'empty', truncated };
    const t = times[0];
    const notes = [];
    // Source zone: inline (ISO Z / +05:30), else first zone token after the time, else the last one before it.
    let zone = t.inline;
    const usable = zones.filter(z => !z.weak || (z.start >= t.end && /^\s*\(?\s*$/.test(src.slice(t.end, z.start))));
    if (!zone) zone = usable.find(z => z.start >= t.end) || usable.filter(z => z.end <= t.start).pop() || null;
    let assumedZone = false;
    if (!zone) { zone = { iana: local, label: `your time (${local})` }; assumedZone = true; notes.push(`No time zone found, so it is read as your own time (${local}). Add one, for example "3 PM EST".`); }
    if (zone.note) notes.push(zone.note);
    const zref = zone.iana ? { iana: zone.iana } : { fixed: zone.fixed };
    // Date: explicit date, weekday or today/tomorrow; default today in the source zone.
    const today = wallOf(zref, now);
    const dts = dateTokens(src).filter(d => !(d.start < t.end && d.end > t.start));
    const date = dts.find(d => d.kind === 'date'), wd = dts.find(d => d.kind === 'weekday'), rel = dts.find(d => d.kind === 'rel');
    let day, assumedDate = false;
    if (date) {
      let y = date.y;
      if (!y) { // nearest such date: this year, or next/last year if that is closer
        const cand = [today.y - 1, today.y, today.y + 1].map(yy => ({ yy, n: dayNum({ y: yy, m: date.m, d: date.d }) }));
        cand.sort((p, q) => Math.abs(p.n - dayNum(today)) - Math.abs(q.n - dayNum(today)));
        y = cand[0].yy;
      }
      const n = dayNum({ y, m: date.m, d: date.d });
      if (fromDayNum(n).d !== date.d) return { ok: false, reason: 'bad-date', truncated };
      day = fromDayNum(n);
      if (wd && wd.wd !== day.wd) notes.push(`${wd.raw.replace(/\.$/, '')} does not match ${fullDateText(day)}; the date is used.`);
    } else if (rel) day = fromDayNum(dayNum(today) + rel.add);
    else if (wd) day = fromDayNum(dayNum(today) + ((wd.wd - today.wd + 7) % 7));
    else { day = fromDayNum(dayNum(today)); assumedDate = true; }
    const wallA = { y: day.y, m: day.m, d: day.d, h: t.a.h, mi: t.a.mi };
    const toUtc = w => {
      if (zone.iana) { const r = wallToUtc(w, zone.iana); return r; }
      return { ms: Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi) - zone.fixed * 60000, gap: false };
    };
    let ra = toUtc(wallA);
    if (assumedDate && ra.ms < now) { // no date given: use the next time that clock time comes round
      day = fromDayNum(dayNum(day) + 1);
      Object.assign(wallA, { y: day.y, m: day.m, d: day.d });
      ra = toUtc(wallA);
    }
    if (assumedDate) notes.push(`No date given, so the next ${timeText(t.a.h, t.a.mi, true)} ${zone.iana && assumedZone ? 'your time' : zone.label} is used.`);
    if (ra.gap) notes.push(`${timeText(t.a.h, t.a.mi, true)} does not exist on that day in ${zone.label} (clocks go forward); shown as the moment after the change.`);
    let rb = null;
    if (t.b) {
      let wb = { y: day.y, m: day.m, d: day.d, h: t.b.h, mi: t.b.mi };
      rb = toUtc(wb);
      if (rb.ms <= ra.ms) { const nd = fromDayNum(dayNum(day) + 1); wb = { y: nd.y, m: nd.m, d: nd.d, h: t.b.h, mi: t.b.mi }; rb = toUtc(wb); }
    }
    const srcOffset = zone.iana ? zoneOffset(zone.iana, ra.ms) : zone.fixed;
    // DST check: "EST" in July, "PDT" in January, "BST" in winter.
    let alt = null;
    if (zone.abbr && zone.region) {
      const real = zoneOffset(zone.region, ra.ms);
      if (real !== zone.fixed) {
        const regionName = cityLabel(zone.region);
        const realAbbr = Object.keys(ABBR).find(k => ABBR[k].region === zone.region && ABBR[k].off === real) || offsetLabel(real);
        alt = { zone: zone.region, label: regionName, abbr: realAbbr };
        notes.push(`On that date ${regionName} is on ${realAbbr} (${offsetLabel(real)}), not ${zone.abbr}. Shown as written (${offsetLabel(zone.fixed)}); the line above uses ${realAbbr}.`);
      }
    }
    if (times.length > 1) notes.push(`${times.length} times found; the first one is converted. Edit the box to convert another.`);
    if (truncated) notes.push(`Only the first ${MAX_CHARS} characters are read.`);
    const result = { ok: true, now, local, raw: t.raw, zone: { label: zone.label, name: zone.name || null, offset: srcOffset, iana: zone.iana || null, assumed: assumedZone },
      day: { y: day.y, m: day.m, d: day.d, wd: day.wd }, assumedDate, start: ra.ms, end: rb ? rb.ms : null, notes, alt: null, truncated };
    if (alt) { // the same wall time read in the region's real clock
      const r = wallToUtc(wallA, alt.zone);
      result.alt = { label: alt.label, abbr: alt.abbr, start: r.ms, end: rb ? r.ms + (rb.ms - ra.ms) : null };
    }
    return result;
  }

  function row(zone, label, startMs, endMs, refDay, hour12) {
    const p = partsIn(zone, startMs);
    const shift = dayNum(p) - dayNum(refDay);
    let time = timeText(p.h, p.mi, hour12);
    if (endMs !== null && endMs !== undefined) {
      const q = partsIn(zone, endMs);
      time += ' – ' + timeText(q.h, q.mi, hour12) + (dayNum(q) !== dayNum(p) ? ' (next day)' : '');
    }
    return { zone, label, time, date: dateText(p), shift: shift === 0 ? '' : `${shift > 0 ? '+' : '−'}${Math.abs(shift)} day${Math.abs(shift) === 1 ? '' : 's'}`, offset: offsetLabel(zoneOffset(zone, startMs)) };
  }

  // Rows to show: your time first, then the chosen cities (your own zone is not repeated).
  function convert(r, settings) {
    const s = sanitize(settings);
    const rows = [Object.assign(row(r.local, 'Your time', r.start, r.end, r.day, s.hour12), { mine: true })];
    for (const z of s.cities) if (!sameZone(z, r.local)) rows.push(row(z, cityLabel(z), r.start, r.end, r.day, s.hour12));
    const altRow = r.alt ? Object.assign(row(r.local, `Your time, if ${r.alt.label} ${r.alt.abbr} was meant`, r.alt.start, r.alt.end, r.day, s.hour12), { alt: true }) : null;
    return { rows, altRow };
  }

  function sourceText(r, hour12) {
    const w = fixedParts(r.zone.offset, r.start);
    let s = timeText(w.h, w.mi, hour12);
    if (r.end !== null) { const e = fixedParts(r.zone.offset, r.end); s += ' – ' + timeText(e.h, e.mi, hour12); }
    const zl = r.zone.assumed ? 'your time' : r.zone.label;
    return `${s} ${zl} (${offsetLabel(r.zone.offset)}), ${fullDateText(r.day)}${r.assumedDate ? ' (next)' : ''}`;
  }

  function relative(now, ms) {
    const diff = Math.round((ms - now) / 60000);
    if (Math.abs(diff) < 1) return 'That is now.';
    const a = Math.abs(diff), d = Math.floor(a / 1440), h = Math.floor((a % 1440) / 60), m = a % 60;
    const parts = [];
    if (d) parts.push(`${d} day${d === 1 ? '' : 's'}`);
    if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
    if (m && !d) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
    const t = parts.join(' ') || `${a} minutes`;
    return diff > 0 ? `That is in ${t}.` : `That was ${t} ago.`;
  }

  function summary(r, settings) {
    const s = sanitize(settings);
    const { rows, altRow } = convert(r, s);
    const lines = [sourceText(r, s.hour12)];
    for (const x of rows) lines.push(`${x.label}${x.mine ? ` (${cityLabel(r.local)})` : ''}: ${x.time}, ${x.date}${x.shift ? ` (${x.shift})` : ''}, ${x.offset}`);
    if (altRow) lines.push(`${altRow.label}: ${altRow.time}, ${altRow.date}`);
    return lines.join('\n');
  }

  const api = { MAX_CHARS, MAX_CITIES, CITIES, ABBR, DEFAULTS, sanitize, parse, convert, sourceText, relative, summary, offsetLabel, timeText, cityLabel, sameZone, zoneOffset, wallToUtc, validZone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TimeZoneCore = api;
})(typeof self !== 'undefined' ? self : this);
