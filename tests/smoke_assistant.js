(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(2000);
    nav('assistant'); await wait(300);
    ok(document.querySelectorAll('#chat-msgs .asst-suggest button').length === 4, 'empty state shows 4 suggestions');
    ok(/^Using (Analyze|Survey),/.test($('asst-ctx-chip-text').textContent), 'context chip: ' + $('asst-ctx-chip-text').textContent);
    AssistantView.toggleContext($('asst-ctx-chip')); await wait(100);
    ok(!$('asst-ctx-pop').classList.contains('hidden'), 'context popover opens');
    $('asst-ctx-assess').click(); await wait(200);
    ok(/Analyze/.test($('asst-ctx-chip-text').textContent) && $('asst-ctx-assess').classList.contains('active'), 'switching to Analyze context updates the chip');
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await wait(50);
    ok($('asst-ctx-pop').classList.contains('hidden'), 'popover closes on outside click');
    $('asst-sel').value = 'claude'; updAsst();
    // Real question through /pipeline/chat (Claude + knowledge base)
    document.querySelector('#chat-msgs [data-suggest="2"]').click();
    await wait(300);
    ok(!document.querySelector('#chat-msgs .asst-empty') && document.querySelector('#chat-msgs .cm.u'), 'suggestion sends: empty state replaced by the user message');
    let t = 0; while (document.querySelector('#chat-msgs .pulse') && t < 240) { await wait(500); t++; }
    const reply = [...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop();
    const body = reply ? reply.cloneNode(true) : null;
    body?.querySelectorAll('.cm-citations,.cm-actions').forEach((n) => n.remove());
    const txt = body ? body.innerText.trim() : '';
    ok(txt.length > 200 && !/^No response|Connection error|API key|couldn't produce an answer/i.test(txt), `assistant replied (${txt.length} chars in ~${Math.round(t / 2)}s): "${txt.slice(0, 70).replace(/\s+/g, ' ')}…"`);
    const chips = document.querySelectorAll('#chat-msgs .cm-citation-chip').length;
    ok(chips > 0, 'reply cites knowledge-base sources (' + chips + ' chips)');
    ok(!!document.querySelector('#chat-msgs .cm.a .cm-actions'), 'reply has a copy action');
    // Slide-over from Analyze keeps the conversation
    nav('analyze'); await wait(200);
    askAssessAssistant(); await wait(450);
    ok($('asst-drawer').classList.contains('open') && !$('v-assess').classList.contains('hidden'), 'Ask Assistant on Analyze opens the slide-over and stays on Analyze');
    ok($('asst-drawer').querySelectorAll('.cm.u').length >= 1, 'slide-over shows the same conversation');
    AssistantView.closeDrawer(); await wait(450);
    ok($('asst-home').contains($('chat-in')), 'closing returns the chat to the Assistant view');
    // New chat → empty state again
    nav('assistant'); await wait(200);
    clearChat(); await wait(200);
    ok(document.querySelectorAll('#chat-msgs .asst-suggest button').length === 4, 'new chat shows the empty state again');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
