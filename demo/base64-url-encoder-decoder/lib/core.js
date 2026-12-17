// Base64 & URL Encoder/Decoder core: encodes and decodes text as Base64 (standard or URL-safe), URL
// percent-encoding (one value, or a whole URL) and HTML entities, always via UTF-8, with exact error
// positions and a guess of which encoding a piece of text is already in.
// Pure functions: no DOM, no chrome.*, no network. Loaded by the popup and by the Node tests.
(function (root) {
  'use strict';
  const MAX_CHARS = 200000; // longest text the extension keeps from a selection
  const CODECS = ['base64', 'url', 'html'];
  const NAMES = { base64: 'Base64', url: 'URL encoding', html: 'HTML entities' };

  class CodecError extends Error { constructor(pos, message) { super(message); this.pos = pos; } }
  const fmt = n => n.toLocaleString('en-US');
  const showChar = c => /[\u0000-\u0020\u007f-\u00a0\u2000-\u200f\u2028\u2029\ufeff]/.test(c)
    ? 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') : `'${c}'`;

  function sanitize(s) {
    s = s && typeof s === 'object' ? s : {};
    return {
      codec: CODECS.includes(s.codec) ? s.codec : 'base64', // used to encode plain text
      urlSafe: s.urlSafe === true,   // Base64: '-' and '_' instead of '+' and '/', no '=' padding
      plusSpace: s.plusSpace === true, // URL: space as '+' when encoding, '+' read as a space when decoding
      wholeUrl: s.wholeUrl === true, // URL encode: keep : / ? # & = and existing %XX, encode the rest
      htmlAll: s.htmlAll === true,   // HTML encode: also turn every non-ASCII character into &#…;
    };
  }

  // ---------- UTF-8 ----------
  // Returns bytes, or throws CodecError at the first lone surrogate (text that cannot be UTF-8).
  function utf8Encode(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length && (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
        c = 0x10000 + ((c - 0xd800) << 10) + (str.charCodeAt(i + 1) - 0xdc00); i++;
      } else if (c >= 0xd800 && c <= 0xdfff) throw new CodecError(i, `The text has a broken character (half of an emoji pair, U+${c.toString(16).toUpperCase()}) at character ${i + 1}, which can't be encoded.`);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return out;
  }
  // Strict decoder. Returns { text } or { bad: byteIndex } for the first byte that isn't valid UTF-8.
  function utf8Decode(b) {
    let s = '';
    for (let i = 0; i < b.length;) {
      const x = b[i];
      let n, c, min;
      if (x < 0x80) { s += String.fromCharCode(x); i++; continue; }
      if (x >= 0xc2 && x <= 0xdf) { n = 1; c = x & 31; min = 0x80; }
      else if (x >= 0xe0 && x <= 0xef) { n = 2; c = x & 15; min = 0x800; }
      else if (x >= 0xf0 && x <= 0xf4) { n = 3; c = x & 7; min = 0x10000; }
      else return { bad: i };
      for (let k = 1; k <= n; k++) { const y = b[i + k]; if (y === undefined || (y & 0xc0) !== 0x80) return { bad: i }; c = c << 6 | y & 63; }
      if (c < min || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return { bad: i };
      s += String.fromCodePoint(c); i += n + 1;
    }
    return { text: s };
  }
  const hex2 = b => b.toString(16).toUpperCase().padStart(2, '0');

  // ---------- Base64 ----------
  const STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const SAFE = STD.slice(0, 62) + '-_';
  function base64Encode(text, st) {
    const b = utf8Encode(text), A = st.urlSafe ? SAFE : STD;
    let out = '';
    for (let i = 0; i < b.length; i += 3) {
      const n = b[i] << 16 | (b[i + 1] || 0) << 8 | (b[i + 2] || 0);
      out += A[n >> 18 & 63] + A[n >> 12 & 63] + (i + 1 < b.length ? A[n >> 6 & 63] : '=') + (i + 2 < b.length ? A[n & 63] : '=');
    }
    return st.urlSafe ? out.replace(/=+$/, '') : out;
  }
  const DATA_URL = /^\s*data:([\w.+-]+\/[\w.+-]+)?((?:;[\w-]+=[^;,]*)*);base64,/i;
  // Accepts standard or URL-safe letters, spaces and line breaks anywhere, and missing '=' padding.
  function base64Bytes(src) {
    const notes = [];
    let start = 0, mime = null;
    const d = src.match(DATA_URL);
    if (d) { start = d[0].length; mime = d[1] || 'text/plain'; notes.push(`Skipped the "${d[0].trim()}" prefix of this data URL.`); }
    let vals = [], pad = 0, padAt = -1, kinds = new Set(), spaces = false;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (/\s/.test(ch)) { spaces = true; continue; }
      if (ch === '=') { if (padAt < 0) padAt = i; pad++; continue; }
      let v = STD.indexOf(ch);
      if (ch === '-' || ch === '_') { v = SAFE.indexOf(ch); kinds.add('safe'); }
      else if (ch === '+' || ch === '/') kinds.add('std');
      if (v < 0) {
        const hint = ch === '%' ? ' It looks URL-encoded: choose URL and Decode first.' : ch === '.' ? ' A JWT has three Base64 parts joined by dots; select one part at a time.' : '';
        throw new CodecError(i, `${showChar(ch)} at character ${i + 1} is not a Base64 letter (A–Z, a–z, 0–9, + / or - _).${hint}`);
      }
      if (padAt >= 0) throw new CodecError(padAt, `'=' at character ${padAt + 1} is padding, which can only come at the very end.`);
      vals.push(v);
    }
    if (!vals.length) throw new CodecError(start, 'There is no Base64 text to decode.');
    if (kinds.size === 2) throw new CodecError(start, 'This mixes the standard letters (+ /) with the URL-safe ones (- _), so it is not one Base64 text.');
    if (vals.length % 4 === 1) throw new CodecError(src.length, `${fmt(vals.length)} Base64 letters can't be right: the length is one letter too long or too short (a character may be missing or extra).`);
    if (pad > 2 || (pad && (vals.length + pad) % 4)) throw new CodecError(padAt, `Too many '=' at the end: '=' only fills the last group of 4 letters.`);
    const bytes = [];
    for (let i = 0; i < vals.length; i += 4) {
      const n = vals[i] << 18 | vals[i + 1] << 12 | (vals[i + 2] || 0) << 6 | (vals[i + 3] || 0);
      bytes.push(n >> 16 & 255);
      if (i + 2 < vals.length) bytes.push(n >> 8 & 255);
      if (i + 3 < vals.length) bytes.push(n & 255);
    }
    if (spaces) notes.push('Spaces and line breaks in the Base64 were ignored.');
    if (kinds.has('safe')) notes.push('Read as URL-safe Base64 (- and _).');
    if (!pad && vals.length % 4) notes.push("The '=' padding at the end was missing; that's fine.");
    return { bytes, notes, mime };
  }
  function base64Decode(src) {
    const { bytes, notes, mime } = base64Bytes(src);
    const u = utf8Decode(bytes);
    if (u.text === undefined || (mime && !/^text\/|json|xml|svg|javascript/i.test(mime))) {
      const head = bytes.slice(0, 16).map(hex2).join(' ');
      const kind = mime ? ` (${mime})` : sniff(bytes);
      return { ok: false, reason: 'binary', bytes: bytes.length, mime, notes,
        message: `This decodes to ${fmt(bytes.length)} bytes of binary data${kind}, not text. First bytes: ${head}${bytes.length > 16 ? ' …' : ''}` };
    }
    return { ok: true, out: u.text, notes };
  }
  function sniff(b) {
    const sig = [[[0x89, 0x50, 0x4e, 0x47], 'a PNG image'], [[0xff, 0xd8, 0xff], 'a JPEG image'], [[0x47, 0x49, 0x46, 0x38], 'a GIF image'], [[0x25, 0x50, 0x44, 0x46], 'a PDF file'], [[0x50, 0x4b, 0x03, 0x04], 'a ZIP file'], [[0x1f, 0x8b], 'gzip data']];
    for (const [s, name] of sig) if (s.every((x, i) => b[i] === x)) return ` (looks like ${name})`;
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return ' (looks like a WebP image)';
    return '';
  }

  // ---------- URL percent-encoding ----------
  const UNRESERVED = /[A-Za-z0-9\-._~]/;
  const URL_KEEP = /[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]/; // RFC 3986 reserved + unreserved
  function urlEncode(text, st) {
    utf8Encode(text); // throws on a broken character, with its position
    let out = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (st.wholeUrl && ch === '%' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) { out += ch; continue; }
      if (ch === ' ' && st.plusSpace) { out += '+'; continue; }
      if (UNRESERVED.test(ch) || (st.wholeUrl && URL_KEEP.test(ch))) { out += ch; continue; }
      const s = String.fromCodePoint(text.codePointAt(i)); if (s.length === 2) i++;
      out += utf8Encode(s).map(b => '%' + hex2(b)).join('');
    }
    return out;
  }
  function urlDecode(src, st) {
    const notes = [];
    let out = '', bytes = [], bytesAt = -1;
    const flush = () => {
      if (!bytes.length) return;
      const u = utf8Decode(bytes);
      if (u.text === undefined) {
        // position of the %XX that holds the bad byte
        const at = bytesAt + u.bad * 3;
        throw new CodecError(at, `${src.slice(at, at + 3)} at character ${at + 1} is not part of valid UTF-8 text${bytes[u.bad] >= 0x80 && bytes[u.bad] < 0xc0 ? '' : ' (the character is cut off or was encoded in an old code page)'}.`);
      }
      out += u.text; bytes = []; bytesAt = -1;
    };
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '%') {
        const h = src.slice(i + 1, i + 3);
        if (!/^[0-9A-Fa-f]{2}$/.test(h)) throw new CodecError(i, `'%' at character ${i + 1} must be followed by two hex digits (0–9, A–F), but is followed by ${h ? `"${h}"` : 'the end of the text'}. A plain % is written %25.`);
        if (bytesAt < 0) bytesAt = i;
        bytes.push(parseInt(h, 16)); i += 2; continue;
      }
      flush();
      out += ch === '+' && st.plusSpace ? ' ' : ch;
    }
    flush();
    if (!st.plusSpace && /\+/.test(src) && !/%20/i.test(src)) notes.push("There are '+' signs. If they stand for spaces (as in web forms and search links), turn on \"Space as +\" in Settings.");
    return { ok: true, out, notes };
  }

  // ---------- HTML entities ----------
  // All HTML 4 named character references (HTML 5 values) plus &apos;. Others are left as they are.
  const LATIN1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
  const GREEK_UP = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega';
  const GREEK_LO = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega';
  const OTHER = 'quot 34 amp 38 apos 39 lt 60 gt 62 OElig 338 oelig 339 Scaron 352 scaron 353 Yuml 376 fnof 402 circ 710 tilde 732 thetasym 977 upsih 978 piv 982 ' +
    'ensp 8194 emsp 8195 thinsp 8201 zwnj 8204 zwj 8205 lrm 8206 rlm 8207 ndash 8211 mdash 8212 lsquo 8216 rsquo 8217 sbquo 8218 ldquo 8220 rdquo 8221 bdquo 8222 ' +
    'dagger 8224 Dagger 8225 bull 8226 hellip 8230 permil 8240 prime 8242 Prime 8243 lsaquo 8249 rsaquo 8250 oline 8254 frasl 8260 euro 8364 image 8465 weierp 8472 real 8476 ' +
    'trade 8482 alefsym 8501 larr 8592 uarr 8593 rarr 8594 darr 8595 harr 8596 crarr 8629 lArr 8656 uArr 8657 rArr 8658 dArr 8659 hArr 8660 forall 8704 part 8706 ' +
    'exist 8707 empty 8709 nabla 8711 isin 8712 notin 8713 ni 8715 prod 8719 sum 8721 minus 8722 lowast 8727 radic 8730 prop 8733 infin 8734 ang 8736 and 8743 or 8744 ' +
    'cap 8745 cup 8746 int 8747 there4 8756 sim 8764 cong 8773 asymp 8776 ne 8800 equiv 8801 le 8804 ge 8805 sub 8834 sup 8835 nsub 8836 sube 8838 supe 8839 ' +
    'oplus 8853 otimes 8855 perp 8869 sdot 8901 lceil 8968 rceil 8969 lfloor 8970 rfloor 8971 lang 10216 rang 10217 loz 9674 spades 9824 clubs 9827 hearts 9829 diams 9830';
  const ENTITIES = Object.create(null);
  LATIN1.split(' ').forEach((n, i) => { ENTITIES[n] = 160 + i; });
  GREEK_UP.split(' ').forEach((n, i) => { if (n !== '-') ENTITIES[n] = 913 + i; });
  GREEK_LO.split(' ').forEach((n, i) => { ENTITIES[n] = 945 + i; });
  OTHER.split(' ').forEach((v, i, a) => { if (i % 2 === 0) ENTITIES[v] = +a[i + 1]; });
  // Numeric references 128–159 mean Windows-1252 characters in HTML (old CMS text often uses them).
  const W1252 = { 128: 8364, 130: 8218, 131: 402, 132: 8222, 133: 8230, 134: 8224, 135: 8225, 136: 710, 137: 8240, 138: 352, 139: 8249, 140: 338, 142: 381, 145: 8216, 146: 8217, 147: 8220, 148: 8221, 149: 8226, 150: 8211, 151: 8212, 152: 732, 153: 8482, 154: 353, 155: 8250, 156: 339, 158: 382, 159: 376 };

  function htmlEncode(text, st) {
    utf8Encode(text);
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    let out = '';
    for (const ch of text) {
      if (map[ch]) out += map[ch];
      else if (st.htmlAll && ch.codePointAt(0) > 126) out += '&#' + ch.codePointAt(0) + ';';
      else out += ch;
    }
    return out;
  }
  const ENTITY_RE = /&(?:#(\d+)|#[xX]([0-9A-Fa-f]+)|([A-Za-z][A-Za-z0-9]*));/g;
  function htmlDecode(src) {
    const unknown = new Set(); let fixed = 0;
    const out = src.replace(ENTITY_RE, (m, dec, hx, name) => {
      if (name !== undefined) {
        if (name in ENTITIES) return String.fromCodePoint(ENTITIES[name]);
        unknown.add(m); return m;
      }
      let cp = dec !== undefined ? (dec.length > 8 ? Infinity : parseInt(dec, 10)) : (hx.length > 7 ? Infinity : parseInt(hx, 16));
      if (W1252[cp]) { fixed++; return String.fromCodePoint(W1252[cp]); }
      if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) { fixed++; return '\ufffd'; }
      return String.fromCodePoint(cp);
    });
    const notes = [];
    if (unknown.size) notes.push(`Left as they are (names this extension doesn't know): ${[...unknown].slice(0, 5).join(' ')}${unknown.size > 5 ? ' …' : ''}.`);
    if (fixed) notes.push(`${fixed} number code${fixed > 1 ? 's' : ''} read the way browsers read them (128–159 as Windows-1252 punctuation; 0 or invalid codes as �).`);
    return { ok: true, out, notes };
  }

  // ---------- guess ----------
  // Which encoding is this text already in? Returns { codec, dir, why }.
  function printable(s) { return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/.test(s); }
  function looksBase64(text) {
    if (DATA_URL.test(text)) return true;
    const t = text.trim();
    if (!/^[A-Za-z0-9+/_\-=\s]+$/.test(t)) return false;
    const parts = t.split(/\s+/);
    const joined = parts.join('');
    if (joined.length < 8 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(joined)) return false;
    // Wrapped Base64 (line breaks became spaces): every line but the last has the same length, 16+.
    if (parts.length > 1 && !(parts[0].length >= 16 && parts.slice(0, -1).every(p => p.length === parts[0].length))) return false;
    if (/^[a-z]+$/i.test(joined) && !/[A-Z].*[A-Z]/.test(joined.slice(1))) return false; // a plain word
    try { const r = base64Decode(t); return r.ok && printable(r.out) && r.out.length > 0; } catch (e) { return false; }
  }
  function guess(text, st) {
    st = sanitize(st);
    if (!text || !text.trim()) return { codec: st.codec, dir: 'encode', why: null };
    if (DATA_URL.test(text)) return { codec: 'base64', dir: 'decode', why: 'This is a Base64 data URL, so it was decoded.' };
    // %XX codes: URL-encoded (if one is broken, decoding shows where).
    if (/%[0-9A-Fa-f]{2}/.test(text)) return { codec: 'url', dir: 'decode', why: 'This looks URL-encoded (%XX codes), so it was decoded.' };
    if (/&(#\d+|#[xX][0-9A-Fa-f]+);/.test(text) || [...text.matchAll(/&([A-Za-z][A-Za-z0-9]*);/g)].some(m => m[1] in ENTITIES)) {
      return { codec: 'html', dir: 'decode', why: 'This has HTML entities (like &amp;), so they were decoded.' };
    }
    if (looksBase64(text)) return { codec: 'base64', dir: 'decode', why: 'This looks like Base64, so it was decoded.' };
    return { codec: st.codec, dir: 'encode', why: null };
  }

  // ---------- run ----------
  function convert(text, codec, dir, st) {
    st = sanitize(st);
    if (!CODECS.includes(codec)) codec = 'base64';
    if (typeof text !== 'string' || text === '') return { ok: false, reason: 'empty' };
    try {
      let r;
      if (dir === 'decode') r = codec === 'base64' ? base64Decode(text) : codec === 'url' ? urlDecode(text, st) : htmlDecode(text);
      else r = { ok: true, out: codec === 'base64' ? base64Encode(text, st) : codec === 'url' ? urlEncode(text, st) : htmlEncode(text, st), notes: [] };
      if (r.ok && dir === 'decode') {
        if (r.out === text) r.notes.push(`Nothing changed: there was nothing to decode as ${NAMES[codec]}.`);
        else {
          const g = guess(r.out, st);
          if (g.dir === 'decode') r.notes.push(`The result still looks encoded (${NAMES[g.codec]}). Press "Use as input" to decode it again.`);
        }
      }
      return Object.assign({ codec, dir }, r);
    } catch (e) {
      if (!(e instanceof CodecError)) throw e;
      return { ok: false, reason: 'error', codec, dir, error: { pos: e.pos, message: e.message } };
    }
  }

  function summary(r) {
    const what = NAMES[r.codec];
    if (r.ok) return r.dir === 'decode' ? `Decoded from ${what}` : `Encoded as ${what}`;
    if (r.reason === 'binary') return 'Decoded from Base64, but it is not text';
    if (r.reason === 'error') return r.dir === 'decode' ? `Not valid ${what}` : `Can't encode this text`;
    return '';
  }

  const api = { MAX_CHARS, CODECS, NAMES, ENTITIES, sanitize, utf8Encode, utf8Decode, base64Encode, base64Decode, urlEncode, urlDecode, htmlEncode, htmlDecode, guess, convert, summary, looksBase64 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CodecCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
