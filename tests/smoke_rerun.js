(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(1500);
    // Survey: process with YOLO11n, switch to TORAL, re-run
    nav('survey'); await wait(300);
    await toralLoadSurvey('yolo11n');
    ok($('sv-rerun').hidden, 'no re-run notice while settings match the results');
    $('sv-model').value = 'toral'; $('sv-model').dispatchEvent(new Event('change')); await wait(100);
    ok(!$('sv-rerun').hidden && /YOLO11n/.test($('sv-rerun-t').textContent) && /TORAL/.test($('sv-rerun-t').textContent), 'notice: ' + $('sv-rerun-t').textContent);
    nav('report'); await wait(300);
    ok(/YOLO11n/.test($('rpt-model').textContent), 'report names the model that produced the results: ' + $('rpt-model').textContent);
    nav('survey'); await wait(200);
    await SurveyRerun.run();
    for (let t = 0; t < 200 && RP.frames.length < 8; t++) await wait(300);
    await wait(1500);
    ok(SR.resultsModel === 'toral' && $('sv-rerun').hidden && RP.frames.length === 8, `re-run processed ${RP.frames.length} frames with ${SR.resultsModel}`);
    nav('report'); await wait(300);
    ok(/TORAL/.test($('rpt-model').textContent), 'report now names TORAL');
    // Analyze: same image twice does not double the totals
    nav('analyze'); await wait(300);
    document.querySelectorAll('#preview-placeholder .az-demo')[2].click();
    for (let t = 0; t < 80 && !/Ready/.test($('prev-status').textContent); t++) await wait(250);
    await runAnalysis(); await wait(300);
    const n1 = S.results.length, i1 = S.imgs;
    selFromPill('yolo11n', 'YOLO11n', 'mopt-yolo11n'); await wait(100);
    ok(/Results are from TORAL\. Click Analyze to re-run with YOLO11n/.test($('prev-status').textContent), 'Analyze says which model the results came from');
    await runAnalysis(); await wait(300);
    ok(S.imgs === i1 && S.results.every((r) => r.img) && S.results.length === S.buildings, `re-running the same image replaces its results (images ${i1}→${S.imgs}, buildings ${n1}→${S.results.length})`);
    nav('report'); await wait(300);
    ok(/YOLO11n/.test($('rpt-model').textContent) && $('rpt-tot').textContent === String(S.results.length), 'Analyze report matches the latest run');
    selFromPill('toral', 'TORAL', 'mopt-toral');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
