// Noisy Tab Finder popup: lists the tabs playing sound (and muted tabs), with Go to tab, Mute/Unmute and Only this.
// Reads each tab's title, address and sound state while the popup is open; nothing is saved or sent.
(function () {
  'use strict';
  const Core = self.NoisyCore;
  const $ = id => document.getElementById(id);
  const els = { status: $('status'), list: $('list'), empty: $('empty'), muteAll: $('muteAllBtn'), unmuteAll: $('unmuteAllBtn') };
  let rows = [], incognito = false, currentTabId = null, timer = null;

  async function load() {
    const win = await chrome.windows.getCurrent();
    incognito = !!win.incognito;
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTabId = active ? active.id : null;
    const tabs = await chrome.tabs.query({});
    rows = Core.listNoisy(tabs, { incognito, currentTabId, extensionId: chrome.runtime.id });
    render();
    return rows;
  }

  function button(text, cls, label, onClick) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = text;
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  }

  function render() {
    els.status.textContent = Core.summary(rows);
    els.list.textContent = '';
    for (const r of rows) {
      const li = document.createElement('li');
      li.className = 'row' + (r.muted ? ' muted' : '') + (r.current ? ' current' : '');
      li.dataset.id = String(r.id);
      const title = document.createElement('div');
      title.className = 'title'; title.textContent = r.title; title.title = r.title;
      const meta = document.createElement('div');
      meta.className = 'meta';
      const st = document.createElement('span');
      st.className = 'state'; st.textContent = r.stateText;
      meta.appendChild(st);
      const extra = [r.site, r.windowLabel, r.current ? 'This tab' : ''].filter(Boolean).join(' · ');
      if (extra) meta.appendChild(document.createTextNode(' · ' + extra));
      const actions = document.createElement('div');
      actions.className = 'actions';
      const go = button(r.current ? 'You are here' : 'Go to tab', 'go', 'Go to tab: ' + r.title, () => goTo(r));
      go.disabled = r.current;
      actions.appendChild(go);
      actions.appendChild(button(r.muted ? 'Unmute' : 'Mute', 'mute', (r.muted ? 'Unmute ' : 'Mute ') + r.title, () => apply(Core.planToggle(rows, r.id))));
      if (rows.length > 1) actions.appendChild(button('Only this', 'solo', 'Hear only ' + r.title, () => apply(Core.planSolo(rows, r.id))));
      li.append(title, meta, actions);
      els.list.appendChild(li);
    }
    els.empty.hidden = rows.length > 0;
    els.muteAll.disabled = !rows.some(r => r.state === 'playing');
    els.unmuteAll.disabled = !rows.some(r => r.muted);
  }

  async function goTo(r) {
    await chrome.tabs.update(r.id, { active: true });
    await chrome.windows.update(r.windowId, { focused: true });
    window.close();
  }

  async function apply(plan) {
    for (const id of plan.mute) await chrome.tabs.update(id, { muted: true }).catch(() => {});
    for (const id of plan.unmute) await chrome.tabs.update(id, { muted: false }).catch(() => {});
    return load();
  }

  // Keep the list live while the popup is open (a video starts, a tab closes, a title changes).
  function refreshSoon() { clearTimeout(timer); timer = setTimeout(() => { load().catch(() => {}); }, 120); }
  chrome.tabs.onUpdated.addListener((id, changeInfo) => { if (Core.relevantChange(changeInfo)) refreshSoon(); });
  chrome.tabs.onRemoved.addListener(refreshSoon);
  chrome.tabs.onActivated.addListener(refreshSoon);

  els.muteAll.addEventListener('click', () => apply(Core.planMuteAll(rows)));
  els.unmuteAll.addEventListener('click', () => apply(Core.planUnmuteAll(rows)));

  self.__noisyReady = load().catch(e => { els.status.textContent = 'Could not read your tabs: ' + e.message; });
})();
