(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(2000);
    // ---- Settings
    nav('settings'); await wait(1500);
    ok(!$('v-settings').classList.contains('hidden'), 'Settings opens');
    const st = (p) => document.querySelector(`[data-status-for="${p}"]`);
    ok(st('claude')?.dataset.state === 'ok', 'Claude shows Connected (' + st('claude')?.textContent + ')');
    ok(['bad', 'none'].includes(st('gpt4o')?.dataset.state), 'OpenAI shows its real key status (' + st('gpt4o')?.textContent + ')');
    SettingsView.go('set-voice'); await wait(700);
    ok(document.querySelector('.set-nav-item.active')?.dataset.target === 'set-voice', 'section nav jumps and highlights Voice');
    $('set-field-switch').click(); await wait(100);
    ok(document.documentElement.hasAttribute('data-field') && $('set-field-switch').getAttribute('aria-checked') === 'true', 'Field mode switch turns field mode on');
    $('set-field-switch').click(); await wait(100);
    ok(!document.documentElement.hasAttribute('data-field'), 'and off');
    // ---- Users (admin)
    __fillLogin('admin'); await loginUser('gate'); await wait(600);
    nav('users'); await wait(800);
    ok(!$('v-admin').classList.contains('hidden') && document.querySelectorAll('.admin-user').length >= 3, 'admin sees Users and roles (' + document.querySelectorAll('.admin-user').length + ' users)');
    ok(!$('set-nav-users').classList.contains('hidden'), 'Settings lists Users and roles for admins');
    const uname = 'smoke_' + Date.now().toString(36);
    createManagedUser(); await wait(100);
    $('admin-form-username').value = uname; $('admin-form-display').value = 'Smoke Test User';
    $('admin-form-role').value = 'analyst'; $('admin-form-password').value = 'smoke-pass-123';
    await saveManagedUser(); await wait(800);
    const created = [...document.querySelectorAll('.admin-user-meta')].some((m) => m.textContent.includes(uname));
    ok(created, 'admin creates a user (' + uname + ')');
    if (created) {
      [...document.querySelectorAll('.admin-user')].find((u) => u.textContent.includes(uname))?.click(); await wait(400);
      await deleteManagedUser(); await wait(800);
      ok(![...document.querySelectorAll('.admin-user-meta')].some((m) => m.textContent.includes(uname)), 'admin deletes the test user');
    }
    // ---- Cases: save → list → open → restore → export → delete (real save, cleaned up)
    nav('analyze');
    loadDemo('https://raw.githubusercontent.com/crumeike/TornadoNet-App/main/demos/demo2.jpg'); await (async()=>{for(let t=0;t<80&&!/Ready/.test(document.getElementById('prev-status').textContent);t++)await new Promise(r=>setTimeout(r,250));runAnalysis();})();
    for (let t = 0; t < 120 && !(S.results && S.results.length); t++) await wait(500);
    nav('cases'); await wait(500);
    window.__allowSave = true;   // allow only this explicit save (autosave stays stubbed)
    await saveAsNewIncident(); await wait(1200);
    window.__allowSave = false;
    const myId = OPS.incidentId;
    await refreshCasework(); await wait(800);
    const row = [...document.querySelectorAll('#cases-list .cases-item')].find((r) => r.getAttribute('onclick')?.includes(myId));
    ok(!!row, 'saved session appears in the list');
    if (row) {
      row.click(); await wait(900);
      ok(!$('cases-detail').classList.contains('hidden') && $('case-detail-title').textContent.length > 3, 'detail pane shows the session: ' + $('case-detail-title').textContent);
      await restoreSelectedCase(); await wait(800);
      ok(S.results.length > 0 || SR.results?.length > 0, 'restore brings the session back');
      let downloaded = false; const origA = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { downloaded = /blob:|data:/.test(this.href); };
      await downloadSelectedCase(); await wait(500);
      HTMLAnchorElement.prototype.click = origA;
      ok(downloaded, 'export package downloads');
      window.__allowSave = true; await deleteIncident(myId); await wait(800); window.__allowSave = false;
      await refreshCasework(); await wait(600);
      ok(![...document.querySelectorAll('#cases-list .cases-item')].some((r) => r.getAttribute('onclick')?.includes(myId)), 'test session deleted (cleanup)');
    }
    window.__allowSave = false;
    // Cleanup is limited to sessions carrying this test's own name: other people may be using the
    // same backend at the same time, so never delete sessions by "anything new".
    await refreshCasework(); await wait(400);
    const mine = (AUTH.incidents || []).filter((i) => i.title === 'TORAL smoke test session');
    window.__allowSave = true;
    for (const i of mine) { await deleteIncident(i.id); await wait(200); }
    window.__allowSave = false;
    ok(true, 'cleanup removed ' + mine.length + ' leftover test session(s)');
    await logoutUser(); await wait(300);
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
