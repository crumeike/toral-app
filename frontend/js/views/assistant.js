/* TORAL: Assistant. Adds the empty state with suggestions, message actions, the context
   chip/popover and the ⌘J slide-over on top of the chat logic in app.js (sendMsg, addMsg,
   renderChatThread …). The chat DOM (#asst-chat) is moved, not copied, so all ids stay unique. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const view = $('v-assistant'), chat = $('asst-chat'), home = $('asst-home');
  if (!view || !chat) return;

  const SUGGESTIONS = [
    ['How many critical structures were found?', 'DS3 and DS4 counts and what they mean for safety',
      'How many DS3 and DS4 buildings were detected this session and what are the safety implications?'],
    ['What should responders prioritize first?', 'Turn the damage distribution into actions',
      'What should responders prioritize first given the detected damage distribution?'],
    ['What does DS3 look like on a wood-frame house?', 'Visible indicators from the T1–T5 matrix',
      'Explain what DS3 damage looks like for a T1–T5 wood frame building.'],
    ['How sure is TORAL about these ratings?', 'Confidence, and which buildings to verify on site',
      'How confident is TORAL in these damage ratings, and which buildings should be verified on site first?'],
  ];

  /* ---------- Personalization (stored on this device) ---------- */
  const PZ_KEY = 'toral.assistant.profile.v1';
  const PZ_DEFAULT = { name: '', role: '', style: 'balanced', language: '', instructions: '', claudeThink: true, localThinking: false };
  function profile() {
    try { return { ...PZ_DEFAULT, ...JSON.parse(localStorage.getItem(PZ_KEY) || '{}') }; } catch (_) { return { ...PZ_DEFAULT }; }
  }
  function setStyleSeg(style) {
    document.querySelectorAll('#pz-style [data-style]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.style === style)));
  }
  document.getElementById('pz-style')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-style]'); if (b) setStyleSeg(b.dataset.style);
  });
  function openPersonalize() {
    const p = profile();
    $('pz-name').value = p.name; $('pz-role').value = p.role; $('pz-language').value = p.language;
    $('pz-instructions').value = p.instructions; setStyleSeg(p.style);
    $('asst-personalize').classList.remove('hidden');
    setTimeout(() => $('pz-name').focus(), 50);
  }
  function closePersonalize() { $('asst-personalize').classList.add('hidden'); }
  function savePersonalize() {
    const style = document.querySelector('#pz-style [aria-checked="true"]')?.dataset.style || 'balanced';
    const p = {
      name: $('pz-name').value.trim(), role: $('pz-role').value, style,
      language: $('pz-language').value.trim(), instructions: $('pz-instructions').value.trim(),
      claudeThink: profile().claudeThink, localThinking: profile().localThinking,
    };
    localStorage.setItem(PZ_KEY, JSON.stringify(p));
    closePersonalize();
    syncPersonalizeBtn();
    if (!threadLength()) renderEmpty();
    window.Shell?.toast('Assistant preferences saved');
  }
  function resetPersonalize() {
    localStorage.removeItem(PZ_KEY);
    openPersonalize();
  }
  function syncPersonalizeBtn() {
    const p = profile();
    const custom = p.name || p.role || p.language || p.instructions || p.style !== 'balanced';
    document.querySelectorAll('#asst-personalize-btn, .asst-drawer .pz-btn').forEach((b) => b.classList.toggle('on', !!custom));
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('asst-personalize')?.classList.contains('hidden')) { e.stopImmediatePropagation(); closePersonalize(); }
  });

  /* ---------- Empty state ---------- */
  function threadLength() {
    try { return getActiveChatThread().length; } catch (_) { return 0; }
  }
  function greeting() {
    const n = profile().name;
    const safe = n ? n.replace(/[&<>"']/g, '') : '';
    return safe ? `What do you want to know, ${safe}?` : 'What do you want to know?';
  }
  function renderEmpty() {
    const box = $('chat-msgs');
    if (!box || threadLength()) return;
    box.innerHTML = `<div class="asst-empty">
      <svg class="brand-mark" aria-hidden="true"><use href="#toral-mark"/></svg>
      <h2>${greeting()}</h2>
      <p>Answers use your current session, the IN-CORE damage criteria and the TORAL knowledge base.</p>
      <div class="asst-suggest">${SUGGESTIONS.map(([t, s], i) =>
        `<button type="button" data-suggest="${i}"><b>${t}</b><span>${s}</span></button>`).join('')}</div>
    </div>`;
  }
  $('chat-msgs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-suggest]');
    if (!b) return;
    const inp = $('chat-in');
    inp.value = SUGGESTIONS[+b.dataset.suggest][2];
    autoResizeChatInput(inp);
    sendMsg();
  });
  // When the first message is sent, clear the empty state before app.js appends to the box.
  const legacySend = window.sendMsg;
  window.sendMsg = function () {
    const box = $('chat-msgs');
    if (box?.querySelector('.asst-empty') && $('chat-in')?.value.trim()) box.innerHTML = '';
    return legacySend.apply(this, arguments);
  };
  const legacyRender = window.renderChatThread;
  window.renderChatThread = function () {
    const r = legacyRender.apply(this, arguments);
    renderEmpty();
    return r;
  };

  /* ---------- Message actions: copy ---------- */
  function decorate(node) {
    if (!(node instanceof HTMLElement) || !node.classList.contains('cm') || !node.classList.contains('a')) return;
    if (node.querySelector('.cm-actions') || node.querySelector('.pulse')) return;
    const bar = document.createElement('div');
    bar.className = 'cm-actions';
    bar.innerHTML = '<button class="icon-btn" title="Copy" aria-label="Copy reply"><svg class="i"><use href="#i-file"/></svg></button>';
    bar.firstChild.addEventListener('click', async () => {
      const text = node.querySelector('.cb')?.innerText || '';
      try { await navigator.clipboard.writeText(text); window.Shell?.toast('Copied'); } catch (_) {}
    });
    node.appendChild(bar);
  }
  new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => {
    decorate(n);
    // The thinking bubble is replaced by the reply; scroll the column, not the old box.
    const sc = $('asst-scroll') && chat.querySelector('.asst-scroll');
    if (sc) sc.scrollTop = sc.scrollHeight;
  }))).observe($('chat-msgs'), { childList: true });

  /* ---------- Context chip ---------- */
  function syncContext() {
    const src = $('ctx-source')?.textContent || 'Assess';
    const imgs = $('ctx-i')?.textContent || '0';
    const label = /survey/i.test(src) ? 'Map survey' : 'Analyze';
    const n = +imgs;
    $('asst-ctx-chip-text').textContent = `Using ${label}, ${n ? `${n} image${n === 1 ? '' : 's'}` : 'no imagery yet'}`;
    const isSurvey = label === 'Map survey';
    $('asst-ctx-assess')?.classList.toggle('active', !isSurvey);
    $('asst-ctx-survey')?.classList.toggle('active', isSurvey);
  }
  ['ctx-source', 'ctx-i'].forEach((id) => {
    const el = $(id); if (el) new MutationObserver(syncContext).observe(el, { childList: true, characterData: true, subtree: true });
  });
  const pop = $('asst-ctx-pop');
  document.getElementById('app')?.appendChild(pop); // outside the view, so it works in the slide-over too
  function toggleContext(anchor) {
    if (!pop.classList.contains('hidden')) { pop.classList.add('hidden'); return; }
    window.Shell?.closeMenus();
    syncContext();
    pop.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    pop.style.top = 'auto';
    pop.style.left = Math.min(Math.max(8, r.left), window.innerWidth - pop.offsetWidth - 8) + 'px';
    pop.style.bottom = (window.innerHeight - r.top + 8) + 'px';
  }
  document.addEventListener('pointerdown', (e) => {
    if (!pop.classList.contains('hidden') && !pop.contains(e.target) && !e.target.closest('#asst-ctx-chip')) pop.classList.add('hidden');
  });

  /* ---------- Slide-over ---------- */
  const drawer = document.createElement('aside');
  drawer.className = 'asst-drawer';
  drawer.id = 'asst-drawer';
  drawer.setAttribute('aria-label', 'Assistant');
  drawer.innerHTML = `<div class="asst-drawer-head"><span class="t">Assistant</span>
    <button class="icon-btn" title="Chat history" aria-label="Chat history" data-act="history"><svg class="i"><use href="#i-clock"/></svg></button>
    <button class="icon-btn pz-btn" title="Personalize the assistant" aria-label="Personalize the assistant" data-act="personalize"><svg class="i"><use href="#i-sliders"/></svg></button>
    <button class="icon-btn" title="New chat" aria-label="New chat" data-act="new"><svg class="i"><use href="#i-plus"/></svg></button>
    <button class="icon-btn" title="Open full view" aria-label="Open full view" data-act="full"><svg class="i"><use href="#i-sidebar"/></svg></button>
    <button class="icon-btn" title="Close (Esc)" aria-label="Close assistant" data-act="close"><svg class="i"><use href="#i-x"/></svg></button></div>
    <div class="asst-drawer-body"></div>`;
  document.getElementById('app')?.appendChild(drawer);
  const drawerBody = drawer.querySelector('.asst-drawer-body');
  const isOpen = () => drawer.classList.contains('open');

  function currentView() { return (typeof S !== 'undefined' && S.view) || ''; }
  function openDrawer(context) {
    if (currentView() === 'assistant') { $('chat-in')?.focus(); return; }
    // An explicit context (from "Ask Assistant" on a page) wins; otherwise use the page on screen.
    if (typeof setActiveContext === 'function') {
      if (context === 'survey' || context === 'assess') setActiveContext(context);
      else if (currentView() === 'replay') setActiveContext('survey');
      else if (currentView() === 'assess') setActiveContext('assess');
    }
    drawerBody.appendChild(chat);
    window.renderChatThread?.();
    try { refreshContextUI(); } catch (_) {}
    syncContext();
    drawer.classList.add('open');
    setTimeout(() => $('chat-in')?.focus(), 60);
  }
  function closeDrawer() {
    if (!isOpen()) return;
    drawer.classList.remove('open');
    pop.classList.add('hidden');
    setTimeout(() => { if (!isOpen()) home.appendChild(chat); }, 320);
  }
  function toggleDrawer() { isOpen() ? closeDrawer() : openDrawer(); }
  drawer.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') closeDrawer();
    if (act === 'history') openHistory();
    if (act === 'personalize') openPersonalize();
    if (act === 'new') window.clearChat?.();
    if (act === 'full') { drawer.classList.remove('open'); home.appendChild(chat); nav('assistant'); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen() && pop.classList.contains('hidden') && !document.querySelector('#asst-personalize:not(.hidden), #asst-history:not(.hidden)')) closeDrawer();
  });
  // Going to the full Assistant view always brings the chat home.
  new MutationObserver(() => {
    if (!view.classList.contains('hidden')) {
      if (isOpen()) drawer.classList.remove('open');
      if (chat.parentElement !== home) home.appendChild(chat);
      syncContext();
    }
  }).observe(view, { attributes: true, attributeFilter: ['class'] });

  /* ---------- Attachments: page contents, screenshot, analyzed image, image file ---------- */
  const VIEW_TITLES = { replay: 'Survey', assess: 'Analyze', report: 'Report', dashboard: 'Overview', cases: 'Cases', research: 'Models & Data', settings: 'Settings', admin: 'Users' };
  let lastView = 'replay';
  let pending = { text: '', file: null, labels: [], thumb: '', preview: '' };
  const legacyNav = window.nav;
  window.nav = function (v) {
    const r = legacyNav.apply(this, arguments);
    const cur = (typeof S !== 'undefined' && S.view) || '';
    if (cur && cur !== 'assistant') lastView = cur;
    return r;
  };
  function targetView() {
    const cur = (typeof S !== 'undefined' && S.view) || '';
    return cur && cur !== 'assistant' ? cur : lastView;
  }
  function pageText(viewId) {
    const el = $('v-' + viewId); if (!el) return '';
    // Prefer the content areas over toolbars.
    const parts = [...el.querySelectorAll('.mp-body, .az-inspector, .az-stage-bar, #rpt-body, .page, .rp-inspector')]
      .filter((n) => !n.closest('.hidden'));
    const src = parts.length ? parts : [el];
    const clone = document.createElement('div');
    src.forEach((n) => { const c = n.cloneNode(true); c.querySelectorAll('select, button, input, textarea, svg, .menu').forEach((x) => x.remove()); clone.appendChild(c); });
    clone.style.cssText = 'position:fixed;left:-99999px;top:0;width:800px';
    document.body.appendChild(clone);
    const t = clone.innerText.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    clone.remove();
    return t.slice(0, 8000);
  }
  function renderChips() {
    const box = $('asst-attachments');
    box.hidden = !pending.labels.length;
    box.innerHTML = pending.labels.map((l, i) =>
      `<span class="att-chip">${pending.thumb && l.kind === 'image' ? `<img src="${pending.thumb}" alt="">` : `<svg class="i i-sm"><use href="#i-${l.kind === 'image' ? 'image' : 'file'}"/></svg>`}` +
      `<span>${l.name}</span><button type="button" aria-label="Remove ${l.name}" data-rm="${i}"><svg class="i i-sm"><use href="#i-x"/></svg></button></span>`).join('');
  }
  $('asst-attachments')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    const l = pending.labels[+b.dataset.rm];
    if (l.kind === 'image') { pending.file = null; pending.thumb = ''; } else pending.text = '';
    pending.labels.splice(+b.dataset.rm, 1);
    renderChips();
  });
  // A downscaled copy kept with the message so the conversation can show it later (small enough to save).
  async function previewOf(blob, max = 1024) {
    try {
      const bmp = await createImageBitmap(blob);
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    } catch (_) { return ''; }
  }
  async function setImage(blob, name) {
    pending.preview = await previewOf(blob);
    pending.file = new File([blob], name.replace(/\s+/g, '-').toLowerCase() + '.jpg', { type: blob.type || 'image/jpeg' });
    pending.labels = pending.labels.filter((l) => l.kind !== 'image').concat({ kind: 'image', name });
    if (pending.thumb) URL.revokeObjectURL(pending.thumb);
    pending.thumb = URL.createObjectURL(blob);
    renderChips(); $('chat-in')?.focus();
  }
  function attachPage() {
    const v = targetView(), title = VIEW_TITLES[v] || 'Page';
    const text = pageText(v);
    if (!text) { window.Shell?.toast('Nothing to attach on this page yet'); return; }
    pending.text = `Contents of the ${title} page as currently shown in TORAL:\n${text}`;
    pending.labels = pending.labels.filter((l) => l.kind !== 'text').concat({ kind: 'text', name: `${title} page` });
    renderChips(); $('chat-in')?.focus();
  }
  function attachCanvas() {
    const c = $('det-canvas');
    if (!c || !c.width || $('preview-wrap')?.classList.contains('hidden')) { window.Shell?.toast('Analyze an image first'); return; }
    c.toBlob((b) => b && setImage(b, 'Analyzed image'), 'image/jpeg', 0.9);
  }
  async function attachScreenshot() {
    if (!navigator.mediaDevices?.getDisplayMedia) { window.Shell?.toast('Screenshots are not supported in this browser'); return; }
    const title = VIEW_TITLES[targetView()] || 'Page';
    const drawerWasOpen = isOpen();
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' });
      if (drawerWasOpen) drawer.classList.add('capturing');
      await new Promise((r) => setTimeout(r, 450)); // let the slide-over hide and the frame settle
      const video = document.createElement('video');
      video.srcObject = stream; video.muted = true; await video.play();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const w = video.videoWidth, h = video.videoHeight, scale = Math.min(1, 1600 / w);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      if (blob) setImage(blob, `${title} screenshot`);
    } catch (err) {
      if (err?.name !== 'NotAllowedError') window.Shell?.toast('Could not take a screenshot');
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      drawer.classList.remove('capturing');
    }
  }
  function attachFile(f) {
    if (!f) return;
    if (!/^image\//.test(f.type)) { window.Shell?.toast('Choose an image file'); return; }
    setImage(f, f.name.replace(/\.[^.]+$/, '').slice(0, 40));
  }
  const attachMenu = $('asst-attach-menu');
  document.getElementById('app')?.appendChild(attachMenu);
  function toggleAttachMenu(anchor) {
    if (!attachMenu.classList.contains('hidden')) { attachMenu.classList.add('hidden'); return; }
    window.Shell?.closeMenus();
    const v = targetView(), title = VIEW_TITLES[v] || 'page';
    $('am-page-title').textContent = `${title} page contents`;
    $('am-page-sub').textContent = (typeof S !== 'undefined' && S.view === 'assistant') ? 'The last page you viewed, as text' : 'The text on this page';
    const onPage = (typeof S !== 'undefined' && S.view !== 'assistant');
    const shot = attachMenu.querySelector('[data-attach="screenshot"]');
    shot.disabled = !onPage;
    $('am-shot-sub').textContent = onPage ? 'Your browser asks to share this tab' : `Open the Assistant over a page (${window.Shell?.kbd?.('⌘J') || '⌘J'}) to capture it`;
    const c = $('det-canvas');
    attachMenu.querySelector('[data-attach="canvas"]').hidden = !(c && c.width && !$('preview-wrap')?.classList.contains('hidden'));
    attachMenu.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    attachMenu.style.top = 'auto';
    attachMenu.style.left = Math.min(Math.max(8, r.left), window.innerWidth - attachMenu.offsetWidth - 8) + 'px';
    attachMenu.style.bottom = (window.innerHeight - r.top + 8) + 'px';
  }
  attachMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-attach]'); if (!b || b.disabled) return;
    attachMenu.classList.add('hidden');
    ({ page: attachPage, screenshot: attachScreenshot, canvas: attachCanvas, file: () => $('asst-file').click() })[b.dataset.attach]();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!attachMenu.classList.contains('hidden') && !attachMenu.contains(e.target) && !e.target.closest('#asst-attach-btn')) attachMenu.classList.add('hidden');
  });
  function takeAttachments() {
    const items = pending.labels.map((l) => l.kind === 'image'
      ? { kind: 'image', name: l.name, src: pending.preview }
      : { kind: 'text', name: l.name, text: pending.text.slice(0, 6000) });
    const out = { text: pending.text, file: pending.file, labels: pending.labels.map((l) => l.name), items };
    if (pending.thumb) URL.revokeObjectURL(pending.thumb);
    pending = { text: '', file: null, labels: [], thumb: '', preview: '' };
    renderChips();
    return out;
  }
  function decorateUser(el, items) {
    if (!el || !items?.length) return;
    const row = document.createElement('div');
    row.className = 'cm-att';
    items.forEach((it) => {
      const item = typeof it === 'string' ? { kind: /screenshot|image/i.test(it) ? 'image' : 'text', name: it } : it;
      const b = document.createElement('button');
      b.type = 'button';
      if (item.kind === 'image' && item.src) {
        b.className = 'att-thumb'; b.title = item.name; b.setAttribute('aria-label', 'View ' + item.name);
        b.innerHTML = `<img src="${item.src}" alt="${item.name.replace(/"/g, '')}">`;
      } else {
        b.className = 'att-chip sm';
        b.innerHTML = `<svg class="i i-sm"><use href="#i-${item.kind === 'image' ? 'image' : 'file'}"/></svg><span></span>`;
        b.querySelector('span').textContent = item.name;
        if (!item.src && !item.text) b.disabled = true;
      }
      b.addEventListener('click', () => openViewer(item));
      row.appendChild(b);
    });
    el.insertBefore(row, el.querySelector('.cb'));
  }

  /* ---------- Attachment viewer ---------- */
  const viewer = document.createElement('div');
  viewer.className = 'att-viewer hidden';
  viewer.setAttribute('role', 'dialog'); viewer.setAttribute('aria-modal', 'true');
  viewer.innerHTML = `<div class="att-viewer-bar"><span class="att-viewer-title"></span><button class="icon-btn" aria-label="Close"><svg class="i"><use href="#i-x"/></svg></button></div><div class="att-viewer-body"></div>`;
  document.getElementById('app')?.appendChild(viewer);
  function openViewer(item) {
    if (!item.src && !item.text) return;
    viewer.querySelector('.att-viewer-title').textContent = item.name;
    const body = viewer.querySelector('.att-viewer-body');
    body.innerHTML = '';
    if (item.kind === 'image') { const img = new Image(); img.src = item.src; img.alt = item.name; body.appendChild(img); }
    else { const pre = document.createElement('pre'); pre.textContent = item.text; body.appendChild(pre); }
    viewer.classList.remove('hidden');
  }
  function closeViewer() { viewer.classList.add('hidden'); }
  viewer.addEventListener('click', (e) => { if (e.target === viewer || e.target.closest('.att-viewer-bar .icon-btn')) closeViewer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !viewer.classList.contains('hidden')) { e.stopPropagation(); closeViewer(); } }, true);

  /* ---------- Resets clear the matching conversation and what's on screen ---------- */
  function afterReset(fnName, clearAssessChat) {
    const orig = window[fnName];
    if (typeof orig !== 'function') return;
    window[fnName] = function () {
      const before = (typeof S !== 'undefined') ? S.results?.length : 0;
      const r = orig.apply(this, arguments);
      const done = () => {
        // clearAssess asks for confirmation; only clear the chat if the reset actually happened.
        if (clearAssessChat && typeof S !== 'undefined' && (S.results?.length || 0) === 0 && before !== undefined) { S.chat = []; S.chatThreads = {}; }
        try { window.renderChatThread(); refreshContextUI(); } catch (_) {}
        syncContext();
      };
      if (r && typeof r.then === 'function') r.then(done); else done();
      return r;
    };
  }
  afterReset('clearAssess', true);
  afterReset('resetReplay', false);
  afterReset('liveReset', false);
  afterReset('startBlankSession', false);

  /* ---------- Chat history ---------- */
  // Every conversation lives in a saved session (one thread per context and model). The list comes
  // from the server, so chats from other tabs and earlier days show up too.
  const hist = document.createElement('div');
  hist.className = 'sheet-backdrop hidden'; hist.id = 'asst-history';
  hist.setAttribute('role', 'dialog'); hist.setAttribute('aria-modal', 'true'); hist.setAttribute('aria-labelledby', 'asst-hist-title');
  hist.innerHTML = `<div class="sheet hist-sheet">
      <button type="button" class="icon-btn sheet-close" data-hist="close" aria-label="Close"><svg class="i"><use href="#i-x"/></svg></button>
      <h2 id="asst-hist-title">Chats</h2>
      <input class="input hist-q" id="hist-q" type="search" placeholder="Search chats" aria-label="Search chats" autocomplete="off">
      <div class="hist-list" id="hist-list" role="list"></div>
    </div>`;
  document.getElementById('app')?.appendChild(hist);
  let histItems = [];
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const apiBase = () => $('api-url')?.value.trim() || 'http://localhost:8000';
  const isCurrent = (it) => typeof OPS !== 'undefined' && it.incident_id === OPS.incidentId
    && it.context === (typeof S !== 'undefined' && S.activeContext === 'survey' ? 'survey' : 'assess')
    && it.thread === (typeof activeThreadKey === 'function' ? activeThreadKey(S.activeContext === 'survey' ? SR : S) : 'main');
  function dayGroup(iso) {
    const d = new Date(iso), now = new Date();
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((start(now) - start(d)) / 864e5);
    return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'Previous 7 days' : days < 30 ? 'Previous 30 days' : 'Older';
  }
  function renderHistory() {
    const q = ($('hist-q')?.value || '').trim().toLowerCase();
    const list = $('hist-list'); if (!list) return;
    const items = histItems.filter((it) => !q || (it.title + ' ' + it.preview + ' ' + it.session_title).toLowerCase().includes(q));
    if (!items.length) {
      list.innerHTML = `<div class="hist-empty">${histItems.length ? 'No chats match.' : 'No saved chats yet. Conversations are saved with your session as you go.'}</div>`;
      return;
    }
    let html = '', last = '';
    items.forEach((it) => {
      const g = dayGroup(it.updated_at);
      if (g !== last) { html += `<div class="hist-group">${g}</div>`; last = g; }
      const time = new Date(it.updated_at).toLocaleString([], g === 'Today' || g === 'Yesterday' ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' });
      const model = it.thread === 'main' ? 'Assistant' : (window.getAssistantThreadLabel ? window.getAssistantThreadLabel(it.thread) : it.thread);
      html += `<button class="hist-row${isCurrent(it) ? ' current' : ''}" role="listitem" data-i="${histItems.indexOf(it)}">
        <span class="hist-title">${esc(it.title)}</span>
        <span class="hist-sub">${it.context === 'survey' ? 'Survey' : 'Analyze'}${it.thread === 'main' ? '' : ` with ${esc(model)}`}, ${it.messages} messages, ${esc(time)}${isCurrent(it) ? '<b class="hist-now">Open now</b>' : ''}</span>
      </button>`;
    });
    list.innerHTML = html;
  }
  async function openHistory() {
    hist.classList.remove('hidden');
    $('hist-list').innerHTML = '<div class="hist-empty">Loading…</div>';
    setTimeout(() => $('hist-q')?.focus(), 50);
    try {
      const r = await fetch(`${apiBase()}/ops/chats?limit=150`, { headers: window.buildOpsHeaders ? buildOpsHeaders(false) : {} });
      if (r.status === 401) {
        $('hist-list').innerHTML = '<div class="hist-empty">Sign in to see chat history on this server.</div>';
        return;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      histItems = (await r.json()).items || [];
      renderHistory();
    } catch (e) {
      $('hist-list').innerHTML = `<div class="hist-empty">Couldn't load chat history. Check the connection in Settings.</div>`;
    }
  }
  function closeHistory() { hist.classList.add('hidden'); }
  async function openChat(it) {
    closeHistory();
    const ctx = it.context === 'survey' ? 'survey' : 'assess';
    const selectThread = () => {
      // Open that conversation; the model choice stays the user's (older per-model threads open as they were).
      const c = ctx === 'survey' ? SR : S;
      c.activeThreadKey = it.thread;
    };
    if (it.incident_id !== OPS.incidentId) {
      try { await window.saveRemoteSnapshot?.('chat-switch'); } catch (_) {}   // keep the chat we're leaving
      let detail;
      try {
        const r = await fetch(`${apiBase()}/ops/incidents/${encodeURIComponent(it.incident_id)}`, { headers: window.buildOpsHeaders ? buildOpsHeaders(false) : {} });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        detail = await r.json();
      } catch (e) { window.Shell?.toast?.("Couldn't open that chat."); return; }
      const snap = detail?.snapshots?.[0]?.snapshot;
      if (!snap) { window.Shell?.toast?.('That session has no saved state.'); return; }
      applyAppState(snap);
      OPS.incidentId = detail.incident.id;
      OPS.incidentTitle = detail.incident.title;
      OPS.reviewStatus = detail.incident.status || OPS.reviewStatus;
      if (ctx === 'survey') { try { restoreSurveyReplayFromSnapshot(snap); } catch (_) {} }
    }
    setActiveContext(ctx);
    selectThread();
    window.renderChatThread?.();
    try { refreshContextUI(); updateAuthUI(); saveLocalSnapshot(); } catch (_) {}
    syncContext();
    window.Shell?.toast?.(`Opened “${it.title.slice(0, 48)}${it.title.length > 48 ? '…' : ''}”`);
  }
  hist.addEventListener('click', (e) => {
    if (e.target === hist || e.target.closest('[data-hist="close"]')) return closeHistory();
    const row = e.target.closest('.hist-row'); if (row) openChat(histItems[+row.dataset.i]);
  });
  hist.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeHistory(); } });
  $('hist-q')?.addEventListener('input', renderHistory);
  // The Personalize sheet sits in the Assistant view; lift it to the app so it also opens over the slide-over.
  const pzSheet = $('asst-personalize'); if (pzSheet) document.getElementById('app')?.appendChild(pzSheet);

  /* ---------- Boot ---------- */
  try { window.renderChatThread(); } catch (_) {}
  syncContext();
  syncPersonalizeBtn();
  setTimeout(() => window.syncThinkBtn?.(), 0);

  window.AssistantView = { toggleContext, syncContext, openDrawer, closeDrawer, toggleDrawer, renderEmpty,
    profile, saveProfile: (p) => localStorage.setItem(PZ_KEY, JSON.stringify({ ...profile(), ...p })), openPersonalize, closePersonalize, savePersonalize, resetPersonalize, openHistory, closeHistory, openChat,
    toggleAttachMenu, attachFile, attachPage, attachScreenshot, attachCanvas, takeAttachments, decorateUser, openViewer };
})();
