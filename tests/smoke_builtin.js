(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    await wait(1500);
    nav('survey'); await wait(300);
    await toralLoadSurvey('toral');
    rpOpenSurveyReport(); await wait(800);
    $('rpt-model-sel').value = 'builtin'; $('rpt-model-sel').dispatchEvent(new Event('change')); await wait(100);
    ok(/No AI model or internet/.test($('rpt-provider-note').textContent), 'Writing menu offers the built-in option: ' + $('rpt-provider-note').textContent.slice(0, 60));
    let calls = 0; const of = window.fetch; window.fetch = (u, o) => { if (/\/(chat|pipeline)/.test(String(u))) calls++; return of(u, o); };
    await genReport(); await wait(200);
    window.fetch = of;
    const narr = $('rpt-narr').innerText, recs = $('rpt-recs').innerText;
    const total = RP.frames.reduce((a, f) => a + f.detections.length, 0);
    ok(calls === 0, 'no AI request is made');
    ok(new RegExp(`assessed ${total} buildings in 8 survey frames`).test(narr), 'narrative states the survey totals: ' + narr.slice(0, 90).replace(/\n/g, ' '));
    const counts = ['DS4', 'DS3', 'DS2', 'DS1', 'DS0'].map((d) => RP.frames.reduce((a, f) => a + f.detections.filter((x) => x.ds === d).length, 0));
    ok(narr.includes(`${counts[0]} at DS4, ${counts[1]} at DS3, ${counts[2]} at DS2, ${counts[3]} at DS1, ${counts[4]} at DS0`), 'counts match the detections: ' + counts.join('/'));
    ok(/roof-to-wall connection failed/.test(narr) && /not a calibrated probability/.test(narr) && /confirmed on site/.test(narr), 'explains DS criteria, confidence and verification');
    ok(/Restrict access/.test(recs) && /frame_0\d\.jpg, DS[34] at \d+%/.test(recs) && /downed power lines/.test(recs), 'recommendations name the frames to act on: ' + recs.split('\n')[0].slice(0, 100));
    // An AI model without a key falls back to the built-in summary with a note.
    $('rpt-model-sel').value = 'gpt4o'; $('rpt-model-sel').dispatchEvent(new Event('change'));
    S.keys = {}; window.SERVER_KEYS = {};
    await genReport(); await wait(300);
    ok(/(needs an API key|could not write the report).*built-in summary/i.test($('rpt-narr').innerText) && /TORAL assessed/.test($('rpt-narr').innerText), 'a model without a working key falls back to the built-in summary: ' + $('rpt-narr').innerText.split('\n')[0].slice(0, 110));
    // Works with no server at all.
    $('rpt-model-sel').value = 'builtin'; const api = $('api-url').value; $('api-url').value = 'http://127.0.0.1:9';
    await genReport(); await wait(200); $('api-url').value = api;
    ok(/TORAL assessed/.test($('rpt-narr').innerText), 'works with no server connection');
    $('rpt-model-sel').value = 'claude';
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
