// Loads the 8 geotagged fixture frames into the Map survey (real detection against the backend).
window.toralLoadSurvey = async function (model = 'yolo11n') {
  const base = (location.origin === 'null' ? 'file://' : location.origin) + location.pathname.replace(/frontend\/[^/]*$/, 'docs/redesign/fixtures/survey/');
  const files = [];
  for (let i = 1; i <= 8; i++) {
    const name = `frame_${String(i).padStart(2, '0')}.jpg`;
    const blob = await (await fetch(base + name)).blob();
    files.push(new File([blob], name, { type: 'image/jpeg', lastModified: Date.UTC(2021, 11, 11, 16, i) }));
  }
  const sel = document.getElementById('sv-model'); if (sel) sel.value = model;
  await rpLoadFolder(files);
  const t0 = Date.now();
  while ((!RP.frames.length || RP.frames.length < 8) && Date.now() - t0 < 90000) await new Promise((r) => setTimeout(r, 300));
  await new Promise((r) => setTimeout(r, 1500));
  return RP.frames.length;
};
