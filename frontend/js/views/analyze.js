/* TORAL: Analyze. Small additions on top of the assess logic in app.js:
   severity data attributes on detection rows (for styling), click-to-select on the
   canvas, and the subtitle/status text. Reads S from app.js (shared global scope). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const view = $('v-assess');
  if (!view) return;
  const st = () => (typeof S !== 'undefined' ? S : null);
  const DS_NAME = { 0: 'Undamaged', 1: 'Slight damage', 2: 'Moderate damage', 3: 'Extensive damage', 4: 'Complete damage' };

  // Tag each detection row with its damage state so CSS can color the swatch.
  const list = $('det-list');
  function tagRows() {
    list.querySelectorAll('.det-row').forEach((row) => {
      const m = /DS(\d)/.exec(row.querySelector('.det-th')?.textContent || '');
      if (!m) return;
      row.dataset.ds = m[1];
      const meta = row.querySelector('.det-m');
      if (meta && !meta.dataset.toral) {
        const i = [...list.querySelectorAll('.det-row')].indexOf(row);
        const t = st()?._lastDetections?.[i]?.toral;
        // TORAL: say when the grader changed the detector's call (that is where it adds accuracy).
        meta.textContent = DS_NAME[m[1]] + (t && t.detector_ds && t.detector_ds !== 'DS' + m[1] ? `, grader changed ${t.detector_ds} to DS${m[1]}` : '');
        meta.dataset.toral = '1';
      }
    });
  }
  if (list) new MutationObserver(tagRows).observe(list, { childList: true });

  // Click a box on the image to select that building (same as clicking its row).
  const canvas = $('det-canvas');
  canvas?.addEventListener('click', (e) => {
    const s = st(); if (!s || !s.detBoxes?.length) return;
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * (canvas.width / r.width);
    const y = (e.clientY - r.top) * (canvas.height / r.height);
    // Smallest box containing the point wins (nested buildings).
    let best = -1, bestArea = Infinity;
    s.detBoxes.forEach((b, i) => {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h && b.w * b.h < bestArea) { best = i; bestArea = b.w * b.h; }
    });
    if (best < 0) return;
    if (typeof hilightBox === 'function') hilightBox(best);
    list?.querySelectorAll('.det-row')[best]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  // The menu button lives in the topbar; close it when clicking elsewhere (app.js also does on click).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('mpill-dd')?.classList.add('hidden'); });

  window.AnalyzeView = { tagRows };
})();

/* Demo strip: after a demo is picked, its thumbnail stays visible (ringed) on the preview
   until Analyze is clicked, so you can see what is selected and switch before running. */
(function () {
  const strip = document.getElementById('az-demo-strip');
  if (!strip) return;
  window.syncDemoStrip = function () {
    const demos = [...document.querySelectorAll('#preview-placeholder .az-demo')];
    const show = !!S.demoSelected && !(S.results && S.results.length);
    if (!show || !demos.length) { strip.hidden = true; return; }
    strip.innerHTML = '';
    demos.forEach((b) => {
      const c = b.cloneNode(true);
      c.removeAttribute('id');
      strip.appendChild(c);
    });
    strip.hidden = false;
  };
})();

/* Changing the model after an analysis: say which model the shown results came from and that Analyze re-runs. */
(function () {
  const NAMES = { toral: 'TORAL', rtdetr: 'RT-DETR-L + Ordinal', yolo11x: 'YOLO11x', yolo11n: 'YOLO11n' };
  const legacy = window.selFromPill;
  if (typeof legacy !== 'function') return;
  window.selFromPill = function (id) {
    const out = legacy.apply(this, arguments);
    const st = document.getElementById('prev-status');
    if (st && S.results && S.results.length && S.resultsModel && S.resultsModel !== id) {
      st.textContent = `Results are from ${NAMES[S.resultsModel] || S.resultsModel}. Click Analyze to re-run with ${NAMES[id] || id}.`;
      const run = document.getElementById('run-analysis-btn');
      if (run) { run.classList.remove('ready-pulse'); void run.offsetWidth; run.classList.add('ready-pulse'); }
    }
    return out;
  };
})();
