/* TORAL: Map home.
   Adds what the merged GeoSurvey + Dashboard home needs on top of the survey logic in app.js:
   the survey summary (damage distribution) and the "needs attention" list, the theme-aware
   basemap, and the phone bottom sheet. Reads RP/DSC from app.js (shared global scope). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const view = $('v-replay');
  if (!view) return;
  const DS_ORDER = ['DS0', 'DS1', 'DS2', 'DS3', 'DS4'];
  const DS_NAME = { DS0: 'None', DS1: 'Minor', DS2: 'Moderate', DS3: 'Severe', DS4: 'Complete' };
  const rp = () => (typeof RP !== 'undefined' ? RP : null);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dsRank = (ds) => DS_ORDER.indexOf(ds);

  /* ---------- Summary + needs-attention list ---------- */
  function frameWorst(f) {
    let worst = -1;
    (f.detections || []).forEach((d) => { worst = Math.max(worst, dsRank(d.ds)); });
    return worst;
  }
  function renderSummary() {
    const R = rp();
    const frames = (R && R.frames) || [];
    const dets = frames.flatMap((f) => f.detections || []);
    const dist = $('mp-ds-dist'), bar = $('mp-ds-bar'), legend = $('mp-ds-legend');
    const qSec = $('mp-queue-section'), q = $('mp-queue');
    if (!dist || !q) return;

    if (!dets.length) { dist.hidden = true; qSec.hidden = true; return; }
    const counts = Object.fromEntries(DS_ORDER.map((d) => [d, 0]));
    dets.forEach((d) => { if (d.ds in counts) counts[d.ds]++; });
    const total = dets.length;
    bar.innerHTML = DS_ORDER.filter((d) => counts[d]).map((d) =>
      `<span style="flex:${counts[d]};background:var(--${d.toLowerCase()})" title="${d} ${DS_NAME[d]}: ${counts[d]}"></span>`).join('');
    bar.setAttribute('aria-label', 'Damage states: ' + DS_ORDER.map((d) => `${d} ${counts[d]}`).join(', '));
    legend.innerHTML = DS_ORDER.map((d) =>
      `<span class="ds-badge" data-ds="${d[2]}">${d}<b>${counts[d]}</b></span>`).join('');
    dist.hidden = false;

    // Frames ranked by worst damage, then by how many DS3+ buildings they contain.
    const ranked = frames.map((f, i) => ({
      i, f, worst: frameWorst(f),
      crit: (f.detections || []).filter((d) => d.ds === 'DS3' || d.ds === 'DS4').length,
      n: (f.detections || []).length,
    })).filter((x) => x.worst >= 2)
      .sort((a, b) => b.worst - a.worst || b.crit - a.crit || b.n - a.n);
    $('mp-queue-meta').textContent = ranked.length ? `${ranked.length} frame${ranked.length === 1 ? '' : 's'} at DS2 or worse` : '';
    if (!ranked.length) { qSec.hidden = true; return; }
    q.innerHTML = ranked.slice(0, 6).map((x) => {
      const ds = DS_ORDER[x.worst];
      const where = x.f.hasGps && x.f.lat != null ? `${(+x.f.lat).toFixed(4)}, ${(+(x.f.lon ?? x.f.lng)).toFixed(4)}` : 'No GPS';
      return `<button class="list-row" data-frame="${x.i}">
        <span class="ds-badge" data-ds="${ds[2]}" style="width:42px">${ds}</span>
        <span class="list-text"><span class="list-title">${esc(x.f.name || 'Frame ' + (x.i + 1))}</span>
        <span class="list-sub">${x.n} building${x.n === 1 ? '' : 's'}${x.crit ? `, ${x.crit} at DS3+` : ''} (${where})</span></span>
        <svg class="i i-sm list-chev"><use href="#i-chev-right"/></svg></button>`;
    }).join('');
    qSec.hidden = false;
  }
  $('mp-queue')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-frame]');
    if (!row) return;
    const i = +row.dataset.frame;
    const R = rp();
    if (typeof rpShowFrame === 'function') rpShowFrame(i);
    const f = R?.frames?.[i];
    const lon = f?.lon ?? f?.lng;
    if (R?.map && f?.hasGps && f.lat != null && lon != null) R.map.flyTo([f.lat, lon], Math.max(R.map.getZoom(), 17), { duration: 0.6 });
    if (matchMedia('(max-width: 700px)').matches) setDetent('half');
    document.querySelector('#v-replay .place-card')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  // Survey stats are written by app.js; re-render whenever they change.
  let pending = 0;
  const schedule = () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(renderSummary); };
  ['rps-frames', 'rps-bldg', 'rps-crit'].forEach((id) => {
    const el = $(id); if (el) new MutationObserver(schedule).observe(el, { childList: true, characterData: true, subtree: true });
  });

  /* ---------- Basemap follows the theme ---------- */
  new MutationObserver(() => {
    const R = rp();
    if (R?.tileLayers?.street && typeof rpApplyBasemapTheme === 'function') rpApplyBasemapTheme();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* ---------- Phone bottom sheet ---------- */
  const DETENTS = ['peek', 'half', 'full'];
  function setDetent(d) {
    view.dataset.detent = d;
    view.style.removeProperty('--sheet-drag-h');
    setTimeout(() => rp()?.map?.invalidateSize(), 340);
  }
  const grab = $('map-panel-grabber');
  if (grab) {
    let startY = 0, startH = 0, moved = false, dragging = false;
    const panel = $('map-panel');
    grab.addEventListener('pointerdown', (e) => {
      dragging = true; moved = false; startY = e.clientY; startH = panel.getBoundingClientRect().height;
      panel.classList.add('dragging'); grab.setPointerCapture(e.pointerId);
    });
    grab.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = startY - e.clientY;
      if (Math.abs(dy) > 4) moved = true;
      const max = view.clientHeight - 56;
      view.style.setProperty('--sheet-drag-h', Math.min(max, Math.max(120, startH + dy)) + 'px');
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false; panel.classList.remove('dragging');
      if (!moved) { // tap cycles through detents
        const i = DETENTS.indexOf(view.dataset.detent || 'half');
        setDetent(DETENTS[(i + 1) % DETENTS.length]); return;
      }
      const h = panel.getBoundingClientRect().height, H = view.clientHeight;
      setDetent(h < H * 0.3 ? 'peek' : h < H * 0.7 ? 'half' : 'full');
    };
    grab.addEventListener('pointerup', end);
    grab.addEventListener('pointercancel', end);
    grab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const i = DETENTS.indexOf(view.dataset.detent || 'half'); setDetent(DETENTS[(i + 1) % 3]); }
    });
  }

  /* ---------- Map sizing when the view becomes visible ---------- */
  new MutationObserver(() => {
    if (!view.classList.contains('hidden')) setTimeout(() => rp()?.map?.invalidateSize(), 60);
  }).observe(view, { attributes: true, attributeFilter: ['class'] });

  window.MapHome = { renderSummary, setDetent };
})();

