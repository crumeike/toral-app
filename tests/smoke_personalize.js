(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(2000);
    nav('assistant'); await wait(200);
    AssistantView.openPersonalize(); await wait(100);
    ok(!$('asst-personalize').classList.contains('hidden'), 'Personalize sheet opens');
    $('pz-name').value = 'Dana'; $('pz-role').value = 'field responder'; $('pz-language').value = 'Spanish';
    $('pz-instructions').value = 'Use imperial units.';
    document.querySelector('#pz-style [data-style="brief"]').click();
    AssistantView.savePersonalize(); await wait(200);
    const p = AssistantView.profile();
    ok(p.name === 'Dana' && p.style === 'brief' && p.language === 'Spanish' && p.role === 'field responder', 'preferences saved: ' + JSON.stringify(p));
    ok(/Dana\?/.test(document.querySelector('.asst-empty h2')?.textContent || ''), 'greeting uses the name: ' + document.querySelector('.asst-empty h2')?.textContent);
    ok($('asst-personalize-btn').classList.contains('on'), 'header button shows preferences are active');
    $('asst-sel').value = 'claude'; updAsst();
    $('chat-in').value = 'What does DS3 damage mean for a house?'; sendMsg();
    let t = 0; await wait(300); while (document.querySelector('#chat-msgs .pulse') && t < 240) { await wait(500); t++; }
    const cb = [...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.cloneNode(true);
    cb?.querySelectorAll('.cm-citations').forEach((n) => n.remove());
    const txt = (cb?.innerText || '').trim();
    const spanish = (txt.match(/\b(el|la|los|las|de|que|una|daño|casa|es)\b/gi) || []).length;
    ok(spanish >= 5, `reply is in Spanish (${spanish} Spanish function words): "${txt.slice(0, 90).replace(/\s+/g, ' ')}…"`);
    ok(!/^\W*Dana\b/.test(txt), 'reply does not open with the user\'s name (natural voice)');
    ok(txt.length < 1200, `brief style keeps it short (${txt.length} chars)`);
    $('chat-in').value = 'Hello'; sendMsg();
    t = 0; await wait(300); while (document.querySelector('#chat-msgs .pulse') && t < 240) { await wait(500); t++; }
    const ub = [...document.querySelectorAll('#chat-msgs .cm.u .cb')].pop();
    const lh = parseFloat(getComputedStyle(ub).lineHeight) || 24;
    ok(ub && ub.getBoundingClientRect().height < lh * 1.9 + 20, `short user message stays on one line (h=${ub && Math.round(ub.getBoundingClientRect().height)}, w=${ub && Math.round(ub.getBoundingClientRect().width)})`);
    const hi = ([...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.innerText || '').trim();
    ok(/Dana/.test(hi), `greeting reply uses the name: "${hi.slice(0, 80).replace(/\s+/g, ' ')}"`);
    AssistantView.resetPersonalize(); AssistantView.closePersonalize();
    ok(!localStorage.getItem('toral.assistant.profile.v1'), 'reset clears preferences');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
