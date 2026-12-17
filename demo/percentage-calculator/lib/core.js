// Percentage Calculator core (pure, no DOM, no chrome.*): finds the amounts and percentages in a piece of
// text ("Was ₹1,999, now ₹1,499 (25% off)"), then works out X% of an amount, the amount plus or minus X%,
// the % change to another number, and an amount with GST/VAT added or taken out. Money is worked out in
// whole paise/cents so the parts always add up. Loaded by the popup (<script>) and by Node tests (require).
(function (root) {
  'use strict';
  const MAX_TEXT = 2000;
  const MAX_NUMBERS = 20;
  const MAX_VALUE = 1e15;
  const TAX_NAMES = ['GST', 'VAT', 'Sales tax'];
  const DEFAULTS = { percent: 10, rate: 18, taxName: 'GST' };

  // Currency markers before or after the number -> [symbol shown, code]
  const CUR = {
    '₹': ['₹', 'INR'], 'rs': ['₹', 'INR'], 'rs.': ['₹', 'INR'], 'inr': ['₹', 'INR'], 'rupees': ['₹', 'INR'], 'rupee': ['₹', 'INR'],
    '$': ['$', 'USD'], 'us$': ['$', 'USD'], 'usd': ['$', 'USD'], 'dollars': ['$', 'USD'],
    '€': ['€', 'EUR'], 'eur': ['€', 'EUR'], 'euros': ['€', 'EUR'],
    '£': ['£', 'GBP'], 'gbp': ['£', 'GBP'],
    '¥': ['¥', 'JPY'], 'aed': ['AED ', 'AED'],
  };
  const MULT = { k: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, l: 1e5, crore: 1e7, crores: 1e7, cr: 1e7, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9 };
  const NEEDS_CUR = { l: true, m: true }; // "5L" or "5M" alone could be litres or metres

  const PRE = String.raw`(?<pre>₹|Rs\.?|INR|US\$|\$|USD|€|EUR|£|GBP|¥|AED)`;
  const POST = String.raw`(?<post>€|₹|INR|USD|EUR|GBP|AED|rupees?|dollars|euros)`;
  const NUM = String.raw`(?<num>\d[\d,.\u00a0\u202f']*\d|\d)`;
  const MUL = String.raw`(?<mul>k|K|lakhs?|lacs?|L|crores?|cr|Cr|million|mn|M|billion|bn)`;
  const PCT = String.raw`(?<pct>\s?%|\s?per\s?cent\b|\s?percent\b)`;
  const RE = new RegExp(String.raw`(?<![\p{L}\d.,:/'])(?<!\d-)(?:${PRE}\s?)?(?<sign>[-−+])?(?:${PRE.replace('pre', 'pre2')}\s?)?${NUM}(?:\s?${MUL})?${PCT}?(?:\s?${POST})?(?![\p{L}\d]|[:/]\d|-\d|[.,]\d)`, 'gu');

  // "1,23,456.78" / "1,234,567" / "1.234,56" / "2,5" / "1 234,5" -> { value, decimals, indian, euro } or null
  function readDigits(s) {
    s = s.replace(/[\u00a0\u202f']/g, ' ');
    const spaced = s.includes(' ');
    if (spaced) {
      if (!/^\d{1,3}( \d{3})+([.,]\d+)?$/.test(s)) return null;
      const euro = /,\d+$/.test(s);
      s = s.replace(/ /g, '');
      if (euro) s = s.replace(',', '.');
      return finish(s, euro, false);
    }
    const dots = (s.match(/\./g) || []).length, commas = (s.match(/,/g) || []).length;
    if (dots && commas) {
      const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
      const grp = dec === '.' ? ',' : '.';
      const [intPart, frac] = [s.slice(0, s.lastIndexOf(dec)), s.slice(s.lastIndexOf(dec) + 1)];
      if (intPart.includes(dec) || !groupsOk(intPart, grp)) return null;
      return finish(intPart.split(grp).join('') + '.' + frac, dec === ',', grp === ',' && indianGroups(intPart));
    }
    if (commas) {
      if (commas === 1 && !/,\d{3}$/.test(s)) { // decimal comma: "2,5", "12,50"
        if (!/^\d+,\d{1,2}$/.test(s)) return null;
        return finish(s.replace(',', '.'), true, false);
      }
      if (!groupsOk(s, ',')) return null;
      return finish(s.replace(/,/g, ''), false, indianGroups(s));
    }
    if (dots > 1) { // "1.234.567"
      if (!groupsOk(s, '.')) return null;
      return finish(s.replace(/\./g, ''), true, false);
    }
    return finish(s, false, false);
  }
  function groupsOk(s, g) {
    const parts = s.split(g);
    if (parts.length === 1) return /^\d+$/.test(s);
    if (!/^\d{1,3}$/.test(parts[0]) || parts.some(p => !/^\d+$/.test(p))) return false;
    if (parts[parts.length - 1].length !== 3) return false;
    const mid = parts.slice(1, -1);
    return mid.every(p => p.length === 3) || (g === ',' && mid.every(p => p.length === 2) && parts[0].length <= 2);
  }
  const indianGroups = s => /^\d{1,2}(,\d{2})+,\d{3}$/.test(s);
  function finish(plain, euro, indian) {
    const value = Number(plain);
    if (!Number.isFinite(value)) return null;
    const decimals = plain.includes('.') ? plain.split('.')[1].length : 0;
    return { value, decimals, euro, indian };
  }

  // Every amount and percentage in the text, in order (up to 20).
  function scan(text) {
    const out = [];
    let more = false;
    if (typeof text !== 'string') return { items: out, more };
    const t = text.slice(0, MAX_TEXT).replace(/[^\S\u00a0\u202f]+/g, ' ');
    for (const m of t.matchAll(RE)) {
      const g = m.groups;
      const d = readDigits(g.num);
      if (!d) continue;
      const curKey = (g.pre || g.pre2 || g.post || '').toLowerCase();
      const cur = CUR[curKey] ? { sym: CUR[curKey][0], code: CUR[curKey][1] } : null;
      let value = d.value;
      if (g.mul) {
        const k = g.mul.toLowerCase();
        if (NEEDS_CUR[k] && !cur) continue;
        value *= MULT[k];
      }
      if (g.sign === '-' || g.sign === '−') value = -value;
      if (Math.abs(value) > MAX_VALUE) continue;
      const pct = !!g.pct;
      if (pct && cur) continue; // "₹5%" is not something people write
      if (out.length === MAX_NUMBERS) { more = true; break; }
      out.push({
        raw: m[0].trim(), value: round(value, 10), kind: pct ? 'percent' : 'amount', cur,
        style: { cur: cur ? cur.sym : '', indian: d.indian || (!!cur && cur.code === 'INR'), euro: d.euro, decimals: g.mul ? 0 : d.decimals, money: !!cur },
      });
    }
    return { items: out, more };
  }

  // Reads one number typed into a small box ("18", "18%", "₹1,999", "12,5"); null if there isn't exactly one.
  function readOne(s) {
    if (typeof s !== 'string' || !s.trim()) return null;
    const r = scan(s.trim());
    if (r.items.length !== 1) return null;
    const x = r.items[0];
    const rest = s.trim().replace(x.raw, '').trim();
    return rest ? null : x;
  }

  // Sign-symmetric rounding that is not fooled by binary fractions (1.005 -> 1.01).
  function round(x, d) {
    const f = Math.pow(10, d);
    const y = Number((Math.abs(x) * f).toPrecision(14));
    return Math.sign(x) * Math.round(y) / f || 0;
  }
  const toCents = x => Math.sign(x) * Math.round(Number((Math.abs(x) * 100).toPrecision(15)));

  function group(intStr, indian, sep) {
    if (intStr.length <= 3) return intStr;
    if (!indian) return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    const last = intStr.slice(-3), head = intStr.slice(0, -3);
    return head.replace(/\B(?=(\d{2})+(?!\d))/g, sep) + sep + last;
  }
  // Formats a number in the style it was written in (₹ and Indian lakh grouping, decimal comma, etc).
  function fmt(x, style = {}, { pct = false, places } = {}) {
    if (!Number.isFinite(x)) return '–';
    let s;
    if (style.money && !pct) {
      const c = toCents(x);
      s = Math.abs(c) % 100 === 0 ? String(Math.abs(c) / 100) : (Math.abs(c) / 100).toFixed(2);
    } else {
      const d = places !== undefined ? places : Math.min(Math.max(4, style.decimals || 0), 6);
      let r = round(Math.abs(x), d);
      if (x !== 0 && Math.abs(x) < 0.01) s = Number(Math.abs(x).toPrecision(3)).toString();
      else s = String(r);
      if (/e/.test(s)) s = Math.abs(x).toFixed(8).replace(/0+$/, '');
    }
    let [i, f] = s.split('.');
    const dec = style.euro ? ',' : '.', sep = style.euro ? '.' : ',';
    i = group(i, style.indian, sep);
    const body = f ? i + dec + f : i;
    const neg = x < 0 && body.replace(/[^1-9]/g, '') ? '-' : '';
    return pct ? neg + body + '%' : neg + (style.money && !pct ? style.cur : '') + body;
  }
  const signed = (x, style, opts) => (x > 0 ? '+' : '') + fmt(x, style, opts);

  function sanitize(s) {
    const o = Object.assign({}, DEFAULTS);
    if (s && typeof s === 'object') {
      if (Number.isFinite(s.percent) && s.percent !== 0 && Math.abs(s.percent) <= 1e6) o.percent = s.percent;
      if (Number.isFinite(s.rate) && s.rate > 0 && s.rate <= 100) o.rate = s.rate;
      if (TAX_NAMES.includes(s.taxName)) o.taxName = s.taxName;
    }
    return o;
  }

  // Reads the text: the amount to work with (the first one with a currency mark, else the first number),
  // a percentage written in the text (for "X% of"), and a second amount (for "% change").
  function analyze(text) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty', items: [], notes: [] };
    const { items, more } = scan(text);
    const amounts = items.filter(x => x.kind === 'amount');
    const percents = items.filter(x => x.kind === 'percent');
    if (!amounts.length) return { ok: false, reason: percents.length ? 'percentOnly' : 'none', items, percent: percents[0] || null, notes: [] };
    const baseIndex = Math.max(0, amounts.findIndex(x => x.cur));
    const notes = [];
    if (more) notes.push(`Only the first ${MAX_NUMBERS} numbers are listed.`);
    if (text.length > MAX_TEXT) notes.push(`Only the first ${MAX_TEXT.toLocaleString('en-US')} characters are read.`);
    return { ok: true, items, amounts, baseIndex, percent: percents[0] || null, notes };
  }
  // The other amount for "% change": the next amount after the base, else the one before it.
  function otherFor(r, i) {
    if (!r || !r.ok) return null;
    return r.amounts[i + 1] || r.amounts[i - 1] || null;
  }

  // X% of the amount, and the amount plus/minus X%. part is rounded the way it is shown, so the lines add up.
  function percentOf(base, p) {
    const money = base.style.money;
    let part = base.value * p / 100;
    if (money) part = toCents(part) / 100; else part = round(part, 10);
    return { part, plus: round(base.value + part, 10), minus: round(base.value - part, 10) };
  }
  // % change from a to b; b as a % of a.
  function change(a, b) {
    const diff = round(b - a, 10);
    if (a === 0) return { diff, pct: null, ratio: null };
    return { diff, pct: round((b - a) / Math.abs(a) * 100, 10), ratio: round(b / a * 100, 10) };
  }
  // Adds tax to a price, or takes it out of a price that includes it. Worked out in whole cents/paise.
  function tax(amount, rate) {
    const c = toCents(amount);
    const addTax = Math.round(Number((c * rate / 100).toPrecision(15)));
    const net = Math.round(Number((c / (1 + rate / 100)).toPrecision(15)));
    const split = t => { const a = Math.round(t / 2); return [a / 100, (t - a) / 100]; };
    return {
      add: { net: c / 100, tax: addTax / 100, gross: (c + addTax) / 100, halves: split(addTax) },
      remove: { net: net / 100, tax: (c - net) / 100, gross: c / 100, halves: split(c - net) },
    };
  }

  // Builds the three sections the popup shows. opts: { percent, to (item|null), rate, taxName }
  function calculate(base, opts) {
    const st = base.style;
    const money = Object.assign({}, st, { money: true, cur: st.cur });
    const B = fmt(base.value, st);
    const P = x => fmt(x, st, { pct: true, places: 4 }); // a rate as typed (8.875%)
    const P2 = x => fmt(x, st, { pct: true, places: 2 }); // a worked-out %
    const sections = [];
    // 1) X% of
    const p = opts.percent;
    if (Number.isFinite(p)) {
      const r = percentOf(base, p);
      sections.push({ id: 'of', rows: [
        { label: `${P(p)} of ${B}`, value: fmt(r.part, st) },
        { label: `${B} + ${P(p)}`, value: fmt(r.plus, st) },
        { label: `${B} - ${P(p)}`, value: fmt(r.minus, st) },
      ] });
    } else sections.push({ id: 'of', rows: [], hint: 'Type a percentage, like 15.' });
    // 2) % change to another number
    const to = opts.to;
    if (to) {
      const tst = Object.assign({}, st, { money: st.money || to.style.money, cur: st.cur || to.style.cur });
      const T = fmt(to.value, tst);
      const c = change(base.value, to.value);
      const rows = [];
      if (c.pct === null) rows.push({ label: `${B} to ${T}`, value: 'no % change from 0', also: `difference ${signed(c.diff, tst)}` });
      else {
        rows.push({ label: `${B} to ${T}`, value: signed(c.pct, st, { pct: true, places: 2 }), also: `${c.diff < 0 ? 'down' : c.diff > 0 ? 'up' : 'no change'}${c.diff ? ' ' + fmt(Math.abs(c.diff), tst) : ''}` });
        rows.push({ label: `${T} is`, value: `${P2(c.ratio)} of ${B}` });
      }
      sections.push({ id: 'change', rows });
    } else sections.push({ id: 'change', rows: [], hint: 'Type another number to see the % change.' });
    // 3) GST / VAT
    const rate = opts.rate, name = opts.taxName || 'GST';
    if (Number.isFinite(rate) && rate > 0 && rate <= 100) {
      const t = tax(base.value, rate);
      const R = P(rate), M = x => fmt(x, money);
      const split = h => name === 'GST' ? `; CGST ${M(h[0])} + SGST ${M(h[1])}` : '';
      sections.push({ id: 'tax', rows: [
        { label: `Add ${R} ${name}`, value: M(t.add.gross), also: `${M(t.add.net)} + ${M(t.add.tax)} ${name}${split(t.add.halves)}` },
        { label: `Take out ${R} ${name}`, value: M(t.remove.net), also: `${M(t.remove.gross)} includes ${M(t.remove.tax)} ${name}${split(t.remove.halves)}` },
      ] });
    } else sections.push({ id: 'tax', rows: [], hint: 'Type a tax rate between 0 and 100.' });
    return sections;
  }

  // Plain text for the clipboard: one line per result.
  function summary(sections) {
    const lines = [];
    for (const s of sections || []) for (const r of s.rows) {
      if (s.id === 'change' && r.label.endsWith(' is')) lines.push(`${r.label} ${r.value}`);
      else if (s.id === 'change') lines.push(`${r.label}: ${r.value} (${r.also})`);
      else lines.push(`${r.label} = ${r.value}${r.also ? ' (' + r.also + ')' : ''}`);
    }
    return lines.join('\n');
  }

  const api = { MAX_TEXT, MAX_NUMBERS, TAX_NAMES, DEFAULTS, scan, readOne, readDigits, round, fmt, sanitize, analyze, otherFor, percentOf, change, tax, calculate, summary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PctCore = api;
})(typeof self !== 'undefined' ? self : this);