/* Survey model chip: the detection model is visible in the panel header (it opens the settings menu). */
(function () {
  const sel = document.getElementById('sv-model'), lbl = document.getElementById('sv-model-chip-lbl');
  if (!sel || !lbl) return;
  const SHORT = { toral: 'TORAL', 'rtdetr-ord': 'RT-DETR-L ordinal', yolo11x: 'YOLO11x', yolo11n: 'YOLO11n' };
  const sync = () => { lbl.textContent = SHORT[sel.value] || sel.selectedOptions[0]?.textContent || sel.value; };
  sel.addEventListener('change', sync);
  const legacy = window.svSyncModel;
  if (typeof legacy === 'function') window.svSyncModel = function () { const r = legacy.apply(this, arguments); sync(); return r; };
  sync(); setTimeout(sync, 0); setTimeout(sync, 1500);   // after saved preferences load
})();

/* Re-run a survey after changing the model (or confidence threshold): the loaded files are kept, so the
   same frames can be processed again. A notice appears whenever the shown results came from different settings. */
(function () {
  const $ = (id) => document.getElementById(id);
  const NAMES = { toral: 'TORAL', 'rtdetr-ord': 'RT-DETR-L + Ordinal', yolo11x: 'YOLO11x', yolo11n: 'YOLO11n' };
  const rp = () => (typeof RP !== 'undefined' ? RP : null);
  function sync() {
    const box = $('sv-rerun'); if (!box) return;
    const r = rp(), sel = $('sv-model')?.value, conf = parseFloat($('sv-conf')?.value || '0.25');
    const has = !!(r && r.sourceFiles && r.sourceFiles.length && (r.frames.length || r.isVideoMode) && SR.resultsModel);
    const stale = has && (sel !== SR.resultsModel || (SR.resultsConf != null && Math.abs(conf - SR.resultsConf) > 1e-6));
    box.hidden = !stale;
    if (!stale) return;
    const n = r.isVideoMode ? 'the video' : `${r.frames.length} frame${r.frames.length === 1 ? '' : 's'}`;
    const what = sel !== SR.resultsModel ? `Results are from ${NAMES[SR.resultsModel] || SR.resultsModel}.` : `Results used a ${SR.resultsConf} confidence threshold.`;
    $('sv-rerun-t').textContent = `${what} Re-run ${n} with ${NAMES[sel] || sel}?`;
  }
  async function run() {
    const r = rp(); if (!r?.sourceFiles?.length) return;
    $('sv-rerun').hidden = true;
    window.SurveyViewer?.close?.();
    await rpLoadFolder(r.sourceFiles);
    sync();
  }
  ['sv-model', 'sv-conf'].forEach((id) => { $(id)?.addEventListener('change', sync); $(id)?.addEventListener('input', sync); });
  const legacyReset = window.resetReplay;
  if (typeof legacyReset === 'function') window.resetReplay = function () { const out = legacyReset.apply(this, arguments); if (rp()) rp().sourceFiles = null; sync(); return out; };
  window.SurveyRerun = { sync, run };
})();
