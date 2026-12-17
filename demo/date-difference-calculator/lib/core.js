// Date Difference Calculator core: pure date parsing and calendar arithmetic, no DOM, no chrome.*.
// Finds the dates in a piece of text (ISO 2026-12-25, 25/12/2026, 12/25/2026, 25.12.2026, "25 Dec 2026",
// "December 25, 2026", "Fri, 25th of December", "today/tomorrow/yesterday"), then works out the weekday,
// how long until or since it (days, weeks, months, weekdays), the time between two dates, and a date plus
// or minus N days, weeks or months. Dates are plain calendar days (day numbers), so time zones and
// daylight-saving changes can never shift a result by a day. Used by the popup (browser) and by tests (Node).
(function (root) {
  'use strict';
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MAX_DATES = 10;
  const MIN_YEAR = 1000, MAX_YEAR = 9999;
  const DEFAULTS = Object.freeze({ order: 'dmy', amount: 30, unit: 'days' });
  const UNITS = ['days', 'weeks', 'months', 'years'];

  // ---------- calendar ----------
  const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysInMonth = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  // Days since 1970-01-01 in the proleptic Gregorian calendar (H. Hinnant's days_from_civil).
  function dayNum(y, m, d) {
    y -= m <= 2 ? 1 : 0;
    const era = Math.floor(y / 400), yoe = y - era * 400;
    const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function fromDayNum(n) {
    const z = n + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp + (mp < 10 ? 3 : -9);
    return make(yoe + era * 400 + (m <= 2 ? 1 : 0), m, d);
  }
  const weekdayOf = n => (((n + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
  function make(y, m, d) { const n = dayNum(y, m, d); return { y, m, d, n, wd: weekdayOf(n) }; }
  const valid = (y, m, d) => Number.isInteger(y) && y >= MIN_YEAR && y <= MAX_YEAR && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
  // Today on this device's calendar (local time), as a date object.
  function today(now) { const t = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now); return make(t.getFullYear(), t.getMonth() + 1, t.getDate()); }

  // a plus k months; the day is kept, or moved back to the month's last day (31 Jan + 1 month = 28/29 Feb).
  function addMonths(a, k) {
    const t = a.y * 12 + (a.m - 1) + k, y = Math.floor(t / 12), m = t - y * 12 + 1;
    return make(y, m, Math.min(a.d, daysInMonth(y, m)));
  }
  // Calendar difference from a to b (a <= b): whole months (as years + months), then the days left over.
  function ymd(a, b) {
    let months = (b.y - a.y) * 12 + (b.m - a.m);
    if (months > 0 && addMonths(a, months).n > b.n) months--;
    const mid = addMonths(a, months);
    return { years: Math.floor(months / 12), months: months % 12, days: b.n - mid.n, totalMonths: months };
  }
  // Monday-to-Friday days after a, up to and including b (a <= b).
  function weekdaysBetween(a, b) {
    const total = b.n - a.n; let count = Math.floor(total / 7) * 5;
    for (let i = a.n + Math.floor(total / 7) * 7 + 1; i <= b.n; i++) { const w = weekdayOf(i); if (w !== 0 && w !== 6) count++; }
    return count;
  }
  // ISO 8601 week number (weeks start on Monday; week 1 holds the year's first Thursday).
  function isoWeek(a) {
    const thu = a.n - ((a.wd + 6) % 7) + 3, ty = fromDayNum(thu).y;
    return { week: Math.floor((thu - dayNum(ty, 1, 1)) / 7) + 1, year: ty };
  }
  const dayOfYear = a => a.n - dayNum(a.y, 1, 1) + 1;

  // ---------- formatting ----------
  const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
  function fmtDate(a, order) {
    return order === 'mdy' ? `${WEEKDAYS[a.wd]}, ${MONTHS[a.m - 1]} ${a.d}, ${a.y}` : `${WEEKDAYS[a.wd]}, ${a.d} ${MONTHS[a.m - 1]} ${a.y}`;
  }
  // "Fri, 29 Jan 2027" / "Fri, Jan 29, 2027"
  const dayDate = (a, order) => `${WEEKDAYS[a.wd].slice(0, 3)}, ${shortDate(a, order)}`;
  function shortDate(a, order) {
    const mon = MONTHS[a.m - 1].slice(0, 3);
    return order === 'mdy' ? `${mon} ${a.d}, ${a.y}` : `${a.d} ${mon} ${a.y}`;
  }
  function weeksText(days) {
    const w = Math.floor(days / 7), d = days % 7;
    if (!w) return plural(d, 'day');
    return d ? `${plural(w, 'week')} ${plural(d, 'day')}` : plural(w, 'week');
  }
  function ymdText(p) {
    const parts = [];
    if (p.years) parts.push(plural(p.years, 'year'));
    if (p.months) parts.push(plural(p.months, 'month'));
    if (p.days || !parts.length) parts.push(plural(p.days, 'day'));
    return parts.join(' ');
  }
  function relText(diff) {
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    return diff > 0 ? `In ${plural(diff, 'day')}` : `${plural(-diff, 'day')} ago`;
  }

  // ---------- reading dates from text ----------
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const MONTH_RE = '(?<mon>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?(?![a-z])';
  const WD_RE = '(?:(?<wd>monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\\.?,?\\s+(?:the\\s+)?)?';
  const WD_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  const ORD = '(?:st|nd|rd|th)?';
  const PATTERNS = [
    // 2026-12-25, 2026/12/25, 2026.12.25 (optionally followed by a time, which is ignored)
    { re: new RegExp(`(?<![\\w.,/-])${WD_RE}(?<y>\\d{4})(?<sep>[-/.])(?<a>\\d{1,2})\\k<sep>(?<b>\\d{1,2})(?![\\d]|[-/.,]\\d)`, 'giu'), kind: 'iso' },
    // 25/12/2026, 12/25/2026, 25-12-26, 25.12.2026
    { re: new RegExp(`(?<![\\w.,/-])${WD_RE}(?<a>\\d{1,2})(?<sep>[-/.])(?<b>\\d{1,2})\\k<sep>(?<y>\\d{4}|\\d{2})(?![\\d]|[-/.,]\\d)`, 'giu'), kind: 'num' },
    // 25 Dec 2026, 25th of December, 25-Dec-2026, 25-Dec-26, Friday 25 December
    { re: new RegExp(`(?<![\\w.,/-])${WD_RE}(?<d>\\d{1,2})${ORD}(?:\\s+of)?[\\s-]+${MONTH_RE}(?:,?[\\s-]+(?<y>\\d{4})|-(?<y2>\\d{2}))?(?![\\d:])`, 'giu'), kind: 'dmy' },
    // December 25, 2026; Dec 25; Friday, Dec. 25th 2026
    { re: new RegExp(`(?<![\\w.,/-])${WD_RE}${MONTH_RE}\\s+(?:the\\s+)?(?<d>\\d{1,2})${ORD}(?![\\d:a-z])(?:,?\\s+(?<y>\\d{4})(?![\\d:]))?`, 'giu'), kind: 'mdy' },
    { re: /(?<![\w-])(?<word>today|tomorrow|yesterday)(?![\w-])/giu, kind: 'word' },
  ];
  const year2 = s => { const v = +s; return s.length === 2 ? (v < 70 ? 2000 + v : 1900 + v) : v; };
  const monIndex = s => MON[s.toLowerCase().slice(0, 3)];

  // Reads one regex match into { y, m, d, guessedYear, ambiguous } (or { n } for today/tomorrow), or null.
  function readMatch(kind, g, opts) {
    const order = opts.order === 'mdy' ? 'mdy' : 'dmy', now = opts.today;
    if (kind === 'iso') return { y: +g.y, m: +g.a, d: +g.b };
    if (kind === 'num') {
      if (g.sep === '.' && g.y.length === 2) return null; // 1.2.26 looks like a version number
      const a = +g.a, b = +g.b, y = year2(g.y);
      if (a > 12 && b > 12) return null;
      if (a > 12) return { y, m: b, d: a };
      if (b > 12) return { y, m: a, d: b };
      const amb = a !== b;
      return order === 'mdy' ? { y, m: a, d: b, ambiguous: amb, order } : { y, m: b, d: a, ambiguous: amb, order };
    }
    if (kind === 'dmy' || kind === 'mdy') {
      const m = monIndex(g.mon), d = +g.d, ys = g.y || (g.y2 ? String(year2(g.y2)) : '');
      // "5 may be", "3 march on": a lower-case may/march with no year is an ordinary word, not a date.
      if (!ys && /^(may|march)$/.test(g.mon)) return null;
      return ys ? { y: +ys, m, d } : { y: now.y, m, d, guessedYear: true };
    }
    if (kind === 'word') { const w = g.word.toLowerCase(); return { n: now.n + (w === 'tomorrow' ? 1 : w === 'yesterday' ? -1 : 0) }; }
    return null;
  }

  function scan(text, opts = {}) {
    const now = opts.today || today();
    const o = { order: opts.order, today: now };
    const s = String(text || '');
    const found = [];
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      for (const g of s.matchAll(p.re)) {
        const v = readMatch(p.kind, g.groups, o);
        if (!v) continue;
        let date;
        if (v.n !== undefined) date = fromDayNum(v.n);
        else { if (!valid(v.y, v.m, v.d)) continue; date = make(v.y, v.m, v.d); }
        const said = g.groups.wd ? WD_INDEX[g.groups.wd.toLowerCase().slice(0, 3)] : undefined;
        found.push(Object.assign(date, {
          text: g[0].trim(), index: g.index, end: g.index + g[0].length, kind: p.kind,
          guessedYear: !!v.guessedYear, ambiguous: !!v.ambiguous, order: v.order || null,
          saidWeekday: said === undefined ? null : said,
        }));
      }
    }
    // Earlier matches win; at the same place the longer one wins; overlapping matches are dropped.
    found.sort((a, b) => a.index - b.index || b.end - a.end);
    const items = [];
    let last = -1;
    for (const f of found) { if (f.index < last) continue; items.push(f); last = f.end; }
    // A date with no year ("Jan 31 – Feb 2, 2027") takes the year of the next date in the text that has one,
    // or the year before it if it would otherwise come after that date; with none, this year is used.
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      if (!f.guessedYear) continue;
      const next = items.slice(i + 1).find(x => !x.guessedYear && x.kind !== 'word');
      if (!next) continue;
      let y = next.y;
      if (valid(y, f.m, f.d) && dayNum(y, f.m, f.d) > next.n) y--;
      if (!valid(y, f.m, f.d)) continue;
      items[i] = Object.assign({}, f, make(y, f.m, f.d), { yearFrom: next.text });
    }
    return { items: items.slice(0, MAX_DATES), more: items.length > MAX_DATES };
  }

  function analyze(text, opts = {}) {
    const s = String(text || '');
    if (!s.trim()) return { ok: false, reason: 'empty', dates: [], notes: [] };
    const now = opts.today || today();
    const sc = scan(s, Object.assign({}, opts, { today: now }));
    if (!sc.items.length) return { ok: false, reason: 'none', dates: [], notes: [] };
    return { ok: true, dates: sc.items, baseIndex: 0, notes: notesFor(sc, opts.order), more: sc.more };
  }

  function notesFor(sc, order) {
    const notes = [];
    for (const d of sc.items) {
      if (d.guessedYear) notes.push(d.yearFrom ? `No year given for "${d.text}", so ${d.y} is used (from "${d.yearFrom}").` : `No year given for "${d.text}", so ${d.y} is used.`);
      if (d.ambiguous) notes.push(`"${d.text}" read as ${d.d} ${MONTHS[d.m - 1]} ${d.y}, ${d.order === 'mdy' ? 'month' : 'day'} first (setting below).`);
      if (d.saidWeekday !== null && d.saidWeekday !== d.wd) notes.push(`The text says ${WEEKDAYS[d.saidWeekday]}, but ${shortDate(d, order)} is a ${WEEKDAYS[d.wd]}.`);
    }
    if (sc.more) notes.push(`Only the first ${MAX_DATES} dates are listed.`);
    return notes;
  }

  // The first date in a short box (the "Compare with" box), or null.
  function readOne(str, opts = {}) { const sc = scan(str, opts); return sc.items[0] || null; }
  // The date to compare with: the next date after the one in use, or the one before it.
  function otherFor(r, i) {
    if (!r || !r.ok || r.dates.length < 2) return null;
    return r.dates[i + 1] || r.dates[i - 1] || null;
  }

  // Everything about the gap between two dates, a and b in any order.
  function between(a, b) {
    const [lo, hi] = a.n <= b.n ? [a, b] : [b, a];
    const days = hi.n - lo.n;
    return { days, sign: Math.sign(b.n - a.n), weeks: weeksText(days), ymd: ymd(lo, hi), weekdays: weekdaysBetween(lo, hi) };
  }

  // a plus amount units (amount may be negative). Returns a date or null if out of range.
  function add(a, amount, unit) {
    if (!Number.isInteger(amount)) return null;
    let r;
    if (unit === 'weeks') r = fromDayNum(a.n + amount * 7);
    else if (unit === 'months') r = addMonths(a, amount);
    else if (unit === 'years') r = addMonths(a, amount * 12);
    else r = fromDayNum(a.n + amount);
    return r.y >= MIN_YEAR && r.y <= MAX_YEAR ? r : null;
  }

  function readAmount(str) {
    const s = String(str === undefined || str === null ? '' : str).trim().replace(/[,\s]/g, '');
    if (!/^\d{1,7}$/.test(s)) return null;
    return +s;
  }

  // Builds the three result cards shown in the popup.
  // opts: { today, to (date or null), toText (what was typed), amount (number|null), unit, order }
  function calculate(base, opts = {}) {
    const order = opts.order === 'mdy' ? 'mdy' : 'dmy';
    const now = opts.today || today();
    const sections = [];
    // 1) This date, measured from today
    const diff = base.n - now.n, rows = [];
    const t = between(now, base);
    const wk = isoWeek(base);
    rows.push({ label: 'From today', value: relText(diff), also: `${diff ? weeksText(t.days) + ' · ' : ''}today is ${shortDate(now, order)}` });
    if (t.ymd.totalMonths) rows.push({ label: 'As months', value: ymdText(t.ymd) });
    if (diff !== 0) rows.push({ label: 'Weekdays (Mon–Fri)', value: t.weekdays.toLocaleString('en-US') });
    rows.push({ label: 'ISO week', value: `Week ${wk.week}${wk.year !== base.y ? ' of ' + wk.year : ''} · day ${dayOfYear(base)}` });
    sections.push({ id: 'today', title: fmtDate(base, order), rows });
    // 2) Between this date and another one
    const bt = { id: 'between', rows: [], hint: '' };
    if (opts.to) {
      const b = between(base, opts.to);
      const later = b.sign > 0 ? opts.to : base;
      bt.rows.push({ label: `${shortDate(base, order)} to ${shortDate(opts.to, order)}`, value: plural(b.days, 'day'),
        also: b.days === 0 ? 'the same date' : `${b.days >= 7 ? b.weeks + ' · ' : ''}${plural(b.days + 1, 'day')} counting both dates` });
      if (b.ymd.totalMonths) bt.rows.push({ label: 'As months', value: ymdText(b.ymd) });
      if (b.days) bt.rows.push({ label: 'Weekdays (Mon–Fri)', value: b.weekdays.toLocaleString('en-US') });
    } else bt.hint = opts.toText && String(opts.toText).trim() ? 'No date found in this box. Try "1 Jan 2027" or "2027-01-01".' : 'Type another date to see the time between them.';
    sections.push(bt);
    // 3) Add or subtract
    const ad = { id: 'add', rows: [], hint: '' };
    const unit = UNITS.includes(opts.unit) ? opts.unit : 'days';
    const amt = opts.amount;
    if (Number.isInteger(amt) && amt >= 0) {
      const one = unit.slice(0, -1);
      for (const sign of [1, -1]) {
        const r = add(base, sign * amt, unit);
        const label = `${sign > 0 ? '+' : '−'} ${plural(amt, one)}`;
        if (r) ad.rows.push({ label, value: dayDate(r, order), also: relText(r.n - now.n).replace(/^[A-Z]/, c => c.toLowerCase()) });
        else ad.rows.push({ label, value: 'out of range', also: `only years ${MIN_YEAR}–${MAX_YEAR}` });
      }
      if (unit === 'months' || unit === 'years') ad.hint = base.d > 28 ? 'If that month is shorter, the last day of the month is used.' : '';
    } else ad.hint = 'Type a whole number, like 30.';
    sections.push(ad);
    return sections;
  }

  // Plain text for the clipboard: one line per result.
  function summary(sections) {
    const out = [];
    for (const s of sections) {
      if (s.title) out.push(s.title);
      for (const r of s.rows) out.push(`${r.label}: ${r.value}${r.also ? ` (${r.also})` : ''}`);
    }
    return out.join('\n');
  }

  function sanitize(s) {
    const o = Object.assign({}, DEFAULTS);
    if (s && typeof s === 'object') {
      if (s.order === 'dmy' || s.order === 'mdy') o.order = s.order;
      if (Number.isInteger(s.amount) && s.amount >= 0 && s.amount <= 9999999) o.amount = s.amount;
      if (UNITS.includes(s.unit)) o.unit = s.unit;
    }
    return o;
  }

  const api = {
    MONTHS, WEEKDAYS, DEFAULTS, UNITS, MAX_DATES,
    isLeap, daysInMonth, dayNum, fromDayNum, make, valid, today, addMonths, ymd, weekdaysBetween, isoWeek, dayOfYear,
    plural, fmtDate, shortDate, dayDate, weeksText, ymdText, relText,
    scan, analyze, readOne, otherFor, between, add, readAmount, calculate, summary, sanitize,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DateCore = api;
})(typeof self !== 'undefined' ? self : this);
