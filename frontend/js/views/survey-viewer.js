/* TORAL: Survey frame viewer and resizable panel.
   The panel preview is small by design; the viewer gives the selected frame the whole map area
   (the map shrinks to an inset, like Look Around), and the panel edge can be dragged wider.
   The frame element itself moves between panel and viewer, so replay, video and live
   frames all show up without extra syncing. Reads RP from app.js (shared global scope). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const view = $('v-replay'), viewer = $('sv-viewer');
  if (!view || !viewer) return;
  const rp = () => (typeof RP !== 'undefined' ? RP : null);
  const frameBox = $('rp-frame-img'), dets = $('rp-det-summary');
  const home = { box: frameBox?.parentNode, boxNext: frameBox?.nextSibling, dets: dets?.parentNode, detsNext: dets?.nextSibling };
  const isOpen = () => !viewer.hidden;

  function currentFrame() {
    const r = rp(); if (!r || r.isVideoMode || !(r.currentIdx >= 0)) return null;
    return r.frames?.[r.currentIdx] || null;
  }
  function syncHead() {
    if (!isOpen()) return;
    const r = rp(), f = currentFrame();
    $('svv-title').textContent = ($('rp-frame-badge')?.textContent || 'Frame').trim();
    const bits = [];
    if (f && r) bits.push(`Frame ${r.currentIdx + 1} of ${r.frames.length}`);
    if (f) { const n = (f.detections || []).length; bits.push(`${n} building${n === 1 ? '' : 's'}`); }
    const where = f ? (f.lat != null && f.lon != null ? ` (${(+f.lat).toFixed(4)}, ${(+f.lon).toFixed(4)})` : ' (no GPS)') : '';
    $('svv-sub').textContent = bits.join(', ') + where;
    viewer.querySelector('.svv-nav').hidden = !f;
  }
  function settleMap(pan) {
    const r = rp(); if (!r?.map) return;
    setTimeout(() => {
      try {
        r.map.invalidateSize({ animate: false });
        const f = currentFrame();
        if (pan && f && f.lat != null) r.map.setView([f.lat, f.lon], Math.max(r.map.getZoom(), 16), { animate: false });
      } catch (_) {}
    }, 280);
  }

  function open() {
    if (isOpen() || !frameBox) return;
    viewer.hidden = false;
    $('svv-stage').appendChild(frameBox);
    if (dets) $('svv-foot').appendChild(dets);
    view.classList.add('viewer-open');
    syncHead(); settleMap(true);
    $('sv-expand-btn')?.setAttribute('aria-expanded', 'true');
  }
  function close() {
    if (!isOpen()) return;
    viewer.hidden = true;
    if (home.box) home.box.insertBefore(frameBox, home.boxNext && home.boxNext.parentNode === home.box ? home.boxNext : null);
    if (dets && home.dets) home.dets.insertBefore(dets, home.detsNext && home.detsNext.parentNode === home.dets ? home.detsNext : null);
    view.classList.remove('viewer-open');
    settleMap(false);
    $('sv-expand-btn')?.setAttribute('aria-expanded', 'false');
  }
  const toggle = () => (isOpen() ? close() : open());

  // Clicking the panel preview opens the viewer; clicking the inset map goes back to the map.
  frameBox?.addEventListener('click', (e) => { if (!isOpen() && e.target.id === 'rp-frame-el') open(); });
  $('rp-map-panel')?.addEventListener('click', (e) => {
    if (isOpen() && !e.target.closest('.leaflet-marker-icon, .leaflet-popup')) close();
  }, true);

  // Keep the header in step with whatever frame is on screen.
  const badge = $('rp-frame-badge');
  if (badge) new MutationObserver(syncHead).observe(badge, { childList: true, characterData: true, subtree: true });
  const img = $('rp-frame-el');
  if (img) new MutationObserver(syncHead).observe(img, { attributes: true, attributeFilter: ['src'] });

  document.addEventListener('keydown', (e) => {
    if (view.classList.contains('hidden')) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (isOpen() && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (isOpen() && e.key === 'ArrowLeft') { e.preventDefault(); window.rpJumpFrame?.('prev'); return; }
    if (isOpen() && e.key === 'ArrowRight') { e.preventDefault(); window.rpJumpFrame?.('next'); return; }
    if ((e.key === 'f' || e.key === 'F') && (isOpen() || $('rp-frame-el')?.style.display === 'block' || $('live-cam-video')?.style.display === 'block')) { e.preventDefault(); toggle(); }
  }, true);

  // Leaving Survey or starting over returns the frame to the panel.
  const legacyReset = window.resetReplay;
  if (typeof legacyReset === 'function') window.resetReplay = function () { close(); return legacyReset.apply(this, arguments); };
  new MutationObserver(() => { if (view.classList.contains('hidden')) close(); }).observe(view, { attributes: true, attributeFilter: ['class'] });

  /* ---------- Resizable panel ---------- */
  const W_KEY = 'toral.survey.panelw', W_MIN = 340;
  const wMax = () => Math.max(W_MIN, Math.min(760, Math.round(window.innerWidth * 0.55)));
  const handle = $('mp-resize');
  function setW(w, save) {
    if (w == null) { view.style.removeProperty('--panel-w'); if (save) localStorage.removeItem(W_KEY); }
    else {
      w = Math.round(Math.min(wMax(), Math.max(W_MIN, w)));
      view.style.setProperty('--panel-w', w + 'px');
      if (save) localStorage.setItem(W_KEY, String(w));
    }
    handle?.setAttribute('aria-valuenow', String(Math.round($('map-panel')?.getBoundingClientRect().width || 0)));
  }
  const saved = +localStorage.getItem(W_KEY);
  if (saved && window.matchMedia('(min-width: 701px)').matches) setW(saved, false);
  if (handle) {
    handle.addEventListener('pointerdown', (e) => {
      if (window.matchMedia('(max-width: 700px)').matches) return;
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      const left = $('map-panel').getBoundingClientRect().left;
      view.classList.add('resizing');
      const move = (ev) => setW(ev.clientX - left, false);
      const up = (ev) => {
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up);
        view.classList.remove('resizing');
        setW(ev.clientX - left, true); settleMap(false);
      };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
    handle.addEventListener('dblclick', () => { setW(null, true); settleMap(false); });
    handle.addEventListener('keydown', (e) => {
      const cur = $('map-panel').getBoundingClientRect().width;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setW(cur + (e.key === 'ArrowRight' ? 24 : -24), true); settleMap(false); }
    });
  }

  window.SurveyViewer = { open, close, toggle, isOpen, setPanelWidth: (w) => { setW(w, true); settleMap(false); } };
})();
