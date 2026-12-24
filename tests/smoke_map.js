(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const shown = (el) => !!el && el.offsetParent !== null;
  try {
    await wait(2500);
    ok(location.hash === '#/analyze', 'Analyze is the start page (' + location.hash + ')');
    nav('survey'); await wait(600);
    ok(!$('v-replay').classList.contains('hidden'), 'Survey opens from the sidebar');
    ok(RP.mapInited && RP.map, 'map initialised on launch');
    ok(!!RP.tileLayers.street._toralVector, 'standard basemap is the vector (OpenFreeMap) layer');
    ok(shown($('rp-upload-zone')) && !shown($('rp-survey-page')), 'start options shown before a survey');
    const loaded = await toralLoadSurvey('yolo11n');
    ok(loaded === 8, 'survey of 8 geotagged frames processed (' + loaded + ')');
    const bld = RP.frames.reduce((s, f) => s + (f.detections || []).length, 0);
    ok(bld > 0, 'detections returned from backend (' + bld + ' buildings)');
    ok(RP.frames.every((f) => f.hasGps), 'all frames read GPS from EXIF');
    ok(RP.markers.length > 0, 'pins on the map (' + RP.markers.length + ')');
    ok(!shown($('rp-upload-zone')) && shown($('rp-survey-page')), 'panel switched to the survey');
    ok($('rps-frames').textContent === '8' && $('rps-bldg').textContent === String(bld), 'summary numbers match (' + $('rps-frames').textContent + ' frames, ' + $('rps-bldg').textContent + ' buildings)');
    await wait(300);
    ok(!$('mp-ds-dist').hidden && $('mp-ds-bar').children.length > 0, 'damage distribution bar rendered');
    const anyDS2 = RP.frames.some((f) => (f.detections || []).some((d) => ['DS2', 'DS3', 'DS4'].includes(d.ds)));
    ok(anyDS2 ? !$('mp-queue-section').hidden && $('mp-queue').children.length > 0 : $('mp-queue-section').hidden,
      'needs-attention list ' + (anyDS2 ? 'lists DS2+ frames (' + $('mp-queue').children.length + ')' : 'hidden (no DS2+ frames)'));
    if (anyDS2) {
      const row = $('mp-queue').querySelector('[data-frame]'); const idx = +row.dataset.frame;
      row.click(); await wait(900);
      ok(RP.currentIdx === idx, 'clicking a needs-attention row selects that frame (' + RP.currentIdx + ')');
      ok($('rp-frame-badge').textContent === RP.frames[idx].name, 'place card shows the frame name');
      ok(shown($('rp-frame-el')), 'frame image visible in the panel');
    }
    ok(shown($('rp-playbar')), 'replay transport visible over the map');
    rpJumpFrame('next'); await wait(400);
    ok(RP.currentIdx >= 0, 'next-frame works (' + RP.currentIdx + ')');
    rpToggleFullscreen(); await wait(400);
    ok($('v-replay').classList.contains('panel-hidden'), 'hide-panel button hides the panel');
    rpToggleFullscreen(); await wait(400);
    ok(!$('v-replay').classList.contains('panel-hidden'), 'and shows it again');
    rpToggleDSFilterMenu({ stopPropagation() {} }); await wait(100);
    ok(!$('rp-dsf-pop').classList.contains('hidden'), 'damage filter popover opens');
    rpSetDSPreset('crit'); await wait(300);
    rpSetDSPreset('all'); await wait(300);
    rpClosePickers?.();
    rpSetTileLayer('satellite'); await wait(300);
    ok(RP.activeTile === 'satellite', 'satellite layer switch');
    rpSetTileLayer('street'); await wait(300);
    Shell.setTheme('dark'); await wait(600);
    ok(RP.tileLayers.street._toralDark === true, 'basemap switches to the dark style with the theme');
    Shell.setTheme('light'); await wait(300);
    nav('overview'); await wait(500);
    ok($('d-b').textContent !== '0', 'Overview reflects the survey (' + $('d-b').textContent + ')');
    nav('survey'); await wait(300);
    surveyReset(); await wait(500);
    const z = $('rp-upload-zone'), lr = z.querySelector('.list-group').getBoundingClientRect(), zr = z.getBoundingClientRect();
    ok(getComputedStyle(z).display === 'block' && lr.width > zr.width * 0.8, `New survey restores the start panel layout (list ${Math.round(lr.width)} of ${Math.round(zr.width)} px)`);
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
