// Unit Converter core (pure, no DOM, no chrome.*): finds measurements in a piece of text, such as
// "5 ft 11 in", "180 lb", "25 °C", "2–3 cups" or "60 x 120 cm", and converts each one to the other
// system (metric <-> US/imperial), picking a sensible unit for the size. Used by the popup and by tests.
'use strict';
(function (root) {
  const MAX_ITEMS = 20;
  // Units. f = size in the base unit (m, kg, L, m², m/s); temperature uses t instead. sys: metric | imp | other.
  const U = {
    mm: { dim: 'length', f: 0.001, sys: 'metric', sym: 'mm' },
    cm: { dim: 'length', f: 0.01, sys: 'metric', sym: 'cm' },
    m: { dim: 'length', f: 1, sys: 'metric', sym: 'm' },
    km: { dim: 'length', f: 1000, sys: 'metric', sym: 'km' },
    in: { dim: 'length', f: 0.0254, sys: 'imp', sym: 'in' },
    ft: { dim: 'length', f: 0.3048, sys: 'imp', sym: 'ft' },
    yd: { dim: 'length', f: 0.9144, sys: 'imp', sym: 'yd' },
    mi: { dim: 'length', f: 1609.344, sys: 'imp', sym: 'mi' },
    mg: { dim: 'weight', f: 1e-6, sys: 'metric', sym: 'mg' },
    g: { dim: 'weight', f: 0.001, sys: 'metric', sym: 'g' },
    kg: { dim: 'weight', f: 1, sys: 'metric', sym: 'kg' },
    oz: { dim: 'weight', f: 0.028349523125, sys: 'imp', sym: 'oz' },
    lb: { dim: 'weight', f: 0.45359237, sys: 'imp', sym: 'lb' },
    st: { dim: 'weight', f: 6.35029318, sys: 'imp', sym: 'st' },
    ml: { dim: 'volume', f: 0.001, sys: 'metric', sym: 'ml' },
    cl: { dim: 'volume', f: 0.01, sys: 'metric', sym: 'cl' },
    dl: { dim: 'volume', f: 0.1, sys: 'metric', sym: 'dl' },
    l: { dim: 'volume', f: 1, sys: 'metric', sym: 'L' },
    // Kitchen and liquid measures: "us" and "uk" sizes. Plain "cup", "pint" etc. follow the setting.
    tsp: { dim: 'volume', us: 0.00492892159375, uk: 0.005, sys: 'imp', sym: 'tsp' },
    tbsp: { dim: 'volume', us: 0.01478676478125, uk: 0.015, sys: 'imp', sym: 'tbsp' },
    floz: { dim: 'volume', us: 0.0295735295625, uk: 0.0284130625, sys: 'imp', sym: 'fl oz' },
    cup: { dim: 'volume', us: 0.2365882365, uk: 0.25, sys: 'imp', sym: 'cup', plural: 'cups' },
    pt: { dim: 'volume', us: 0.473176473, uk: 0.56826125, sys: 'imp', sym: 'pt' },
    qt: { dim: 'volume', us: 0.946352946, uk: 1.1365225, sys: 'imp', sym: 'qt' },
    gal: { dim: 'volume', us: 3.785411784, uk: 4.54609, sys: 'imp', sym: 'gal' },
    cm2: { dim: 'area', f: 1e-4, sys: 'metric', sym: 'cm²' },
    m2: { dim: 'area', f: 1, sys: 'metric', sym: 'm²' },
    ha: { dim: 'area', f: 1e4, sys: 'metric', sym: 'ha' },
    km2: { dim: 'area', f: 1e6, sys: 'metric', sym: 'km²' },
    in2: { dim: 'area', f: 0.00064516, sys: 'imp', sym: 'sq in' },
    ft2: { dim: 'area', f: 0.09290304, sys: 'imp', sym: 'sq ft' },
    yd2: { dim: 'area', f: 0.83612736, sys: 'imp', sym: 'sq yd' },
    acre: { dim: 'area', f: 4046.8564224, sys: 'imp', sym: 'acre', plural: 'acres' },
    mi2: { dim: 'area', f: 2589988.110336, sys: 'imp', sym: 'sq mi' },
    kmh: { dim: 'speed', f: 1 / 3.6, sys: 'metric', sym: 'km/h' },
    mps: { dim: 'speed', f: 1, sys: 'metric', sym: 'm/s' },
    mph: { dim: 'speed', f: 0.44704, sys: 'imp', sym: 'mph' },
    kn: { dim: 'speed', f: 0.514444444, sys: 'other', sym: 'knots', single: 'knot' },
    c: { dim: 'temperature', sys: 'metric', sym: '°C' },
    f: { dim: 'temperature', sys: 'imp', sym: '°F' },
    k: { dim: 'temperature', sys: 'other', sym: 'K' },
  };
  const DIM_LABEL = { length: 'Length', weight: 'Weight', volume: 'Volume', area: 'Area', speed: 'Speed', temperature: 'Temperature' };

  // Written forms -> unit id. "us "/"uk "/"imperial " prefixes pin the measure size. Matching ignores case,
  // except the one-letter units, which must be written exactly as listed in CASED.
  const ALIASES = [];
  const add = (id, list, size) => { for (const a of list) ALIASES.push({ a, id, size }); };
  add('mm', ['mm', 'millimetre', 'millimetres', 'millimeter', 'millimeters']);
  add('cm', ['cm', 'cms', 'centimetre', 'centimetres', 'centimeter', 'centimeters']);
  add('m', ['m', 'metre', 'metres', 'meter', 'meters', 'mtr', 'mtrs']);
  add('km', ['km', 'kms', 'kilometre', 'kilometres', 'kilometer', 'kilometers']);
  add('in', ['in', 'in.', 'inch', 'inches', '"', '″', '”']);
  add('ft', ['ft', 'ft.', 'foot', 'feet', "'", '′', '’']);
  add('yd', ['yd', 'yds', 'yard', 'yards']);
  add('mi', ['mi', 'mile', 'miles']);
  add('mg', ['mg', 'milligram', 'milligrams']);
  add('g', ['g', 'gm', 'gms', 'gr', 'gram', 'grams', 'gramme', 'grammes']);
  add('kg', ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes']);
  add('oz', ['oz', 'oz.', 'ounce', 'ounces']);
  add('lb', ['lb', 'lbs', 'lb.', 'lbs.', 'pound', 'pounds']);
  add('st', ['st', 'stone', 'stones']);
  add('ml', ['ml', 'mls', 'millilitre', 'millilitres', 'milliliter', 'milliliters']);
  add('cl', ['cl', 'centilitre', 'centilitres', 'centiliter', 'centiliters']);
  add('dl', ['dl', 'decilitre', 'decilitres', 'deciliter', 'deciliters']);
  add('l', ['l', 'L', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters']);
  add('tsp', ['tsp', 'tsp.', 'tsps', 'teaspoon', 'teaspoons']);
  add('tbsp', ['tbsp', 'tbsp.', 'tbsps', 'tbs', 'tablespoon', 'tablespoons']);
  for (const [pre, size] of [['', null], ['us ', 'us'], ['uk ', 'uk'], ['imperial ', 'uk'], ['imp. ', 'uk']]) {
    add('floz', ['fl oz', 'fl. oz.', 'fl. oz', 'fl.oz.', 'fl.oz', 'floz', 'fluid ounce', 'fluid ounces'].map(a => pre + a), size);
    add('pt', ['pint', 'pints', 'pt'].map(a => pre + a), size);
    add('qt', ['quart', 'quarts', 'qt', 'qts'].map(a => pre + a), size);
    add('gal', ['gallon', 'gallons', 'gal', 'gals'].map(a => pre + a), size);
    add('cup', ['cup', 'cups'].map(a => pre + a), size === 'uk' ? 'uk' : size);
  }
  add('cup', ['metric cup', 'metric cups'], 'uk');
  add('cm2', ['cm²', 'cm2', 'sq cm', 'sq. cm', 'square centimetre', 'square centimetres', 'square centimeter', 'square centimeters']);
  add('m2', ['m²', 'm2', 'sq m', 'sq. m', 'sqm', 'square metre', 'square metres', 'square meter', 'square meters']);
  add('ha', ['ha', 'hectare', 'hectares']);
  add('km2', ['km²', 'km2', 'sq km', 'sq. km', 'square kilometre', 'square kilometres', 'square kilometer', 'square kilometers']);
  add('in2', ['in²', 'sq in', 'sq. in', 'sq. in.', 'square inch', 'square inches']);
  add('ft2', ['ft²', 'sq ft', 'sq. ft', 'sq. ft.', 'sqft', 'sq.ft', 'sq.ft.', 'square foot', 'square feet']);
  add('yd2', ['yd²', 'sq yd', 'sq. yd', 'square yard', 'square yards']);
  add('acre', ['acre', 'acres', 'ac']);
  add('mi2', ['mi²', 'sq mi', 'sq. mi', 'square mile', 'square miles']);
  add('kmh', ['km/h', 'kmh', 'km/hr', 'kph', 'kmph', 'km per hour', 'kilometres per hour', 'kilometers per hour', 'kilometres an hour', 'kilometers an hour']);
  add('mps', ['m/s', 'metres per second', 'meters per second']);
  add('mph', ['mph', 'mi/h', 'miles per hour', 'miles an hour']);
  add('kn', ['knot', 'knots', 'kn', 'kts']);
  add('c', ['°c', '° c', 'ºc', '℃', 'degrees c', 'degree c', 'deg c', 'degrees celsius', 'degree celsius', 'celsius', 'degrees centigrade', 'centigrade', 'C']);
  add('f', ['°f', '° f', 'ºf', '℉', 'degrees f', 'degree f', 'deg f', 'degrees fahrenheit', 'degree fahrenheit', 'fahrenheit', 'F']);
  add('k', ['kelvin', 'kelvins', 'K']);
  // Must be written exactly like this (case matters): metres vs "M" (million), grams vs "G" (5G), °C/°F/K as letters.
  const CASED = new Set(['m', 'g', 'gr', 'l', 'L', 'C', 'F', 'K', 'st', 'in', 'ac', 'kn', 'ha', 'mi', 'pt', 'gal']);
  const ALIAS_BY = new Map();
  for (const x of ALIASES) { const k = CASED.has(x.a) ? x.a : x.a.toLowerCase(); if (!ALIAS_BY.has(k)) ALIAS_BY.set(k, x); }
  const esc = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, '\\s*');
  const UNIT_RE = [...new Set(ALIASES.map(x => x.a.toLowerCase()))].sort((a, b) => b.length - a.length).map(esc).join('|');

  const FRAC = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 };
  const FR = Object.keys(FRAC).join('');
  const FRAC_RE = new RegExp(`[/${FR}]`, 'u');
  const NUM = `-?(?:\\d+[ \\t]+\\d+\\/\\d+|\\d+\\/\\d+|\\d*[ \\t]?[${FR}]|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?|\\.\\d+)`;
  const NOT_BEFORE = '(?<![\\w.,/$£€₹¥-])';
  const UNIT_END = '(?![a-z0-9²])';
  const SEP_RANGE = '\\s*(?:–|—|-|\\bto\\b)\\s*';
  const SEP_DIM = '\\s*(?:x|×|\\*|\\bby\\b)\\s*';
  const GAP = '(?:\\s*|-)';
  const RX = {
    ftin: new RegExp(`${NOT_BEFORE}(\\d+)\\s*(?:ft\\.?|feet|foot|'|′|’)\\s*,?\\s*(?:and\\s+)?(\\d+(?:\\.\\d+)?|\\d*[ \\t]?[${FR}])\\s*(inches|inch|in\\.?|"|″|”)?${UNIT_END}`, 'giu'),
    lboz: new RegExp(`${NOT_BEFORE}(\\d+)\\s*(?:lbs?\\.?|pounds?)\\s*,?\\s*(?:and\\s+)?(\\d+(?:\\.\\d+)?)\\s*(?:oz\\.?|ounces?)${UNIT_END}`, 'giu'),
    stlb: new RegExp(`${NOT_BEFORE}(\\d+)\\s*(?:st|stones?)\\s*,?\\s*(?:and\\s+)?(\\d+(?:\\.\\d+)?)\\s*(?:lbs?\\.?|pounds?)?${UNIT_END}`, 'giu'),
    dims: new RegExp(`${NOT_BEFORE}(${NUM})${SEP_DIM}(${NUM})(?:${SEP_DIM}(${NUM}))?${GAP}(${UNIT_RE})${UNIT_END}`, 'giu'),
    range: new RegExp(`${NOT_BEFORE}(${NUM})${SEP_RANGE}(${NUM})${GAP}(${UNIT_RE})${UNIT_END}`, 'giu'),
    single: new RegExp(`${NOT_BEFORE}(${NUM})${GAP}(${UNIT_RE})${UNIT_END}`, 'giu'),
  };
  // After "in" (inches) these words are fine: "5 in wide", "a 12 in pizza". Others ("3 in the box") mean the word "in".
  const IN_OK = /^(?:\s*$|\s*[^\sA-Za-z]|\s+(?:wide|tall|long|high|deep|thick|across|diameter|diag|diagonal|screen|display|monitor|tv|laptop|tablet|pizza|pan|loaf|tin|cake|frame|pot|tile|pipe|board|wheel|wheels|rims?|square|round|x|by|of\s+(?:rain|snow)|rain|snow|plus|or|and)\b)/i;

  const COUNT_WORD = /^\s+(?:people|persons|users|views|viewers|visitors|subscribers|followers|downloads|customers|members|players|copies|units|years|dollars|rupees|euros|pounds|votes|jobs|homes|cases|deaths|tonnes|tons)\b/i;

  function parseNum(s) {
    s = String(s).trim();
    const neg = s.startsWith('-');
    if (neg) s = s.slice(1).trim();
    let v;
    let m;
    if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) v = +m[1] + (+m[3] ? m[2] / m[3] : NaN);
    else if ((m = s.match(/^(\d+)\/(\d+)$/))) v = +m[2] ? m[1] / m[2] : NaN;
    else if ((m = s.match(new RegExp(`^(\\d*)\\s?([${FR}])$`, 'u')))) v = (+m[1] || 0) + FRAC[m[2]];
    else if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) v = +s.replace(/,/g, '');
    else if (/^\d+,\d+$/.test(s)) v = +s.replace(',', '.'); // decimal comma: "2,5 kg"
    else v = +s;
    return neg ? -v : v;
  }

  function normalise(text) {
    // One character for one character, so positions stay the same.
    return String(text).replace(/[\u00a0\u2007\u202f\u2009]/g, ' ').replace(/[\u2212\u2010\u2011]/g, '-');
  }

  function unitOf(raw, settings) {
    const k = raw.replace(/\s+/g, ' ');
    let x = ALIAS_BY.get(k);
    if (x && CASED.has(x.a) && x.a !== k) x = null;
    if (!x) { x = ALIAS_BY.get(k.toLowerCase()); if (x && CASED.has(x.a)) x = null; }
    if (!x) return null;
    const u = U[x.id];
    const size = u.us ? (x.size || settings.measures) : null;
    return { id: x.id, size, explicit: !!x.size };
  }
  function baseFactor(un) { const u = U[un.id]; return u.us ? u[un.size] : u.f; }
  const toBase = (v, un) => {
    if (U[un.id].dim !== 'temperature') return v * baseFactor(un);
    return un.id === 'c' ? v : un.id === 'f' ? (v - 32) * 5 / 9 : v - 273.15; // temperatures in °C
  };

  function sanitize(s) {
    s = s && typeof s === 'object' ? s : {};
    return { measures: s.measures === 'uk' ? 'uk' : 'us' };
  }

  // Finds every measurement in the text (up to MAX_ITEMS), in reading order.
  function find(text, settings) {
    settings = sanitize(settings);
    if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty', items: [] };
    const t = normalise(text);
    const taken = [];
    const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
    const out = [];
    const push = (m, item) => {
      const a = m.index + m[0].search(/\S/), b = m.index + m[0].length;
      if (!free(a, b)) return;
      if (/[$£€₹¥]\s*$/.test(t.slice(Math.max(0, a - 2), a))) return; // "$5m" is money, not metres
      taken.push([a, b]);
      item.at = a; item.text = t.slice(a, b).trim();
      out.push(item);
    };
    for (const m of t.matchAll(RX.ftin)) {
      if (!m[3] && /\d\s*['′’]\s*\d/.test(m[0]) === false && !/(ft|feet|foot)/i.test(m[0])) continue;
      const ft = +m[1], inch = parseNum(m[2]);
      if (!(inch < 12) || !isFinite(inch)) continue;
      push(m, { kind: 'compound', unit: { id: 'ft', size: null }, values: [ft * 0.3048 + inch * 0.0254], from: `${ft} ft ${fmt(inch)} in` });
    }
    for (const m of t.matchAll(RX.lboz)) {
      const lb = +m[1], oz = +m[2];
      if (!(oz < 16)) continue;
      push(m, { kind: 'compound', unit: { id: 'lb', size: null }, values: [lb * U.lb.f + oz * U.oz.f], from: `${lb} lb ${fmt(oz)} oz` });
    }
    for (const m of t.matchAll(RX.stlb)) {
      const st = +m[1], lb = +m[2];
      if (!(lb < 14) || !/(stones?|\bst\b)/.test(m[0])) continue;
      push(m, { kind: 'compound', unit: { id: 'st', size: null }, values: [st * U.st.f + lb * U.lb.f], from: `${st} st ${fmt(lb)} lb` });
    }
    const simple = (m, nums, raw, kind) => {
      const un = unitOf(raw, settings);
      if (!un) return;
      const after = t.slice(m.index + m[0].length);
      if (un.id === 'in' && kind !== 'dims' && /^in\.?$/i.test(raw) && !IN_OK.test(after)) return;
      if (un.id === 'k' && raw === 'K' && !/\s$/.test(m[0].slice(0, -1))) return; // "5K run" is 5,000, not kelvin
      if (un.id === 'm' && raw === 'm' && /\d$/.test(m[0].slice(0, -1)) && COUNT_WORD.test(after)) return; // "1.5m people" is a million
      if ((un.id === 'ft' && /^['′’]$/.test(raw)) || (un.id === 'in' && /^["″”]$/.test(raw))) {
        // Quote marks count only straight after a number: 6' or 12".
        if (/\s['′’"″”]$/.test(m[0])) return;
      }
      if (un.id === 'st' && !/\s/.test(m[0].slice(0, -raw.length).slice(-1))) return; // "1st" is "first"
      const vals = nums.map(parseNum);
      if (vals.some(v => !isFinite(v))) return;
      const u = U[un.id];
      if (u.dim !== 'temperature' && vals.some(v => v < 0)) return;
      if (u.dim === 'temperature' && vals.some(v => toBase(v, un) < -273.15)) return; // colder than absolute zero
      if (kind === 'range' && !(vals[0] < vals[1]) && u.dim !== 'temperature') return; // "10-5 cm" is not a range
      const rsep = vals.some(v => v < 0) ? ' to ' : '–';
      const shownNum = (v, i) => (FRAC_RE.test(nums[i]) ? nums[i].replace(/\s+/g, ' ').trim() : fmt(v));
      const from = vals.map(shownNum).join(kind === 'range' ? rsep : ' × ') + ' ' + symFor(un.id, vals[vals.length - 1]) + (u.us ? sizeTag(un) : '');
      push(m, { kind, unit: un, values: vals.map(v => toBase(v, un)), from });
    };
    for (const m of t.matchAll(RX.dims)) simple(m, [m[1], m[2], m[3]].filter(Boolean), m[4], 'dims');
    for (const m of t.matchAll(RX.range)) simple(m, [m[1], m[2]], m[3], 'range');
    for (const m of t.matchAll(RX.single)) simple(m, [m[1]], m[2], 'single');
    out.sort((a, b) => a.at - b.at);
    if (!out.length) return { ok: false, reason: 'none', items: [] };
    const items = out.slice(0, MAX_ITEMS).map(x => convertItem(x, settings));
    const notes = [];
    if (out.length > MAX_ITEMS) notes.push(`Showing the first ${MAX_ITEMS} of ${out.length} measurements.`);
    const volImp = items.filter(x => U[x.unit.id].us);
    const toKitchen = items.some(x => x.dim === 'volume' && U[x.unit.id].sys === 'metric');
    if (volImp.some(x => !x.unit.explicit) || toKitchen) {
      notes.push(settings.measures === 'uk'
        ? 'UK cups, pints and gallons (cup 250 ml, pint 568 ml). Change in Settings.'
        : 'US cups, pints and gallons (cup 237 ml, pint 473 ml). Change in Settings.');
    }
    if (items.some(x => x.unit.id === 'oz')) notes.push('"oz" is read as weight; for liquids write "fl oz".');
    return { ok: true, items, notes, total: out.length };
  }

  function sizeTag(un) {
    if (!un.explicit) return '';
    return un.size === 'uk' ? ' (UK)' : ' (US)';
  }
  function symFor(id, v, size) {
    const u = U[id];
    let s = u.plural && Math.abs(v) > 1 ? u.plural : (u.single && Math.abs(v) <= 1 ? u.single : u.sym);
    if (size === 'uk' && ['floz', 'pt', 'qt', 'gal'].includes(id)) s += ' (UK)';
    return s;
  }

  // Rounds for reading: 3 significant figures, whole numbers from 100 up, thousands separators.
  function fmt(x) {
    if (!isFinite(x)) return String(x);
    const a = Math.abs(x);
    if (a < 1e-9) return '0';
    const d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : Math.min(8, 1 - Math.floor(Math.log10(a)));
    let s = x.toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    const [i, f] = s.split('.');
    return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  }
  function ftIn(m) {
    const total = m / 0.0254;
    let ft = Math.floor(total / 12);
    let inch = total - ft * 12;
    inch = total >= 36 ? Math.round(inch) : Math.round(inch * 10) / 10;
    if (inch >= 12) { ft += 1; inch -= 12; }
    if (!ft) return `${fmt(inch)} in`;
    return inch ? `${ft} ft ${fmt(inch)} in` : `${ft} ft`;
  }
  function lbOz(kg) {
    let lb = Math.floor(kg / U.lb.f);
    let oz = Math.round((kg - lb * U.lb.f) / U.oz.f);
    if (oz >= 16) { lb += 1; oz -= 16; }
    return oz ? `${lb} lb ${oz} oz` : `${lb} lb`;
  }
  function stLb(kg) {
    const totalLb = kg / U.lb.f;
    let st = Math.floor(totalLb / 14);
    let lb = Math.round(totalLb - st * 14);
    if (lb >= 14) { st += 1; lb -= 14; }
    return lb ? `${st} st ${lb} lb` : `${st} st`;
  }

  // Picks the unit to show for a size in base units (largest value of a range or dimensions).
  function pick(dim, toSys, base, measures) {
    const a = Math.abs(base);
    if (dim === 'length') {
      if (toSys === 'imp') return a < 0.3048 ? ['in'] : a < 3 ? ['ftin', 'in'] : a < 160 ? ['ft', 'yd'] : ['mi'];
      return a < 0.01 ? ['mm'] : a < 1 ? ['cm'] : a < 3 ? ['m', 'cm'] : a < 1000 ? ['m'] : ['km'];
    }
    if (dim === 'weight') {
      if (toSys === 'imp') return a < U.lb.f ? ['oz'] : a < 30 * U.lb.f ? ['lb', 'lboz'] : ['lb', 'stlb'];
      return a < 0.001 ? ['mg'] : a < 1 ? ['g'] : ['kg'];
    }
    if (dim === 'volume') {
      if (toSys === 'imp') {
        const k = measures;
        const ml = a * 1000;
        const f = id => U[id][k] * 1000;
        if (ml < f('tsp') * 2.9) return ['tsp'];
        if (ml < f('cup') / 4) return ['tbsp'];
        if (k === 'uk' ? ml < f('pt') : ml < 1100) return ['cup', 'floz'];
        if (ml < f('gal')) return k === 'uk' ? ['pt'] : ['qt', 'gal'];
        return ['gal'];
      }
      return a < 1 ? ['ml'] : ['l'];
    }
    if (dim === 'area') {
      if (toSys === 'imp') return a < 0.0929 ? ['in2'] : a < 1011.7 ? ['ft2'] : a < 2.59e6 ? ['acre'] : ['mi2'];
      return a < 1 ? ['cm2'] : a < 1000 ? ['m2'] : a < 1e4 ? ['m2', 'ha'] : a < 1e6 ? ['ha', 'm2'] : ['km2'];
    }
    if (dim === 'speed') return toSys === 'imp' ? ['mph'] : ['kmh'];
    return toSys === 'imp' ? ['f'] : ['c'];
  }

  function show(id, vals, sep, measures, dim) {
    if (id === 'ftin') return vals.map(ftIn).join(sep);
    if (id === 'lboz') return vals.length === 1 ? lbOz(vals[0]) : null;
    if (id === 'stlb') return vals.length === 1 ? stLb(vals[0]) : null;
    const u = U[id];
    let nums;
    if (dim === 'temperature') nums = vals.map(c => id === 'c' ? c : id === 'f' ? c * 9 / 5 + 32 : c + 273.15);
    else nums = vals.map(v => v / (u.us ? u[measures] : u.f));
    const strs = nums.map(fmt);
    const last = +strs[strs.length - 1].replace(/,/g, '');
    return strs.join(sep) + ' ' + symFor(id, last, u.us ? measures : null);
  }

  function convertItem(x, settings) {
    const u = U[x.unit.id];
    const dim = u.dim;
    const sep = x.kind === 'range' ? ' – ' : x.kind === 'dims' ? ' × ' : '';
    const measures = settings.measures;
    let primary, also = [];
    const big = x.values.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    if (dim === 'temperature') {
      if (x.unit.id === 'k') { primary = show('c', x.values, sep, measures, dim); also = [show('f', x.values, sep, measures, dim)]; }
      else primary = show(x.unit.id === 'c' ? 'f' : 'c', x.values, sep, measures, dim);
    } else if (dim === 'speed') {
      if (x.unit.id === 'mph') primary = show('kmh', x.values, sep, measures, dim);
      else if (x.unit.id === 'kmh') primary = show('mph', x.values, sep, measures, dim);
      else { primary = show('kmh', x.values, sep, measures, dim); also = [show('mph', x.values, sep, measures, dim)]; }
    } else {
      const toSys = u.sys === 'metric' ? 'imp' : 'metric';
      let ids = pick(dim, toSys, big, measures);
      if (x.kind === 'dims' && ids[0] === 'ftin') ids = ['in'];
      const shown = ids.map(id => show(id, x.values, sep, measures, dim)).filter(Boolean);
      primary = shown[0];
      also = shown.slice(1);
    }
    also = also.filter(s => s && s !== primary);
    return { kind: x.kind, dim, dimLabel: DIM_LABEL[dim], unit: x.unit, from: x.from, text: x.text, to: primary, also };
  }

  function summary(r) {
    if (!r || !r.ok) return '';
    return r.items.map(x => `${x.from} = ${x.to}${x.also.length ? ' (' + x.also.join(', ') + ')' : ''}`).join('\n');
  }

  const api = { find, parseNum, fmt, sanitize, summary, ftIn, lbOz, stLb, MAX_ITEMS, UNITS: U };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.UnitCore = api;
})(typeof self !== 'undefined' ? self : this);
