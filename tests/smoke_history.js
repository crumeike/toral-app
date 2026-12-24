(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const shown = (el) => !!el && !el.classList.contains('hidden') && el.getBoundingClientRect().width > 0;
  try {
    await wait(2000);
    const api = $('api-url')?.value || 'http://localhost:8000';
    // A new browser as a guest sees only its own sessions: none yet.
    const guest = await (await fetch(api + '/ops/chats?limit=150', { headers: buildOpsHeaders(false) })).json();
    ok(guest.items.length === 0, `a new browser (guest) sees no one else's chats (${guest.items.length})`);
    // Sign in as the seeded admin (sees every session) for the rest of the test.
    const login = await (await fetch(api + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: __testCreds.admin }) })).json();
    AUTH.token = login.token; AUTH.user = { username: 'admin', role: 'admin' };
    nav('survey'); await wait(300);
    AssistantView.openDrawer('survey'); await wait(400);
    const head = document.querySelector('.asst-drawer-head');
    ok(head.querySelector('[data-act="personalize"]') && head.querySelector('[data-act="history"]') && head.querySelector('[data-act="new"]'), 'side pane has History, Personalize and New chat');
    head.querySelector('[data-act="personalize"]').click(); await wait(200);
    ok(shown($('asst-personalize')) && $('pz-name').getBoundingClientRect().width > 0, 'Personalize opens over the side pane on Survey');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(300);
    ok(!shown($('asst-personalize')) && document.querySelector('.asst-drawer').classList.contains('open'), 'Esc closes the sheet but keeps the side pane');
    head.querySelector('[data-act="history"]').click();
    let t = 0; while (t++ < 40 && /Loading/.test($('hist-list').textContent)) await wait(150);
    const rows = [...document.querySelectorAll('#hist-list .hist-row')];
    ok(shown($('asst-history')) && rows.length > 0, `History lists saved chats (${rows.length})`);
    ok(document.querySelectorAll('#hist-list .hist-group').length > 0, 'grouped by day: ' + [...document.querySelectorAll('.hist-group')].map((g) => g.textContent).join(', '));
    const q = $('hist-q'); q.value = 'zzzz-no-match'; q.dispatchEvent(new Event('input')); await wait(50);
    ok(/No chats match/.test($('hist-list').textContent), 'search filters the list');
    q.value = ''; q.dispatchEvent(new Event('input')); await wait(50);
    const before = OPS.incidentId;
    const res = await (await fetch(api + '/ops/chats?limit=150', { headers: buildOpsHeaders(false) })).json();
    const idx = res.items.findIndex((it) => it.incident_id !== before && it.messages >= 2);
    const target = res.items[idx];
    document.querySelector(`#hist-list .hist-row[data-i="${idx}"]`).click();
    t = 0; while (t++ < 40 && OPS.incidentId !== target.incident_id) await wait(150);
    await wait(500);
    const n = document.querySelectorAll('#chat-msgs .cm').length;
    ok(OPS.incidentId === target.incident_id, `opening a chat switches to its session (${target.session_title})`);
    ok(n >= Math.min(target.messages, 2), `the conversation is shown (${n} messages, expected ${target.messages})`);
    const firstUser = (document.querySelector('#chat-msgs .cm.u .cb')?.innerText || '').trim();
    ok(firstUser.slice(0, 30) === target.title.slice(0, 30), `first question matches: "${firstUser.slice(0, 40)}"`);
    ok(S.activeContext === (target.context === 'survey' ? 'survey' : 'assess'), 'context follows the chat (' + target.context + ')');
    nav('assistant'); await wait(300);
    ok($('asst-history-btn') && $('asst-history-btn').getBoundingClientRect().width > 0, 'History button in the Assistant top bar');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
