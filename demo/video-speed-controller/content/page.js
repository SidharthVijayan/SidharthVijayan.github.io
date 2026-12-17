// Video Speed Controller: page side, injected into the active tab with lib/core.js when the popup opens (activeTab
// + scripting; nothing runs on a page until the user clicks the toolbar button). It defines self.__vscApi in the
// extension's isolated world, which lasts until the page reloads or the tab goes to another page:
//   status(): the page's videos and audio players (also inside open shadow roots and same-origin frames) with
//     their size, length, state and speed; the speed chosen here; and how many frames from other sites it
//     can't reach. Changes nothing.
//   set(rate): sets playbackRate (and defaultPlaybackRate, so a new source in the same player keeps it) on every
//     video and audio player, and on players that start later; shows the speed badge on visible videos.
//   opts({ keys, hold, always }): S/D/R keys on the page; keep the speed when the site changes it; badge always on.
//   off(): puts the players back to 1x and removes the keys, listeners and badges.
// Keys (once the popup has been opened on the page): S slower, D faster (0.1x), R 1x and back. Keys typed into a
// text box or editable text, and keys with Ctrl, Alt or Cmd, are left to the page. Nothing is stored or sent.
(() => {
  'use strict';
  if (!self.__vscApi) {
    const Core = self.SpeedCore;
    const st = { on: true, rate: null, last: null, keys: true, hold: true, always: false };
    const hooked = new WeakSet();
    const docs = new Set();
    const fights = new WeakMap();
    const badges = new Map();
    const MAX_MEDIA = 300;
    let mover = null, blocked = 0;

    const isMedia = el => !!el && (el.tagName === 'VIDEO' || el.tagName === 'AUDIO');
    const TYPING = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number', 'date', 'time', 'datetime-local', 'month', 'week']);
    function inText(t) {
      if (!t || t.nodeType !== 1) return false;
      const tag = t.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT') return TYPING.has(String(t.getAttribute('type') || '').toLowerCase());
      return !!t.isContentEditable;
    }

    // Every video and audio element: the page, open shadow roots, same-origin frames.
    function findAll() {
      const out = [];
      blocked = 0;
      const walk = (root, where, depth) => {
        if (depth > 6 || out.length >= MAX_MEDIA) return;
        for (const m of root.querySelectorAll('video, audio')) if (out.length < MAX_MEDIA) out.push({ m, where });
        for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot, where || 'in a component', depth + 1);
        for (const f of root.querySelectorAll('iframe, frame')) {
          let d = null;
          try { d = f.contentDocument; } catch (e) { d = null; }
          if (d && d.documentElement) { hookDoc(d); walk(d, 'in a frame', depth + 1); } else blocked++;
        }
      };
      walk(document, '', 0);
      return out;
    }

    function setRate(m, r) {
      try { m.defaultPlaybackRate = r; m.playbackRate = r; } catch (e) { /* the player refused; leave it */ }
    }
    function hook(m) {
      if (hooked.has(m)) return;
      hooked.add(m);
      m.addEventListener('ratechange', onRate);
      m.addEventListener('play', onNew);
      m.addEventListener('loadedmetadata', onNew);
    }
    // The site (or the player) changed the speed: with "keep my speed" on, set it back (at most 8 times in 3 s
    // per player, so a page that keeps forcing its own speed can't start a tug of war).
    function onRate(e) {
      const m = e.target;
      if (!st.on || st.rate == null || !isMedia(m)) return;
      if (Math.abs(m.playbackRate - st.rate) < 0.001) return;
      if (!st.hold) return;
      const now = Date.now(), f = fights.get(m) || { t: now, n: 0 };
      if (now - f.t > 3000) { f.t = now; f.n = 0; }
      f.n++; fights.set(m, f);
      if (f.n > 8) return;
      setRate(m, st.rate);
    }
    // A player that starts or loads later gets the chosen speed too.
    function onNew(e) {
      const m = e.target;
      if (!st.on || !isMedia(m)) return;
      hook(m);
      if (st.rate != null && Math.abs(m.playbackRate - st.rate) >= 0.001) setRate(m, st.rate);
    }
    function onKey(e) {
      if (!st.on || !st.keys) return;
      const t = (e.composedPath && e.composedPath()[0]) || e.target;
      const action = Core.keyAction(e, inText(t));
      if (!action) return;
      const media = findAll();
      if (!media.length) return;
      e.preventDefault();
      e.stopPropagation();
      set(Core.next(action, current(media), st.last));
    }
    function onMove() { for (const [m, b] of badges) place(m, b); }
    function hookDoc(d) {
      if (docs.has(d)) return;
      docs.add(d);
      d.addEventListener('keydown', onKey, true);
      d.addEventListener('play', onNew, true);
      d.addEventListener('loadedmetadata', onNew, true);
      d.addEventListener('scroll', onMove, true);
      d.addEventListener('fullscreenchange', onMove, true);
    }
    function unhookDoc(d) {
      d.removeEventListener('keydown', onKey, true);
      d.removeEventListener('play', onNew, true);
      d.removeEventListener('loadedmetadata', onNew, true);
      d.removeEventListener('scroll', onMove, true);
      d.removeEventListener('fullscreenchange', onMove, true);
    }

    // The speed the page is at now: the first playing video's, else the first player's.
    function current(media) {
      const p = media.find(x => !x.m.paused && x.m.tagName === 'VIDEO') || media.find(x => !x.m.paused) || media[0];
      return p ? Core.clamp(p.m.playbackRate) : 1;
    }

    // ---- badge: a small "1.5×" label at the top left of each visible video, in its own shadow root ----
    function place(m, b) {
      const d = m.ownerDocument, win = d.defaultView || self;
      const r = m.getBoundingClientRect();
      const fs = d.fullscreenElement;
      const parent = fs && fs !== m && fs.contains(m) ? fs : d.documentElement;
      const ok = m.isConnected && Core.badgeable(r, win.innerWidth, win.innerHeight) && fs !== m;
      if (!ok) { b.host.style.display = 'none'; return; }
      if (b.host.parentNode !== parent) parent.appendChild(b.host);
      b.host.style.display = 'block';
      b.host.style.left = Math.round(Math.max(0, r.left) + 10) + 'px';
      b.host.style.top = Math.round(Math.max(0, r.top) + 10) + 'px';
    }
    function badge(m, r) {
      let b = badges.get(m);
      if (!b) {
        const d = m.ownerDocument;
        const host = d.createElement('div');
        host.setAttribute('data-video-speed-badge', '');
        host.setAttribute('style', 'all:initial;position:fixed;z-index:2147483647;pointer-events:none;display:none;left:0;top:0');
        const root = host.attachShadow({ mode: 'open' });
        const css = d.createElement('style');
        css.textContent = 'span{display:inline-block;font:700 15px/1 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#fff;background:rgba(15,23,42,.82);border:1px solid rgba(255,255,255,.35);border-radius:6px;padding:5px 8px;letter-spacing:.2px}';
        const span = d.createElement('span');
        root.appendChild(css); root.appendChild(span);
        b = { host, span, timer: null };
        badges.set(m, b);
      }
      b.span.textContent = Core.format(r);
      place(m, b);
      clearTimeout(b.timer);
      if (!st.always) b.timer = setTimeout(() => { b.host.style.display = 'none'; }, 1500);
    }
    function dropBadges() {
      for (const b of badges.values()) { clearTimeout(b.timer); if (b.host.parentNode) b.host.parentNode.removeChild(b.host); }
      badges.clear();
    }
    function moverOn() {
      if (st.always && !mover) mover = setInterval(onMove, 500);
      if (!st.always && mover) { clearInterval(mover); mover = null; }
    }

    function set(rate) {
      const r = Core.clamp(rate);
      st.rate = r;
      if (Math.abs(r - 1) > 0.001) st.last = r;
      const media = findAll();
      for (const { m } of media) {
        hook(m);
        fights.delete(m);
        setRate(m, r);
        if (m.tagName === 'VIDEO') badge(m, r);
      }
      return status(media);
    }
    function info({ m, where }) {
      const d = m.duration;
      return {
        kind: m.tagName === 'AUDIO' ? 'audio' : 'video', w: m.videoWidth || 0, h: m.videoHeight || 0,
        duration: Number.isFinite(d) ? d : 0, live: d === Infinity, paused: !!m.paused, ended: !!m.ended,
        rate: Core.tidy(m.playbackRate), where,
      };
    }
    function status(media) {
      media = media || findAll();
      for (const { m } of media) hook(m);
      return {
        on: st.on, rate: st.rate, last: st.last, keys: st.keys, hold: st.hold, always: st.always,
        current: current(media), count: media.length, videos: media.filter(x => x.m.tagName === 'VIDEO').length,
        audios: media.filter(x => x.m.tagName === 'AUDIO').length, media: media.slice(0, 6).map(info), blocked,
      };
    }
    function opts(o) {
      for (const k of ['keys', 'hold', 'always']) if (typeof o[k] === 'boolean') st[k] = o[k];
      moverOn();
      if (st.always && st.rate != null) for (const { m } of findAll()) if (m.tagName === 'VIDEO') badge(m, m.playbackRate);
      if (!st.always) for (const b of badges.values()) { clearTimeout(b.timer); b.host.style.display = 'none'; }
      return status();
    }
    function off() {
      const media = findAll();
      if (st.rate != null) for (const { m } of media) setRate(m, 1);
      st.on = false; st.rate = null;
      for (const d of docs) unhookDoc(d);
      docs.clear();
      if (mover) { clearInterval(mover); mover = null; }
      dropBadges();
      return status(media);
    }
    function wake() {
      if (!st.on) { st.on = true; }
      hookDoc(document);
      moverOn();
      return status();
    }
    self.__vscApi = { status, set, opts, off, wake };
  }
  return self.__vscApi.wake();
})();
