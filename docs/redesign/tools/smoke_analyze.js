(async () => {
  const R = [];
  const ok = (cond, msg) => R.push((cond ? 'PASS ' : 'FAIL ') + msg);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const DEMO = 'https://raw.githubusercontent.com/crumeike/TornadoNet-App/main/demos/demo1.jpg';
  const untilResults = async () => { let t = 0; while (!(S.results && S.results.length) && t < 120) { await wait(500); t++; } return t; };
  try {
    await wait(2000);
    nav('analyze'); await wait(200);
    ok(!$('preview-placeholder').classList.contains('hidden') && document.querySelectorAll('.az-demo').length === 3, 'empty state shows 3 demo thumbnails');
    // Model menu
    $('mpill').click(); await wait(100);
    ok(!$('mpill-dd').classList.contains('hidden'), 'model menu opens');
    $('mopt-yolo11n').click(); await wait(100);
    ok(S.model === 'yolo11n' && $('mpill-lbl').textContent === 'YOLO11n' && $('mpill-dd').classList.contains('hidden'), 'choosing YOLO11n updates model and closes menu');
    for (const [model, label] of [['rtdetr', 'RT-DETR-L + Ordinal'], ['yolo11n', 'YOLO11n']]) {
      selFromPill(model, label, 'mopt-' + model);
      S.results = [];
      document.querySelectorAll('.az-demo')[0].click();
      await wait(2500);
      if (model === 'rtdetr') {
        ok(!(S.results && S.results.length) && document.querySelector('#preview-placeholder .az-demo.selected') && !$('az-demo-strip').hidden && /Ready/.test($('prev-status').textContent), 'picking a demo selects it (ringed) and waits for Analyze');
      }
      await (async()=>{for(let t=0;t<80&&!/Ready/.test(document.getElementById('prev-status').textContent);t++)await new Promise(r=>setTimeout(r,250));runAnalysis();})();
      const t = await untilResults();
      ok(S.results.length > 0, `${model}: demo thumbnail runs detection (${S.results.length} buildings, ${t * 0.5}s)`);
      ok(document.querySelectorAll('#det-list .det-row[data-ds]').length === S.results.length, `${model}: rows rendered and tagged with damage state`);
    }
    ok(!$('az-next').offsetParent === false, 'next-step row visible after results');
    // Click on the canvas inside the first box selects it
    const b = S.detBoxes[0], c = $('det-canvas'), r = c.getBoundingClientRect();
    const cx = r.left + (b.x + b.w / 2) * r.width / c.width, cy = r.top + (b.y + b.h / 2) * r.height / c.height;
    c.dispatchEvent(new MouseEvent('click', { clientX: cx, clientY: cy, bubbles: true }));
    await wait(200);
    ok(document.querySelector('#det-list .det-row.highlighted') !== null, 'clicking a box on the image highlights a building row');
    ok(/live/i.test($('sb-sim-status').textContent), 'live mode: ' + $('sb-sim-status').textContent);
    // AI assessment with Claude via the server key (no key typed in the browser)
    ok(SERVER_KEYS.claude === true, 'server reports a Claude key (booleans only)');
    if (!S.vlmOn) toggleVLM();
    $('vlm-sel').value = 'claude';
    await runVLMOnSelectedImage();
    const out = $('vlm-output').innerText;
    ok(!/Could not run VLM|HTTP \d/.test(out) && out.trim().length > 40, 'Claude AI assessment returns per-building results (' + out.trim().slice(0, 60).replace(/\s+/g, ' ') + '…)');
    if (S.vlmOn) toggleVLM();
    // Next step: Report
    document.querySelector('#az-next .button').click(); await wait(500);
    ok(!$('v-report').classList.contains('hidden'), 'Report next-step opens the report');
    nav('overview'); await wait(400);
    ok($('d-b').textContent !== '0', 'overview reflects analyzed buildings: ' + $('d-b').textContent);
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
