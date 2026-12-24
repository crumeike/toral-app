/* TORAL shell: routing, navigation state, menus, command palette,
   appearance/field mode, connection indicator and keyboard shortcuts.
   Loaded after app.js; wraps a few of its globals (nav, testConn). */
(function () {
  'use strict';

  // Route name (URL) <-> legacy view id (#v-…)
  const ROUTES = {
    survey: 'replay', analyze: 'assess', assistant: 'assistant', report: 'report',
    overview: 'dashboard', cases: 'cases', settings: 'settings', users: 'admin',
  };
  const VIEW_TO_ROUTE = Object.fromEntries(Object.entries(ROUTES).map(([r, v]) => [v, r]));
  const TITLES = {
    survey: 'Survey', analyze: 'Analyze', assistant: 'Assistant', report: 'Report', overview: 'Overview',
    cases: 'Cases', settings: 'Settings', users: 'Users and roles',
  };
  const DEFAULT_ROUTE = 'analyze';
  const ALIASES = { map: 'survey', geosurvey: 'survey', assess: 'analyze', research: 'settings', models: 'settings', dashboard: 'overview' };
  const PREFS_KEY = typeof APP_PREFS_KEY !== 'undefined' ? APP_PREFS_KEY : 'tornadonet.app.prefs.v1';
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  // app.js declares these with const, so they live in the shared global scope, not on window.
  const appS = () => (typeof S !== 'undefined' ? S : null);
  const appAuth = () => (typeof AUTH !== 'undefined' ? AUTH : null);

  /* ---------------- Platform keys ---------------- */
  // Shortcuts accept both ⌘ and Ctrl (see onKey); labels follow the user's OS.
  const IS_MAC = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
  const kbd = (s) => (IS_MAC ? s : String(s).replace(/⌘/g, 'Ctrl+'));
  function localizeKeys(scope) {
    if (IS_MAC) return;
    (scope || document).querySelectorAll('kbd, [title*="⌘"], [aria-label*="⌘"]').forEach((el) => {
      if (el.tagName === 'KBD' && el.textContent.includes('⌘')) el.textContent = kbd(el.textContent);
      ['title', 'aria-label'].forEach((a) => { const v = el.getAttribute(a); if (v && v.includes('⌘')) el.setAttribute(a, kbd(v)); });
    });
  }

  /* ---------------- Navigation ---------------- */
  const legacyNav = window.nav;
  let routing = false;

  function markActive(route) {
    document.querySelectorAll('[data-route]').forEach((el) => {
      if (el.dataset.route === route) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    // "More" tab is current for anything not on the tab bar
    const onTabbar = ['survey', 'analyze', 'assistant', 'report'].includes(route);
    const more = document.querySelector('.tab[data-route="more"]');
    if (more) { if (!onTabbar) more.setAttribute('aria-current', 'page'); else more.removeAttribute('aria-current'); }
    document.title = (TITLES[route] ? TITLES[route] + ' – ' : '') + 'TORAL';
  }

  function nav(view) {
    const route = ALIASES[view] || VIEW_TO_ROUTE[view] || view;
    const legacy = ROUTES[route] || view;
    if (!document.getElementById('v-' + legacy)) return;
    try {
      legacyNav(legacy);
    } finally {
      // Keep the shell in sync even if a view's own setup throws.
      markActive(route);
      closeMenus();
      syncWakeLock();
      try { enhanceA11y(document.getElementById('v-' + legacy)); } catch (_) {}
      // Charts drawn while their view was hidden have zero size; resize them once the view is visible.
      requestAnimationFrame(() => { try { Object.values(window.Chart?.instances || {}).forEach((c) => c.resize()); } catch (_) {} });
      const hash = '#/' + route;
      if (!routing && location.hash !== hash) {
        try { history.pushState(null, '', hash); } catch (_) { location.hash = hash; }
      }
    }
  }
  window.nav = nav;

  function routeFromHash() {
    const m = /^#\/([a-z-]+)/.exec(location.hash || '');
    const r = m && (ALIASES[m[1]] || m[1]);
    return r && ROUTES[r] ? r : null;
  }
  function applyHash() {
    const route = routeFromHash();
    if (!route) return false;
    routing = true;
    try { nav(route); } finally { routing = false; }
    return true;
  }
  window.addEventListener('popstate', applyHash);
  window.addEventListener('hashchange', applyHash);

  /* ---------------- Menus ---------------- */
  let openMenu = null;
  function closeMenus() {
    document.querySelectorAll('.menu').forEach((m) => m.classList.add('hidden'));
    document.querySelectorAll('[aria-expanded="true"][aria-haspopup]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    openMenu = null;
  }
  function placeMenu(menu, anchor) {
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const vw = window.innerWidth, vh = window.innerHeight;
    menu.style.top = menu.style.bottom = 'auto';
    let left;
    if (anchor.closest('.tabbar')) {                    // phone: above the tab bar, right-aligned
      left = vw - mw - 8;
      menu.style.bottom = (vh - r.top + 8) + 'px';
    } else if (anchor.closest('.side-foot')) {          // sidebar footer: grow upward from the anchor
      const rail = r.width < 80;
      left = rail ? r.right + 8 : r.left;
      menu.style.bottom = (rail ? vh - r.bottom : vh - r.top + 6) + 'px';
    } else {
      left = r.left;
      menu.style.top = (r.bottom + 6) + 'px';
    }
    menu.style.left = Math.min(Math.max(8, left), vw - mw - 8) + 'px';
  }
  function toggleMenu(id, anchor) {
    const menu = $(id);
    if (!menu) return;
    const wasOpen = openMenu === menu;
    closeMenus();
    if (wasOpen) return;
    if (id === 'account-menu') syncAppearanceControls();
    menu.classList.remove('hidden');
    placeMenu(menu, anchor);
    anchor?.setAttribute('aria-expanded', 'true');
    openMenu = menu;
  }
  document.addEventListener('pointerdown', (e) => {
    if (!openMenu) return;
    if (openMenu.contains(e.target) || e.target.closest('[aria-haspopup]')) return;
    closeMenus();
  });
  let lastW = window.innerWidth;
  window.addEventListener('resize', () => { if (window.innerWidth !== lastW) { lastW = window.innerWidth; closeMenus(); } });

  /* ---------------- Appearance and field mode ---------------- */
  function readPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch (_) { return {}; } }
  function writePref(key, value) {
    try { const p = readPrefs(); p[key] = value; localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (_) {}
  }
  function syncAppearanceControls() {
    const mode = root.dataset.themeMode || 'system';
    document.querySelectorAll('#appearance-seg [data-theme-mode]').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.themeMode === mode)));
    $('field-mode-item')?.setAttribute('aria-checked', String(root.hasAttribute('data-field')));
  }
  function setTheme(mode) {
    if (typeof setThemeMode === 'function') setThemeMode(mode);
    else { root.dataset.themeMode = mode; writePref('themeMode', mode); }
    syncAppearanceControls();
    if (typeof Chart !== 'undefined' && typeof initCharts === 'function' && appS()?.view === 'dashboard') {
      try { initCharts(); } catch (_) {}
    }
  }
  function setField(on) {
    if (on) root.setAttribute('data-field', ''); else root.removeAttribute('data-field');
    writePref('fieldMode', !!on);
    syncAppearanceControls();
    syncWakeLock();
  }
  function toggleField() { setField(!root.hasAttribute('data-field')); }

  /* Field mode keeps the screen on while surveying (Wake Lock API; silently skipped if unsupported). */
  let wakeLock = null;
  async function syncWakeLock() {
    const want = root.hasAttribute('data-field') && document.visibilityState === 'visible' && appS()?.view === 'replay';
    try {
      if (want && !wakeLock && 'wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (_) { wakeLock = null; }
    root.toggleAttribute('data-awake', !!wakeLock);
  }
  document.addEventListener('visibilitychange', syncWakeLock);

  /* ---------------- Connection indicator ---------------- */
  function setConn(state, label, detail) {
    const dot = $('conn-dot'), lbl = $('conn-label'), row = $('conn-row');
    if (dot) dot.dataset.state = state;
    if (lbl) lbl.textContent = label;
    if (row) row.title = detail || label;
    const mdot = $('conn-menu-dot'), mtxt = $('conn-menu-text');
    if (mdot) mdot.className = 'dot ' + (state === 'ok' ? 'dg' : state === 'error' ? 'dr' : 'dy');
    if (mtxt) mtxt.textContent = detail || label;
  }
  // Mirror the connection state that testConn() writes into Settings (#conn-st).
  // Observing the element works regardless of script order or who triggered the test.
  function syncConnFromSettings() {
    const st = $('conn-st'); if (!st) return;
    const url = ($('api-url')?.value.trim() || '').replace(/^https?:\/\//, '');
    const s = appS();
    if (st.querySelector('.dot.dg')) {
      const dev = (s && (s._deviceName || s._deviceLabel)) || 'server';
      setConn('ok', 'Connected', `Connected to ${url} (${dev})`);
    } else if (st.querySelector('.dot.dr') || /fail|unexpected/i.test(st.textContent)) {
      setConn('error', 'Offline', `Can't reach ${url || 'the server'}. Running in simulation mode and retrying.`);
    } else if (st.querySelector('.spinner')) {
      setConn('pending', 'Connecting…', 'Connecting to the detection server…');
    }
  }
  const connSt = $('conn-st');
  if (connSt) new MutationObserver(syncConnFromSettings).observe(connSt, { childList: true, subtree: true, characterData: true });

  /* ---------------- Command palette ---------------- */
  const COMMANDS = [
    { group: 'Go to', label: 'Analyze', icon: 'scan', hint: 'G A', run: () => nav('analyze'), keys: 'assess detect image' },
    { group: 'Go to', label: 'Survey', icon: 'map', hint: 'G S', run: () => nav('survey'), keys: 'map geosurvey field' },
    { group: 'Go to', label: 'Assistant', icon: 'chat', run: () => nav('assistant'), keys: 'chat ai triage' },
    { group: 'Actions', label: 'Ask Assistant here', icon: 'chat', hint: '⌘J', run: () => window.AssistantView?.openDrawer(), keys: 'chat ai slide over panel' },
    { group: 'Go to', label: 'Report', icon: 'file', hint: 'G R', run: () => nav('report'), keys: 'pdf export' },
    { group: 'Go to', label: 'Overview', icon: 'chart', run: () => nav('overview'), keys: 'dashboard statistics charts' },
    { group: 'Go to', label: 'Cases', icon: 'inbox', run: () => nav('cases'), keys: 'casework sessions incidents' },
    { group: 'Go to', label: 'About the models', icon: 'info', run: () => { nav('settings'); setTimeout(() => window.SettingsView?.go('set-about'), 60); }, keys: 'models research toral paper results benchmarks' },
    { group: 'Go to', label: 'Settings', icon: 'settings', hint: '⌘,', run: () => nav('settings'), keys: 'preferences api keys endpoint' },
    { group: 'Go to', label: 'Users and roles', icon: 'users', run: () => nav('users'), keys: 'admin team', when: () => appAuth()?.user?.role === 'admin' },
    { group: 'Actions', label: 'Reconnect to server', icon: 'refresh', run: () => window.autoConnect?.(), keys: 'connection test backend' },
    { group: 'Actions', label: 'Sign in…', icon: 'login', run: () => window.openAccessGate?.(), when: () => !appAuth()?.user, keys: 'login account' },
    { group: 'Actions', label: 'Sign out', icon: 'logout', run: () => window.logoutUser?.(), when: () => !!appAuth()?.user, keys: 'logout' },
    { group: 'Appearance', label: 'Use light appearance', icon: 'sun', run: () => setTheme('light'), keys: 'theme' },
    { group: 'Appearance', label: 'Use dark appearance', icon: 'moon', run: () => setTheme('dark'), keys: 'theme night' },
    { group: 'Appearance', label: 'Match system appearance', icon: 'monitor', run: () => setTheme('system'), keys: 'theme auto' },
    { group: 'Appearance', label: 'Toggle field mode', icon: 'sun', run: toggleField, keys: 'outdoor large contrast touch' },
    { group: 'Appearance', label: 'Toggle sidebar', icon: 'sidebar', hint: '⌘\\', run: () => window.toggleSidebarCollapse?.(), keys: 'collapse rail' },
  ];
  let paletteItems = [], paletteIndex = 0;
  function renderPalette() {
    const q = ($('palette-q')?.value || '').trim().toLowerCase();
    const list = $('palette-list');
    paletteItems = COMMANDS.filter((c) => (!c.when || c.when()) &&
      (!q || (c.label + ' ' + (c.keys || '') + ' ' + c.group).toLowerCase().includes(q)));
    paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
    if (!paletteItems.length) { list.innerHTML = '<div class="palette-empty">No matches</div>'; return; }
    let html = '', group = '';
    paletteItems.forEach((c, i) => {
      if (c.group !== group) { group = c.group; html += `<div class="palette-group">${group}</div>`; }
      html += `<div class="palette-item" role="option" id="pal-${i}" data-i="${i}" aria-selected="${i === paletteIndex}">` +
        `<svg class="i"><use href="#i-${c.icon}"/></svg><span>${c.label}</span>${c.hint ? `<span class="hint">${kbd(c.hint)}</span>` : ''}</div>`;
    });
    list.innerHTML = html;
    $('pal-' + paletteIndex)?.scrollIntoView({ block: 'nearest' });
  }
  function openPalette() {
    closeMenus();
    const p = $('palette'); if (!p) return;
    p.classList.remove('hidden');
    const q = $('palette-q'); q.value = ''; paletteIndex = 0; renderPalette();
    setTimeout(() => q.focus(), 0);
  }
  function closePalette() { $('palette')?.classList.add('hidden'); }
  function runPalette(i) {
    const c = paletteItems[i]; if (!c) return;
    closePalette(); c.run();
  }
  const q = $('palette-q');
  if (q) {
    q.addEventListener('input', () => { paletteIndex = 0; renderPalette(); });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); paletteIndex = Math.min(paletteIndex + 1, paletteItems.length - 1); renderPalette(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); paletteIndex = Math.max(paletteIndex - 1, 0); renderPalette(); }
      else if (e.key === 'Enter') { e.preventDefault(); runPalette(paletteIndex); }
    });
  }
  $('palette-list')?.addEventListener('click', (e) => {
    const item = e.target.closest('.palette-item'); if (item) runPalette(+item.dataset.i);
  });
  $('palette-list')?.addEventListener('mousemove', (e) => {
    const item = e.target.closest('.palette-item');
    if (item && +item.dataset.i !== paletteIndex) { paletteIndex = +item.dataset.i; renderPalette(); }
  });

  /* ---------------- Keyboard ---------------- */
  let gPending = 0;
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); $('palette')?.classList.contains('hidden') ? openPalette() : closePalette(); return; }
    if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); window.AssistantView ? AssistantView.toggleDrawer() : nav('assistant'); return; }
    if (mod && e.key === ',') { e.preventDefault(); nav('settings'); return; }
    if (mod && e.key === '\\') { e.preventDefault(); window.toggleSidebarCollapse?.(); return; }
    if (e.key === 'Escape') {
      if (!$('palette')?.classList.contains('hidden')) { closePalette(); return; }
      if (openMenu) { closeMenus(); return; }
      if (!$('access-gate')?.classList.contains('hidden')) { window.closeAccessGate?.(); return; }
    }
    if (typing || mod || e.altKey) return;
    if (e.key === 'g') { gPending = Date.now(); return; }
    if (gPending && Date.now() - gPending < 1200) {
      const map = { s: 'survey', m: 'survey', a: 'analyze', r: 'report', c: 'cases', o: 'overview', ',': 'settings' };
      if (map[e.key]) { e.preventDefault(); nav(map[e.key]); }
      gPending = 0;
    }
  });

  /* ---------------- Toast ---------------- */
  // action: optional { label, run } shown as a button in the toast.
  function toast(message, ms = 3200, action) {
    const region = $('toast-region'); if (!region) return;
    const el = document.createElement('div');
    el.className = 'toast';
    const text = document.createElement('span'); text.textContent = message; el.appendChild(text);
    if (action && action.label && typeof action.run === 'function') {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
      b.onclick = () => { el.remove(); action.run(); };
      el.appendChild(b);
    }
    region.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  /* ---------------- Accessibility for older controls ---------------- */
  // Older markup uses <div class="tog"> switches, <div class="pc"> choices and fields whose visible
  // label is a sibling <div>. Give them roles, names, state and keyboard support.
  function labelFor(el) {
    const row = el.closest('.set-row, .srow, .rp-row, .sv-vlm-hdr, .az-ai-head, .live-seg, .field, div');
    const t = row && row.querySelector('.set-row-t, .skey, .rp-row-t, .sv-vlm-title, .az-ai-title, .live-seg-lbl, .field-label');
    if (t) return (t.childNodes[0]?.textContent || t.textContent).trim();
    let prev = el.previousElementSibling;
    while (prev && !prev.textContent.trim()) prev = prev.previousElementSibling;
    if (prev && prev.textContent.trim().length < 80) return prev.textContent.trim().replace(/\s+/g, ' ');
    const parentPrev = el.parentElement?.previousElementSibling;
    return parentPrev && parentPrev.textContent.trim().length < 80 ? parentPrev.textContent.trim().replace(/\s+/g, ' ') : '';
  }
  function enhanceA11y(root = document) {
    root.querySelectorAll('.tog').forEach((t) => {
      if (!t.hasAttribute('role')) t.setAttribute('role', 'switch');
      if (t.tabIndex < 0) t.tabIndex = 0;
      t.setAttribute('aria-checked', String(t.classList.contains('on')));
      if (!t.getAttribute('aria-label')) { const l = labelFor(t); if (l) t.setAttribute('aria-label', l); }
    });
    root.querySelectorAll('.pc').forEach((c) => {
      c.setAttribute('role', 'radio'); if (c.tabIndex < 0) c.tabIndex = 0;
      c.setAttribute('aria-checked', String(c.classList.contains('sel')));
    });
    root.querySelectorAll('input:not([type="hidden"]):not([type="file"]):not([aria-label]), select:not([aria-label]), textarea:not([aria-label])').forEach((f) => {
      if ((f.id && document.querySelector(`label[for="${f.id}"]`)) || f.closest('label')) return;
      const l = labelFor(f) || f.placeholder || f.title;
      if (l) f.setAttribute('aria-label', l.replace(/[:\s]+$/, ''));
    });
  }
  new MutationObserver((muts) => {
    for (const m of muts) {
      const el = m.target;
      if (el.classList?.contains('tog')) el.setAttribute('aria-checked', String(el.classList.contains('on')));
      else if (el.classList?.contains('pc')) el.setAttribute('aria-checked', String(el.classList.contains('sel')));
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if ((e.key === ' ' || e.key === 'Enter') && el.matches?.('.tog, .pc, [role="switch"]:not(button), [role="radio"]:not(button)')) {
      e.preventDefault(); el.click();
    }
  });

  /* ---------------- Boot ---------------- */
  function boot() {
    if (readPrefs().fieldMode) root.setAttribute('data-field', '');
    enhanceA11y();
    localizeKeys();
    syncAppearanceControls();
    syncConnFromSettings();
    if (!applyHash()) {
      const current = appS()?.view;
      markActive(VIEW_TO_ROUTE[current] || DEFAULT_ROUTE);
      const home = root.hasAttribute('data-field') ? 'survey' : DEFAULT_ROUTE;  // field mode starts on Survey
      routing = true; nav(home); routing = false;
      try { history.replaceState(null, '', '#/' + home); } catch (_) {}
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.Shell = { IS_MAC, kbd, localizeKeys, syncWakeLock, enhanceA11y, nav, toggleMenu, closeMenus, openPalette, closePalette, setTheme, toggleField, setField, toast, ROUTES };
})();
