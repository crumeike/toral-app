/* TORAL: Settings. Section navigation, provider key status from the server, field mode switch. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const view = $('v-settings'), scroller = $('set-scroll');
  if (!view) return;

  // One section at a time (System Settings style): the list on the left picks what the pane shows.
  function go(id) {
    const el = $(id); if (!el) return;
    view.querySelectorAll('.set-sec').forEach((sec) => sec.classList.toggle('active', sec === el));
    scroller.scrollTop = 0;
    mark(id);
    if (!view.classList.contains('hidden')) { try { history.replaceState(null, '', '#/settings/' + id.replace('set-', '')); } catch (_) {} }
  }
  function mark(id) {
    view.querySelectorAll('.set-nav-item[data-target]').forEach((b) => b.classList.toggle('active', b.dataset.target === id));
  }
  const LABEL = { ok: 'Ready', rejected: 'Add a key', missing: 'Add a key', unreachable: 'Offline', error: 'Add a key' };
  let checked = 0;
  async function checkProviders(force) {
    if (!force && Date.now() - checked < 60000) return;
    const url = ($('api-url')?.value || '').trim(); if (!url) return;
    try {
      const r = await fetch(`${url}/ops/providers`); if (!r.ok) return;
      const { providers } = await r.json();
      checked = Date.now();
      Object.entries(providers || {}).forEach(([p, info]) => {
        const st = view.querySelector(`[data-status-for="${p}"]`);
        if (st) {
          st.textContent = LABEL[info.status] || info.status;
          st.dataset.state = info.status === 'ok' ? 'ok' : 'none';
          st.title = info.http ? `Provider answered HTTP ${info.http}` : '';
        }
        const note = view.querySelector(`[data-keynote-for="${p}"]`);
        if (note) note.textContent = info.status === 'ok' ? 'Optional. The server already has a working key.'
          : 'Paste your own key to use this provider. It stays in this browser.';
      });
      const ol = view.querySelector('[data-status-for="ollama"]');
      if (ol) { ol.textContent = 'On this computer'; ol.dataset.state = 'none'; }
      ['gpt4o', 'gemini', 'grok'].forEach((p) => loadModels(p, (providers || {})[p]?.status === 'ok'));
      if (force) window.Shell?.toast('Provider keys checked');
    } catch (_) {}
  }
  // Model list per provider, read from the provider with the key in this browser or the server's key.
  const KEY_FIELD = { gpt4o: 'k-openai', gemini: 'k-gemini', grok: 'k-grok' };
  async function loadModels(p, serverKeyOk) {
    const sel = $('m-' + p), note = $('m-note-' + p); if (!sel) return;
    const url = ($('api-url')?.value || '').trim();
    const key = ($(KEY_FIELD[p])?.value || '').trim();
    const saved = localStorage.getItem('toral.model.' + p) || '';
    if (!key && !serverKeyOk) { note.textContent = "Add a key to list this provider's models."; return; }
    try {
      const r = await fetch(`${url}/ops/models?provider=${p}`, { headers: key ? { 'X-Provider-Key': key } : {} });
      const d = await r.json();
      if (!r.ok) { note.textContent = d.detail || 'Could not list models with this key.'; return; }
      sel.innerHTML = `<option value="">Newest available (automatic: ${d.default})</option>` +
        d.models.map((m) => `<option value="${m}">${m}</option>`).join('');
      sel.value = d.models.includes(saved) ? saved : '';
      note.textContent = `${d.models.length} models available with this key.`;
    } catch (_) { note.textContent = 'Could not reach the server.'; }
  }
  document.querySelectorAll('[data-model-for]').forEach((sel) => sel.addEventListener('change', () => {
    const p = sel.dataset.modelFor;
    if (sel.value) localStorage.setItem('toral.model.' + p, sel.value); else localStorage.removeItem('toral.model.' + p);
    window.Shell?.toast(sel.value ? `${p === 'gpt4o' ? 'OpenAI' : p === 'gemini' ? 'Gemini' : 'xAI'} will use ${sel.value}` : 'Using the newest available model');
  }));
  Object.entries(KEY_FIELD).forEach(([p, id]) => $(id)?.addEventListener('change', () => loadModels(p, false)));
  function syncField() {
    const on = document.documentElement.hasAttribute('data-field');
    $('set-field-switch')?.setAttribute('aria-checked', String(on));
  }
  // Mirror the admin-only "Users and roles" entry from the account menu.
  const adminBtn = $('nav-admin-btn');
  const syncAdmin = () => $('set-nav-users')?.classList.toggle('hidden', adminBtn?.classList.contains('hidden') !== false);
  if (adminBtn) new MutationObserver(syncAdmin).observe(adminBtn, { attributes: true, attributeFilter: ['class'] });

  new MutationObserver(() => {
    if (!view.classList.contains('hidden')) { checkProviders(false); syncField(); syncAdmin(); }
  }).observe(view, { attributes: true, attributeFilter: ['class'] });
  const fromHash = /#\/settings\/([a-z]+)/.exec(location.hash);
  go(fromHash && $('set-' + fromHash[1]) ? 'set-' + fromHash[1] : 'set-account'); syncField(); syncAdmin();
  // Links to a section (#/settings/about) work after load too, not only on first open.
  window.addEventListener('hashchange', () => {
    const m = /#\/settings\/([a-z]+)/.exec(location.hash);
    if (m && $('set-' + m[1])) go('set-' + m[1]);
  });

  window.SettingsView = { go, checkProviders, syncField };
})();
