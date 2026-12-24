/* TORAL: Report. Section toggles update the paper immediately (what you see is what
   exports), quick questions open the Assistant slide-over, and Export PDF prints the paper. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const view = $('v-report');
  if (!view) return;
  const on = (id) => $(id)?.classList.contains('on');

  function placeholder(el, text) {
    if (el && !el.textContent.trim()) el.innerHTML = `<span class="rp-placeholder">${text}</span>`;
  }
  function applySections() {
    const narr = $('section-narrative'), recs = $('section-recommendations');
    const arch = $('archetype-section'), vlm = $('section-vlm');
    if (narr) narr.style.display = on('tog-narrative') ? '' : 'none';
    if (recs) recs.style.display = on('tog-priorities') ? '' : 'none';
    [[arch, 'tog-archetype', $('rpt-archetype')], [vlm, 'tog-vlm', $('rpt-vlm')]].forEach(([sec, tog, body]) => {
      if (!sec) return;
      const show = on(tog);
      sec.classList.toggle('hidden', !show);
      sec.style.display = show ? '' : 'none';
      if (show) placeholder(body, 'Added when you write the report with AI.');
    });
    try { if (typeof renumberReportSections === 'function') renumberReportSections(); } catch (_) {}
  }
  function ask(question) {
    if (window.AssistantView) {
      AssistantView.openDrawer();
      const inp = $('chat-in');
      inp.value = question;
      autoResizeChatInput(inp);
      sendMsg();
    } else if (typeof q === 'function') q(question);
  }
  function exportPDF() {
    applySections();
    const prev = document.title;
    const date = new Date().toISOString().slice(0, 10);
    document.title = `TORAL damage assessment ${date}`; // becomes the default PDF file name
    window.print();
    setTimeout(() => { document.title = prev; }, 500);
  }
  new MutationObserver(() => {
    if (!view.classList.contains('hidden')) { applySections(); try { updateReportModelNote(); } catch (_) {} }
  }).observe(view, { attributes: true, attributeFilter: ['class'] });
  applySections();
  // Empty note when the report has no structures yet.
  const tot = $('rpt-tot');
  const syncEmpty = () => { const n = parseInt(tot?.textContent, 10); $('rp-empty-note').hidden = n > 0; };
  if (tot) new MutationObserver(syncEmpty).observe(tot, { childList: true, characterData: true, subtree: true });
  syncEmpty();

  /* ---------- Details: event, location, capture dates ----------
     The event differs per tornado, so it is entered (or suggested from the survey's GPS), saved with the
     session, and left out of the report when empty. Location and capture dates come from the frames. */
  const ctxData = () => (typeof S !== 'undefined' && S.activeContext === 'survey' ? SR : S);
  const isSurvey = () => typeof S !== 'undefined' && S.activeContext === 'survey';
  const gpsFrames = () => (isSurvey() && typeof RP !== 'undefined' ? (RP.frames || []).filter((f) => f.lat != null && f.lon != null) : []);
  const fmtDay = (t) => new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  function setRow(id, text) {
    const row = $(id + '-row'), val = $(id);
    if (val) val.textContent = text || '';
    if (row) row.hidden = !text;
  }
  function fillDetails() {
    const c = ctxData();
    if ($('rpt-event-in') && document.activeElement !== $('rpt-event-in')) $('rpt-event-in').value = c.reportEvent || '';
    setRow('rpt-event', (c.reportEvent || '').trim());
    const pts = gpsFrames();
    let loc = '';
    if (pts.length) {
      const lat = pts.reduce((a, f) => a + +f.lat, 0) / pts.length, lon = pts.reduce((a, f) => a + +f.lon, 0) / pts.length;
      const coords = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      loc = c.reportPlace ? `${c.reportPlace} (${coords})` : coords;
    }
    setRow('rpt-loc', loc);
    const ts = isSurvey() && typeof RP !== 'undefined' ? (RP.frames || []).map((f) => f.ts).filter((t) => Number.isFinite(t) && t > 0) : [];
    let cap = '';
    if (ts.length) {
      const a = Math.min(...ts), b = Math.max(...ts);
      cap = fmtDay(a) === fmtDay(b) ? fmtDay(a) : `${fmtDay(a)} to ${fmtDay(b)}`;
    }
    setRow('rpt-captured', cap);
    if ($('rpt-event-suggest')) $('rpt-event-suggest').hidden = !pts.length;
  }
  $('rpt-event-in')?.addEventListener('input', (e) => {
    ctxData().reportEvent = e.target.value;
    setRow('rpt-event', e.target.value.trim());
    window.queuePersistence?.('report-event');
  });
  async function suggestEvent() {
    const pts = gpsFrames(); if (!pts.length) return;
    const btn = $('rpt-event-suggest'); btn.disabled = true;
    const lat = pts.reduce((a, f) => a + +f.lat, 0) / pts.length, lon = pts.reduce((a, f) => a + +f.lon, 0) / pts.length;
    try {
      const api = $('api-url')?.value.trim() || 'http://localhost:8000';
      const r = await fetch(`${api}/geo/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const place = (await r.json())?.place || '';
      const ts = (RP.frames || []).map((f) => f.ts).filter((t) => Number.isFinite(t) && t > 0);
      const when = ts.length ? new Date(Math.min(...ts)).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
      const c = ctxData();
      if (place) c.reportPlace = place;
      if (place && !(c.reportEvent || '').trim()) c.reportEvent = `${place} tornado${when ? `, ${when}` : ''}`;
      fillDetails(); window.queuePersistence?.('report-event');
      if (!place) window.Shell?.toast?.('No place name found for these coordinates.');
    } catch (_) {
      window.Shell?.toast?.("Couldn't look up the place name. Check the internet connection.");
    } finally { btn.disabled = false; }
  }
  $('rpt-event-suggest')?.addEventListener('click', suggestEvent);

  window.ReportView = { applySections, ask, exportPDF, fillDetails, suggestEvent };
})();
