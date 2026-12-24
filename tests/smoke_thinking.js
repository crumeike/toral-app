(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(1500);
    nav('assistant'); await wait(300);
    $('asst-sel').value = 'claude'; updAsst(); await wait(300);
    ok(!$('think-btn').hidden && $('think-btn').getAttribute('aria-pressed') === 'true' && $('think-btn').querySelector('span').offsetWidth <= 1, 'Think chip (icon only) shown and on for Claude');
    $('chat-in').value = 'Which damage state needs an engineer before re-entry, DS2 or DS3? Two sentences.'; sendMsg();
    // While streaming: a live reasoning section, then the answer text grows before the reply is final.
    let sawLive = false, sawPartial = false, t = 0;
    await wait(200);
    while (document.querySelector('#chat-msgs .pulse') && t < 600) {
      if (document.querySelector('#chat-msgs details.cm-think.live[open]')) sawLive = true;
      const s = document.querySelector('#chat-msgs .cm.a.streaming .cb');
      if (s && s.textContent.trim().length > 5) sawPartial = true;
      await wait(100); t++;
    }
    ok(sawLive, 'reasoning streams live in an open "Thinking" section');
    ok(sawPartial, 'the answer is written while it streams');
    const d = [...document.querySelectorAll('#chat-msgs .cm.a')].pop()?.querySelector('details.cm-think');
    ok(d && !d.open && /^Thought for \d+ s$/.test(d.querySelector('.cm-think-label').textContent), 'then it collapses to: ' + (d?.querySelector('.cm-think-label')?.textContent || 'none'));
    ok(d && d.querySelector('.cm-think-icon') && getComputedStyle(d.querySelector('summary')).listStyleType === 'none', 'thought icon instead of a triangle');
    ok(d && d.querySelector('.cm-think-body').textContent.trim().length > 40, 'reasoning text kept');
    ok(!!getActiveChatThread().filter((m) => m.role === 'assistant').pop()?.thinking, 'saved with the conversation');
    $('think-btn').click(); await wait(100);
    ok($('think-btn').getAttribute('aria-pressed') === 'false' && AssistantView.profile().claudeThink === false, 'the chip switches Claude to quick answers');
    let sentThink = null; const of = window.fetch;
    window.fetch = (u, o) => { if (String(u).includes('/pipeline/chat')) { try { sentThink = JSON.parse(o.body.get('payload')).think; } catch (_) {} } return of(u, o); };
    const tq = performance.now();
    $('chat-in').value = 'And DS4? One sentence.'; sendMsg();
    t = 0; await wait(300); while (document.querySelector('#chat-msgs .pulse') && t < 300) { await wait(200); t++; }
    window.fetch = of;
    ok(sentThink === false && ([...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.innerText || '').length > 20, `off sends think=false and still answers (${Math.round((performance.now() - tq) / 1000)} s)`);
    $('think-btn').click();
    $('asst-sel').value = 'ollama:llava:13b'; updAsst(); await wait(1200);
    ok($('think-btn').hidden, 'hidden for a model that cannot think (LLaVA)');
    $('asst-sel').value = 'ollama:qwen3.5:9b'; updAsst(); await wait(1200);
    ok(!$('think-btn').hidden && $('think-btn').getAttribute('aria-pressed') === 'false', 'shown but off by default for a local thinking model (Qwen 3.5)');
    $('asst-sel').value = 'claude'; updAsst();
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
