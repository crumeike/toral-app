(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(2000);
    nav('analyze');
    loadDemo('https://raw.githubusercontent.com/crumeike/TornadoNet-App/main/demos/demo1.jpg'); await (async()=>{for(let t=0;t<80&&!/Ready/.test(document.getElementById('prev-status').textContent);t++)await new Promise(r=>setTimeout(r,250));runAnalysis();})();
    for (let t = 0; t < 120 && !(S.results && S.results.length); t++) await wait(500);
    const n = S.results.length;
    AssistantView.openDrawer(); await wait(450);
    AssistantView.toggleAttachMenu($('asst-attach-btn')); await wait(100);
    ok(!$('asst-attach-menu').classList.contains('hidden'), 'Attach menu opens');
    ok($('am-page-title').textContent === 'Analyze page contents', 'menu names the page: ' + $('am-page-title').textContent);
    ok(!$('asst-attach-menu').querySelector('[data-attach="canvas"]').hidden, '"Analyzed image" offered on Analyze');
    $('asst-attach-menu').querySelector('[data-attach="page"]').click(); await wait(100);
    ok(/Analyze page/.test($('asst-attachments').textContent) && !$('asst-attachments').hidden, 'page-contents chip shown');
    // Screenshot via tab capture (auto-accepted in the test browser)
    await AssistantView.attachScreenshot(); await wait(200);
    const shot = /screenshot/i.test($('asst-attachments').textContent);
    ok(shot, 'screenshot chip shown' + (shot ? ' (with thumbnail)' : ''));
    ok(!$('asst-drawer').classList.contains('capturing'), 'slide-over is back after capture');
    // Analyzed image replaces the screenshot (one image per message)
    AssistantView.attachCanvas(); await wait(400);
    ok(/Analyzed image/.test($('asst-attachments').textContent) && !/screenshot/i.test($('asst-attachments').textContent), 'analyzed image replaces the earlier image');
    // Ask a question that needs the attached page text
    $('asst-sel').value = 'claude'; updAsst();
    $('chat-in').value = 'Using only the attached page, how many buildings were detected and how many are DS4? Answer in one sentence with digits.';
    sendMsg(); await wait(300);
    ok($('asst-attachments').hidden, 'chips clear after sending');
    const lastU = [...document.querySelectorAll('#chat-msgs .cm.u')].pop();
    ok(lastU && lastU.querySelectorAll('.att-chip, .att-thumb').length === 2 && lastU.querySelector('.att-thumb img') && !/Contents of the/.test(lastU.innerText), 'user bubble shows an image thumbnail and a page chip, not the raw page text');
    lastU.querySelector('.att-thumb').click(); await wait(200);
    ok(!document.querySelector('.att-viewer').classList.contains('hidden') && document.querySelector('.att-viewer img'), 'clicking the thumbnail opens the image viewer');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(100);
    ok(document.querySelector('.att-viewer').classList.contains('hidden'), 'Esc closes the viewer');
    let t = 0; while (document.querySelector('#chat-msgs .pulse') && t < 240) { await wait(500); t++; }
    const reply = [...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.innerText || '';
    const ds4 = S.results.filter((r) => r.ds === 'DS4').length;
    ok(reply.includes(String(n)) && reply.includes(String(ds4)), `answer uses the attached page (${n} buildings, ${ds4} DS4): "${reply.slice(0, 120).replace(/\s+/g, ' ')}"`);
    AssistantView.closeDrawer();
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
