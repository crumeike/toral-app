(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const heads = () => [...document.querySelectorAll('#rpt-body .rh')].filter((h) => h.offsetParent).map((h) => h.textContent.trim());
  try {
    await wait(2000);
    nav('analyze');
    loadDemo('https://raw.githubusercontent.com/crumeike/TornadoNet-App/main/demos/demo1.jpg'); await (async()=>{for(let t=0;t<80&&!/Ready/.test(document.getElementById('prev-status').textContent);t++)await new Promise(r=>setTimeout(r,250));runAnalysis();})();
    for (let t = 0; t < 120 && !(S.results && S.results.length); t++) await wait(500);
    nav('report'); await wait(400);
    ok($('rpt-tot').textContent.trim() === String(S.results.length), 'paper shows total structures (' + $('rpt-tot').textContent + ')');
    ok(/^\d+ \(\d+%\)$/.test($('rpt-ds4').textContent), 'damage inventory filled: DS4 ' + $('rpt-ds4').textContent);
    const bars = ['ds0','ds1','ds2','ds3','ds4'].map((d) => $('rpt-bar-' + d).getBoundingClientRect().width);
    ok(Math.max(...bars) > 100 && $('rpt-severe').textContent !== '—' && /\d\.\d\d/.test($('rpt-mean').textContent), `chart bars drawn (${bars.map(Math.round).join(', ')} px), key figures filled`);
    ok(!document.querySelector('#rpt-body .report-org') && !/Partners|National Institute/.test($('rpt-body').innerText) && /Generated .* at /.test($('rpt-date').textContent), 'no partners/affiliation header; generation time shown');
    ok($('rpt-event-row').hidden, 'event row hidden until an event is entered');
    $('rpt-event-in').value = 'Test tornado'; $('rpt-event-in').dispatchEvent(new Event('input')); await wait(50);
    ok(!$('rpt-event-row').hidden && $('rpt-event').textContent === 'Test tornado', 'typing an event shows it in the report');
    $('rpt-event-in').value = ''; $('rpt-event-in').dispatchEvent(new Event('input'));
    ok(getComputedStyle(document.querySelector('#rpt-body .report-header')).textAlign === 'center', 'header centered');
    // Toggles change the preview immediately and renumber sections
    $('tog-priorities').click(); await wait(100);
    ok($('section-recommendations').style.display === 'none', 'turning off recommendations hides it in the preview');
    $('tog-archetype').click(); await wait(100);
    ok(!$('archetype-section').classList.contains('hidden') && heads().some((h) => /^4\. Archetype/.test(h)), 'turning on archetypes shows it, renumbered: ' + heads().join(' | '));
    $('tog-archetype').click(); $('tog-priorities').click(); await wait(100);
    ok(heads().join('|').includes('4. Response Recommendations'), 'sections restored and renumbered');
    // Quick question opens the slide-over (do not wait for the reply)
    const send = window.sendMsg; window.sendMsg = () => {};
    ReportView.ask('Summarize the critical damage findings');
    await wait(450);
    ok($('asst-drawer').classList.contains('open') && !$('v-report').classList.contains('hidden'), '"Ask about this report" opens the Assistant over the report');
    window.sendMsg = send; AssistantView.closeDrawer(); await wait(400);
    // Write with AI (Claude via server key)
    $('rpt-model-sel').value = 'claude'; updateReportModelNote();
    ok(/server's API key/.test($('rpt-provider-note').textContent), 'writing note: ' + $('rpt-provider-note').textContent.trim().slice(0, 90));
    await genReport();
    const narr = $('rpt-narr').innerText.trim();
    ok(narr.length > 200 && !/API key|Run analysis|Choose Write with AI/.test(narr), `AI narrative written (${narr.length} chars): "${narr.slice(0, 80).replace(/\s+/g, ' ')}…"`);
    ok($('gen-lbl').textContent === 'Regenerate', 'button offers Regenerate after writing');
    ReportView.exportPDF(); await wait(200);
    ok(window.__printed === 1, 'Export PDF opens the print dialog');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
