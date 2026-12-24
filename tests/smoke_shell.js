(async () => {
  const R = [];
  const ok = (cond, msg) => R.push((cond ? 'PASS ' : 'FAIL ') + msg);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const visibleViews = () => [...document.querySelectorAll('[id^="v-"]')].filter((e) => !e.classList.contains('hidden')).map((e) => e.id);
  window.confirm = () => true;
  try {
    await wait(2500);
    ok(getAccessMode() === 'guest', 'opens as guest workspace without a sign-in wall');
    ok($('access-gate').classList.contains('hidden'), 'sign-in sheet hidden at launch');
    ok($('conn-dot').dataset.state === 'ok', 'connection indicator shows connected (' + $('conn-label').textContent + ')');

    for (const [route, view] of Object.entries(Shell.ROUTES)) {
      if (route === 'users') continue;
      location.hash = '#/' + route; await wait(250);
      const vis = visibleViews();
      ok(vis.length === 1 && vis[0] === 'v-' + view, `#/${route} shows only v-${view} (visible: ${vis.join(',')})`);
      const item = document.querySelector(`.side-item[data-route="${route}"]`);
      ok(!item || item.getAttribute('aria-current') === 'page', `sidebar marks ${route} current`);
      ok(document.querySelectorAll('.side-item[aria-current="page"]').length === 1, `exactly one sidebar item current on ${route}`);
    }
    nav('assess'); await wait(100);
    ok(location.hash === '#/analyze', 'legacy nav("assess") updates URL to #/analyze');
    nav('cases'); await wait(100);
    history.back(); await wait(400);
    ok(visibleViews()[0] === 'v-assess', 'browser back returns to previous view');

    Shell.openPalette(); await wait(50);
    ok(!$('palette').classList.contains('hidden'), 'palette opens');
    const q = $('palette-q'); q.value = 'models'; q.dispatchEvent(new Event('input'));
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(150);
    ok($('palette').classList.contains('hidden') && visibleViews()[0] === 'v-settings', 'palette search + Enter opens About the models (Settings)');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    ok(!$('palette').classList.contains('hidden'), '⌘K opens palette');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    ok($('palette').classList.contains('hidden'), 'Esc closes palette');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true })); await wait(400);
    ok($('asst-drawer').classList.contains('open') && $('asst-drawer').contains($('chat-in')) && visibleViews()[0] === 'v-settings', '⌘J opens the Assistant slide-over over the current view');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(450);
    ok(!$('asst-drawer').classList.contains('open') && $('asst-home').contains($('chat-in')), 'Esc closes the slide-over and the chat returns home');
    nav('assistant'); await wait(100);

    Shell.setTheme('dark'); ok(document.documentElement.dataset.theme === 'dark', 'dark appearance applies');
    Shell.setTheme('light'); ok(document.documentElement.dataset.theme === 'light', 'light appearance applies');
    Shell.toggleField(); ok(document.documentElement.hasAttribute('data-field'), 'field mode on');
    ok(JSON.parse(localStorage.getItem(APP_PREFS_KEY)).fieldMode === true, 'field mode persisted');
    Shell.toggleField(); ok(!document.documentElement.hasAttribute('data-field'), 'field mode off');

    Shell.toggleMenu('account-menu', $('account-btn'));
    ok(!$('account-menu').classList.contains('hidden'), 'account menu opens');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    ok($('account-menu').classList.contains('hidden'), 'Esc closes account menu');

    openAccessGate(); ok(!$('access-gate').classList.contains('hidden'), 'sign-in sheet opens from menu action');
    __fillLogin('analyst'); await loginUser('gate'); await wait(500);
    ok(AUTH.user && AUTH.user.username === 'analyst', 'demo analyst signs in against backend');
    ok($('access-gate').classList.contains('hidden'), 'sheet closes after sign in');
    ok($('sb-auth-name').textContent.length > 0 && $('sb-auth-avatar').classList.contains('signed-in'), 'account row shows signed-in user (' + $('sb-auth-name').textContent + ' · ' + $('sb-auth-meta').textContent + ')');
    ok(!$('sb-auth-signout-btn').classList.contains('hidden') && $('sb-auth-btn').classList.contains('hidden'), 'menu swaps Sign in for Sign out');
    await logoutUser(); await wait(300);
    ok(!AUTH.user && getAccessMode() === 'guest', 'sign out returns to guest workspace');
    ok($('access-gate').classList.contains('hidden'), 'no sign-in wall after sign out');

    const uses = [...document.querySelectorAll('use')].map((u) => u.getAttribute('href'));
    const missing = [...new Set(uses.filter((h) => h && h.startsWith('#') && !document.querySelector(h)))];
    ok(missing.length === 0, 'all icon references resolve' + (missing.length ? ': missing ' + missing.join(',') : ''));
    ok(document.title.endsWith('TORAL'), 'document title uses TORAL (' + document.title + ')');
    const visibleText = document.body.innerText;
    ok(!/TornadoNet/.test(visibleText), 'no visible "TornadoNet" text');
  } catch (e) {
    R.push('FAIL exception: ' + (e && e.stack || e));
  }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
