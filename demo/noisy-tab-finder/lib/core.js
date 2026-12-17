// Noisy Tab Finder: pure logic (no chrome.* calls), shared by the popup, the service worker and the tests.
(function (root) {
  'use strict';

  // A tab's sound state. Chrome keeps `audible` true for a muted tab that is still producing sound.
  function stateOf(tab) {
    const muted = !!(tab && tab.mutedInfo && tab.mutedInfo.muted);
    const audible = !!(tab && tab.audible);
    if (audible && !muted) return 'playing';
    if (audible && muted) return 'muted-playing';
    if (muted) return 'muted';
    return null;
  }
  const ORDER = { playing: 0, 'muted-playing': 1, muted: 2 };
  const STATE_TEXT = { playing: 'Playing sound', 'muted-playing': 'Muted (still playing)', muted: 'Muted' };

  // The site shown under each title: host name without "www.", or a plain word for other kinds of address.
  function siteOf(url) {
    if (!url) return '';
    let u;
    try { u = new URL(url); } catch (e) { return ''; }
    if (u.protocol === 'file:') return 'File on this computer';
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.hostname.replace(/^www\./, '');
    if (u.protocol === 'chrome-extension:') return 'Extension page';
    if (u.protocol === 'chrome:') return 'Chrome page';
    if (u.protocol === 'data:' || u.protocol === 'blob:') return 'Local page';
    return u.protocol.replace(/:$/, '') + ' page';
  }

  function titleOf(tab) {
    const t = (tab.title || '').replace(/\s+/g, ' ').trim();
    if (t) return t;
    return siteOf(tab.url || tab.pendingUrl) || 'Untitled tab';
  }

  // Tabs to list: those playing sound or muted, from windows of the same kind (normal / private) as the popup's
  // window, playing first, then muted-but-playing, then muted; within each group by window then tab position.
  function listNoisy(tabs, opts) {
    const o = opts || {};
    const incognito = !!o.incognito;
    const winOrder = [...new Set((tabs || []).filter(t => !!t.incognito === incognito).map(t => t.windowId))].sort((a, b) => a - b);
    const rows = (tabs || [])
      .filter(t => !!t.incognito === incognito)
      .map(t => ({ tab: t, state: stateOf(t) }))
      .filter(r => r.state)
      .map(r => ({
        id: r.tab.id, windowId: r.tab.windowId, index: r.tab.index, state: r.state,
        stateText: STATE_TEXT[r.state], title: titleOf(r.tab), site: siteOf(r.tab.url || r.tab.pendingUrl),
        muted: r.state !== 'playing', current: r.tab.id === o.currentTabId,
        windowLabel: winOrder.length > 1 ? 'Window ' + (winOrder.indexOf(r.tab.windowId) + 1) : '',
        mutedByUs: !!(r.tab.mutedInfo && r.tab.mutedInfo.muted && r.tab.mutedInfo.reason === 'extension' && o.extensionId && r.tab.mutedInfo.extensionId === o.extensionId),
      }));
    rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || winOrder.indexOf(a.windowId) - winOrder.indexOf(b.windowId) || a.index - b.index);
    return rows;
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function summary(rows) {
    const playing = rows.filter(r => r.state === 'playing').length;
    const muted = rows.length - playing;
    if (!rows.length) return 'No tab is playing sound right now.';
    const parts = [];
    parts.push(playing ? plural(playing, 'tab playing sound', 'tabs playing sound') : 'No tab is playing sound');
    if (muted) parts.push(plural(muted, 'muted tab', 'muted tabs'));
    return parts.join(' · ');
  }

  // Toolbar badge: how many tabs can be heard right now (playing and not muted). Empty when none.
  function playingCount(tabs) { return (tabs || []).filter(t => stateOf(t) === 'playing').length; }
  function badgeText(n) { return n <= 0 ? '' : n > 99 ? '99+' : String(n); }
  function badgeTitle(n) {
    return 'Noisy Tab Finder: ' + (n <= 0 ? 'no tab is playing sound' : plural(n, 'tab', 'tabs') + ' playing sound') + '. Click to see ' + (n === 1 ? 'it' : 'them') + '.';
  }

  // Plans: lists of tab ids to mute / unmute.
  function planMuteAll(rows) { return { mute: rows.filter(r => r.state === 'playing').map(r => r.id), unmute: [] }; }
  function planUnmuteAll(rows) { return { mute: [], unmute: rows.filter(r => r.muted).map(r => r.id) }; }
  // "Only this": hear just this tab: mute every other playing tab, unmute this one if it is muted.
  function planSolo(rows, id) {
    return {
      mute: rows.filter(r => r.id !== id && r.state === 'playing').map(r => r.id),
      unmute: rows.filter(r => r.id === id && r.muted).map(r => r.id),
    };
  }
  function planToggle(rows, id) {
    const r = rows.find(x => x.id === id);
    if (!r) return { mute: [], unmute: [] };
    return r.muted ? { mute: [], unmute: [id] } : { mute: [id], unmute: [] };
  }
  // Keyboard shortcut: if anything can be heard, mute it all; otherwise unmute the tabs this extension muted
  // (so pressing it twice brings the sound back), leaving tabs the user muted in Chrome itself alone.
  function planShortcut(rows) {
    const mute = rows.filter(r => r.state === 'playing').map(r => r.id);
    if (mute.length) return { mute, unmute: [] };
    return { mute: [], unmute: rows.filter(r => r.mutedByUs).map(r => r.id) };
  }

  // Which tab changes matter for the list / badge.
  function relevantChange(changeInfo) {
    return !!changeInfo && ('audible' in changeInfo || 'mutedInfo' in changeInfo || 'title' in changeInfo || 'url' in changeInfo);
  }

  const api = { stateOf, siteOf, titleOf, listNoisy, summary, playingCount, badgeText, badgeTitle, planMuteAll, planUnmuteAll, planSolo, planToggle, planShortcut, relevantChange, STATE_TEXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NoisyCore = api;
})(typeof self !== 'undefined' ? self : this);
