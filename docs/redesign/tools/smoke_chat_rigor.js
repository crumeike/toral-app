// Chat correctness across turns, images and contexts. Set window.__PROVIDER before this script
// ('claude' or e.g. 'ollama:qwen3.5:9b').
(async () => {
  const R = [];
  const P = window.__PROVIDER || 'claude';
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + `[${P}] ` + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const lastReply = () => { const n = [...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.cloneNode(true); n?.querySelectorAll('.cm-citations').forEach((x) => x.remove()); return (n?.innerText || '').trim(); };
  const ask = async (q) => { $('chat-in').value = q; sendMsg(); await wait(300); for (let t = 0; t < 600 && document.querySelector('#chat-msgs .pulse'); t++) await wait(500); return lastReply(); };
  const analyzeDemo = async (n) => {
    S.results = []; loadDemo(`https://raw.githubusercontent.com/crumeike/TornadoNet-App/main/demos/demo${n}.jpg`); await (async()=>{for(let t=0;t<80&&!/Ready/.test(document.getElementById('prev-status').textContent);t++)await new Promise(r=>setTimeout(r,250));runAnalysis();})();
    for (let t = 0; t < 180 && !(S.results && S.results.length); t++) await wait(500);
  };
  const WORDS = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen'];
  const has = (t, n) => t.includes(String(n)) || new RegExp('\\b' + WORDS[n] + '\\b', 'i').test(t);
  const worst = (res) => 'DS' + Math.max(...res.map((r) => +r.ds.slice(2)));
  const show = (t) => '"' + t.slice(0, 110).replace(/\s+/g, ' ') + '"';
  try {
    await wait(2000);
    nav('analyze'); await wait(200);
    await analyzeDemo(3);
    const n3 = S.results.length, w3 = worst(S.results);
    ok(S.model === 'toral' && n3 > 0, `Analyze ran with TORAL (${n3} buildings, worst ${w3})`);
    askAssessAssistant(); await wait(500);
    $('asst-sel').value = P; updAsst();
    if (P.startsWith('ollama')) { if (getWebSearchEnabled()) toggleWebSearch(); if (getRagEnabled()) toggleRag(); } // keep local runs fast
    const a1 = await ask('How many buildings are detected in this image, and what is the most severe damage state among them? One sentence with digits.');
    ok(has(a1, n3) && a1.includes(w3), `count and worst state match the app (${n3}, ${w3}): ${show(a1)}`);
    const a2 = await ask('Hi');
    ok(!/made (that|those|them|it) up|fabricat|disregard|i was wrong to|correct my (last|previous)|don't actually have (the )?image/i.test(a2), `a follow-up does not retract or disown the earlier answer: ${show(a2)}`);
    const a3 = await ask('Describe the leftmost building in this image in one sentence.');
    ok(a3.length > 30 && !/(can't|cannot|unable to|don't) (see|view|access)( the)? image|no image/i.test(a3), `can still see the image on later turns: ${show(a3)}`);
    // New image, same conversation
    AssistantView.closeDrawer(); await wait(400);
    await analyzeDemo(1);
    const n1 = S.results.length;
    askAssessAssistant(); await wait(500);
    const a4 = await ask('I switched to a new image. How many buildings are detected now? Just the number.');
    ok(has(a4, n1), `after switching image, uses the new count (${n1}): ${show(a4)}`);
    AssistantView.closeDrawer(); await wait(400);
    // Survey context
    nav('survey'); await toralLoadSurvey('yolo11n');
    const sb = RP.frames.reduce((s, f) => s + (f.detections || []).length, 0);
    rpAskAssistant(); await wait(500);
    ok(document.querySelectorAll('#chat-msgs .cm.u').length === 0, 'Survey has its own conversation');
    const a5 = await ask('How many frames and buildings are in this survey? Reply with the two numbers.');
    ok(has(a5, 8) && has(a5, sb), `survey answer uses survey data (8 frames, ${sb} buildings): ${show(a5)}`);
    ctxSwitch('assess', 'assistant'); await wait(300);
    ok(document.querySelectorAll('#chat-msgs .cm.u').length === 4, 'switching back shows the Analyze conversation (4 questions)');
    clearChat(); await wait(300);
    const a6 = await ask('What was my previous question in this conversation? If there was none, say "none".');
    ok(/none|no previous|first (question|message)/i.test(a6), `New chat forgets earlier turns: ${show(a6)}`);
    AssistantView.closeDrawer();
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
