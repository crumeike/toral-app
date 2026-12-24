(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const untilReply = async () => { let t = 0; await wait(300); while (document.querySelector('#chat-msgs .pulse') && t < 400) { await wait(500); t++; } };
  try {
    await wait(1500);
    nav('assistant'); await wait(300);
    $('asst-sel').value = 'claude'; updAsst();
    $('chat-in').value = 'My name for this site is Block 7. Reply with just: noted.'; sendMsg(); await untilReply();
    const n1 = document.querySelectorAll('#chat-msgs .cm').length;
    $('asst-sel').value = 'ollama:qwen3.5:9b'; updAsst(); await wait(200);
    ok(document.querySelectorAll('#chat-msgs .cm').length === n1, `switching model keeps the conversation on screen (${n1} messages)`);
    $('chat-in').value = 'What did I say this site is called? Answer in three words or fewer.'; sendMsg(); await untilReply();
    const last = ([...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.innerText || '').trim();
    ok(/block\s*7/i.test(last), `the local model continues the same conversation: "${last.slice(0, 60)}"`);
    const thread = getActiveChatThread();
    ok(thread.filter((m) => m.role === 'assistant').map((m) => m.model).join(' | ').includes('Qwen'), 'each reply records its model: ' + thread.filter((m) => m.role === 'assistant').map((m) => m.model).join(' | '));
    clearChat(); await wait(200);
    ok(getActiveChatThread().length === 0 && !document.querySelector('#chat-msgs .cm.u'), 'New chat starts an empty conversation');
    $('asst-sel').value = 'claude'; updAsst();
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
