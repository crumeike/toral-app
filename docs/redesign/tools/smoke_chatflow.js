(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const lastReply = () => { const n = [...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.cloneNode(true); n?.querySelectorAll('.cm-citations').forEach((x) => x.remove()); return (n?.innerText || '').trim(); };
  const ask = async (q) => {
    $('chat-in').value = q; sendMsg(); await wait(300);
    for (let t = 0; t < 240 && document.querySelector('#chat-msgs .pulse'); t++) await wait(500);
    return lastReply();
  };
  const visibleUserMsgs = () => document.querySelectorAll('#chat-msgs .cm.u').length;
  try {
    await wait(2000);
    // 1) Survey with 8 frames, ask about it
    await toralLoadSurvey('yolo11n');
    const sb = RP.frames.reduce((s, f) => s + (f.detections || []).length, 0);
    rpAskAssistant(); await wait(500);
    $('asst-sel').value = 'claude'; updAsst();
    const a1 = await ask('How many frames and buildings are in my survey? Reply with just the two numbers.');
    ok(a1.includes('8') && a1.includes(String(sb)), `survey question answered from survey data (8 frames, ${sb} buildings): "${a1.slice(0, 80)}"`);
    AssistantView.closeDrawer(); await wait(400);
    // 2) New survey (reset) → survey conversation cleared on screen and in data
    resetReplay(); await wait(300);
    ok(SR.chat.length === 0, 'resetting the survey clears the survey conversation');
    // 3) Analyze a demo image, ask in the Analyze context
    nav('analyze');
    loadDemo('https://raw.githubusercontent.com/crumeike/TornadoNet-App/main/demos/demo1.jpg'); await (async()=>{for(let t=0;t<80&&!/Ready/.test(document.getElementById('prev-status').textContent);t++)await new Promise(r=>setTimeout(r,250));runAnalysis();})();
    for (let t = 0; t < 120 && !(S.results && S.results.length); t++) await wait(500);
    const n = S.results.length;
    askAssessAssistant(); await wait(500);
    ok(visibleUserMsgs() === 0, 'Analyze opens with its own empty conversation');
    const a2 = await ask('How many buildings are in this session, and do you know anything about survey frames from earlier? One sentence.');
    ok(a2.includes(String(n)) && !/\b8 frames\b/i.test(a2) && !a2.includes(String(sb) + ' building'), `Analyze answer uses only Analyze data (${n} buildings), no survey memory: "${a2.slice(0, 110)}"`);
    const a2b = await ask('Of those, which damage state is the most severe one present? Answer with just the code.');
    ok(/DS4/.test(a2b), `follow-up in the same thread remembers the conversation: "${a2b.slice(0, 40)}"`);
    // 4) New chat → no memory of earlier turns
    clearChat(); await wait(300);
    ok(visibleUserMsgs() === 0 && document.querySelector('.asst-empty'), 'New chat clears the conversation');
    const a3 = await ask('What was the last question I asked you in this conversation? If none, say "none".');
    ok(/none|no (previous|earlier|prior)|haven't asked|first question|this is (your|the) first/i.test(a3), `no memory after New chat: "${a3.slice(0, 100)}"`);
    // 5) Switch context to the (reset) survey: empty thread, model sees no frames
    ctxSwitch('survey', 'assistant'); await wait(300);
    ok(visibleUserMsgs() === 0, 'survey context shows its (cleared) conversation');
    const a4 = await ask('How many survey frames are loaded right now? Just the number.');
    ok(/\b0\b|no (survey )?frames|none/i.test(a4), `survey context after reset reports no frames: "${a4.slice(0, 80)}"`);
    // 6) Back to Analyze: the earlier Analyze thread (after New chat) is still that thread
    ctxSwitch('assess', 'assistant'); await wait(300);
    ok(visibleUserMsgs() === 1, 'Analyze conversation is restored when switching back (1 message)');
    AssistantView.closeDrawer();
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
