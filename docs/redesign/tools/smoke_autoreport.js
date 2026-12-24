// Auto-generate report: setting, Analyze and Survey triggers, per-session drafts, persistence.
// Run joined with load_survey.js:  cat load_survey.js smoke_autoreport.js > /tmp/t.js && python smoke.py /tmp/t.js
(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const toasts = () => [...document.querySelectorAll('#toast-region .toast')];
  const analyze = async (demo) => {
    const before = S.results.length;
    nav('analyze'); await wait(200);
    loadDemo(`assets/demos/${demo}.jpg`);
    for (let t = 0; t < 80 && !/Ready/.test($('prev-status').textContent); t++) await wait(250);
    runAnalysis();
    for (let t = 0; t < 160 && S.results.length === before; t++) await wait(250);
    await wait(400);
  };
  let aiCalls = 0;
  const of = window.fetch;
  window.fetch = (u, o) => { if (/\/(chat|vlm|pipeline)\b/.test(String(u && u.url || u))) aiCalls++; return of(u, o); };
  try {
    await wait(1800);
    localStorage.removeItem('tornadonet.app.prefs.v1');
    setAutoReport(false);

    // Settings
    nav('settings'); await wait(500);
    const sw = $('set-autoreport-switch');
    ok(sw && sw.getAttribute('role') === 'switch' && sw.getAttribute('aria-checked') === 'false', 'Settings has an Auto-generate report switch, off by default');
    ok(!/Show confidence scores/.test($('v-settings').innerText), '"Show confidence scores" placeholder removed');
    sw.click(); await wait(100);
    ok(sw.getAttribute('aria-checked') === 'true' && AUTO_REPORT === true, 'switch turns it on');
    ok(JSON.parse(localStorage.getItem('tornadonet.app.prefs.v1') || '{}').autoReport === true, 'setting is saved');

    // Analyze, while another view is showing: report written in the background, toast offers to open it
    await analyze('demo1');
    const n1 = S.results.length;
    ok(n1 > 0, `Analyze found ${n1} buildings`);
    ok(S.reportDraft && S.reportDraft.by === 'auto', 'Analyze report written automatically');
    const t = toasts().find((el) => /Analyze report written/.test(el.textContent));
    ok(!!t && !!t.querySelector('.toast-action'), 'toast says the report was written, with an Open report button');
    t?.querySelector('.toast-action')?.click(); await wait(600);
    ok(S.view === 'report' && S.activeContext === 'assess', 'Open report goes to the Analyze report');
    const narr = $('rpt-narr').innerText;
    ok(/Written automatically by the built-in writer/.test(narr), 'report says it was written automatically');
    ok(new RegExp(`TORAL assessed ${n1} building`).test(narr), `narrative counts match the analysis (${n1})`);
    ok($('rpt-recs').innerText.trim().length > 40, 'recommendations written');
    ok($('gen-lbl').textContent === 'Regenerate', 'button offers Regenerate');
    ok(aiCalls === 0, 'no AI model was called');

    // Analyze while the report is on screen: updated in place, no toast
    const added = [];
    const mo = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => added.push(n.textContent || ''))));
    mo.observe($('toast-region'), { childList: true });
    S.view = 'report'; // runAnalysis is started programmatically while the report is the current view
    const before = S.results.length;
    $('fi').files.length && (runAnalysis());
    for (let i = 0; i < 160 && S.results.length === before; i++) await wait(250);
    await wait(400);
    nav('report'); await wait(300);
    mo.disconnect();
    ok(!added.some((x) => /report written/.test(x)), 'no toast when the report is already on screen');
    ok(new RegExp(`TORAL assessed ${S.results.length} building`).test($('rpt-narr').innerText), `report on screen updated to ${S.results.length} buildings`);

    // Survey batch
    nav('survey'); await wait(300);
    await toralLoadSurvey('toral');
    const sn = getContextResults(SR).length;
    ok(SR.reportDraft && SR.reportDraft.by === 'auto', `Survey report written automatically (${sn} buildings in ${RP.frames.length} frames)`);
    ok(toasts().some((el) => /Survey report written/.test(el.textContent)), 'toast for the survey report');

    // Per-session drafts: switching the report source shows each session's own text
    setActiveContext('survey'); nav('report'); await wait(500);
    const sNarr = $('rpt-narr').innerText;
    ok(new RegExp(`TORAL assessed ${sn} buildings? in ${RP.frames.length} survey frames`).test(sNarr), 'Survey report shows the survey narrative');
    setActiveContext('assess'); fillReport(); await wait(300);
    const aNarr = $('rpt-narr').innerText;
    ok(!/survey frame/.test(aNarr) && /in the analyzed imagery/.test(aNarr), 'switching back shows the Analyze narrative, not the survey one');

    // Turned off: no new report; the old one is marked out of date
    setAutoReport(false); saveUiPrefs();
    const draftAt = S.reportDraft.at;
    await analyze('demo2');
    ok(S.reportDraft.at === draftAt, 'with the setting off, a new analysis does not rewrite the report');
    setActiveContext('assess'); nav('report'); await wait(400);
    ok(/Written before the latest results/.test($('rpt-narr').innerText), 'the older report is marked as out of date');

    // Saved with the session; cleared by a new session
    const snap = serializeAppState();
    ok(snap.assess.reportDraft && snap.survey.reportDraft && snap.survey.reportDraft.narr.length > 100, 'both reports are saved with the session');
    resetReportForBlankSession(); fillReport(); await wait(100);
    ok(!S.reportDraft && !SR.reportDraft && /Analyze an image or run a survey|No report written yet/.test($('rpt-narr').innerText), 'a new session starts with no report');

    // Video survey finishing (same completion path as a streamed video)
    setAutoReport(true);
    RV.storedFrames = [1, 2, 3].map((i) => ({ detections: [{ ds: 'DS3', conf: 0.5 }, { ds: 'DS1', conf: 0.4 }], annotatedB64: '', originalB64: '', lat: 36.74, lon: -88.63, hasGps: true, timestampSec: i }));
    SR.reportDraft = null;
    rpStreamComplete(true); await wait(300);
    ok(SR.reportDraft && SR.reportDraft.by === 'auto' && /6 buildings in 3 survey frames/.test(SR.reportDraft.narr), 'video survey completion writes the survey report (6 buildings, 3 frames)');

    // Preference restored on reload
    localStorage.setItem('tornadonet.app.prefs.v1', JSON.stringify({ autoReport: true }));
    restoreUiPrefs();
    ok(AUTO_REPORT === true && $('set-autoreport-switch').getAttribute('aria-checked') === 'true', 'setting restored from saved preferences');
    ok(aiCalls === 0, 'still no AI calls');
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  window.fetch = of;
  try { setAutoReport(false); localStorage.removeItem('tornadonet.app.prefs.v1'); } catch (_) {}
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
