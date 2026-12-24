// Run against a throwaway server on :8011 started with TORAL_REQUIRE_SIGNIN=1,
// TORAL_ADMIN_PASSWORD=Guard-admin-pass1 and a fake ANTHROPIC_API_KEY (see security_check.py).
(async () => {
  const R = []; const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await wait(1500);
    const api = 'http://127.0.0.1:8011';
    document.getElementById('api-url').value = api;
    await refreshServerKeys(api);
    ok(SERVER_SIGNIN === true, 'app reads signin_required from the server');
    ok(serverKeyNeedsSignIn('claude') && providerMissingKey('claude', ''), 'guest: Claude counts as unavailable, with a sign-in hint');
    const fd = () => { const f = new FormData(); f.append('payload', JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], max_tokens: 5 })); return f; };
    let r = await fetch(api + '/chat?provider=claude', { method: 'POST', body: fd() });
    let d = await r.json();
    ok(r.status === 401 && /^Sign in to use Claude/.test(providerErrorMessage(d, 'claude')), 'guest request refused; message shown as written (' + providerErrorMessage(d, 'claude').slice(0, 60) + ')');
    const login = await (await fetch(api + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Guard-admin-pass1' }) })).json();
    AUTH.token = login.token;
    ok(!serverKeyNeedsSignIn('claude') && !providerMissingKey('claude', ''), 'signed in: server key usable');
    r = await fetch(api + '/chat?provider=claude', { method: 'POST', body: fd() });
    d = await r.json().catch(() => ({}));
    ok(!(r.status === 401 && /Sign in to use/.test(JSON.stringify(d))), 'signed-in request carries the token automatically (status ' + r.status + ', reached the provider)');
  } catch (e) { R.push('FAIL exception: ' + e); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
