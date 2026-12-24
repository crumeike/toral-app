// Run against a test backend wired to a mock provider API (see PLAN round 10): window.__API, keys below are fakes.
(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(1500);
    $('api-url').value = window.__API || 'http://localhost:8092';
    nav('settings'); location.hash = '#/settings/models'; await wait(400);
    $('k-openai').value = 'sk-test-openai'; $('k-openai').dispatchEvent(new Event('change')); await wait(1500);
    const opts = [...$('m-gpt4o').options].map((o) => o.textContent);
    ok(opts.length > 5 && /automatic: gpt-5\.2/.test(opts[0]), `OpenAI models listed after pasting a key (${opts.length}): "${opts[0]}"`);
    $('m-gpt4o').value = 'gpt-4.1'; $('m-gpt4o').dispatchEvent(new Event('change')); await wait(100);
    ok(localStorage.getItem('toral.model.gpt4o') === 'gpt-4.1', 'chosen model is remembered');
    $('k-grok').value = 'wrong'; $('k-grok').dispatchEvent(new Event('change')); await wait(1500);
    ok(/Incorrect API key/.test($('m-note-grok').textContent), 'a bad key explains itself: ' + $('m-note-grok').textContent);
    if (typeof saveSettings === 'function') { try { saveSettings(); } catch (_) {} }
    S.keys = S.keys || {}; S.keys.openai = 'sk-test-openai';
    nav('assistant'); await wait(300);
    $('asst-sel').value = 'gpt4o'; updAsst();
    $('chat-in').value = 'How many buildings?'; sendMsg();
    let t = 0; await wait(300); while (document.querySelector('#chat-msgs .pulse') && t < 120) { await wait(500); t++; }
    const last = ([...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.innerText || '').trim();
    ok(/\[openai gpt-4\.1\]/.test(last), 'the Assistant uses the chosen OpenAI model: ' + last.slice(0, 70));
    localStorage.removeItem('toral.model.gpt4o');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
