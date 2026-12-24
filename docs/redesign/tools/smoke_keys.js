(async () => {
  const R = [];
  const ok = (c, m) => R.push((c ? 'PASS ' : 'FAIL ') + m);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await wait(1500);
    const win = !Shell.IS_MAC;
    const kbds = [...document.querySelectorAll('kbd')].map((k) => k.textContent.trim()).filter(Boolean);
    const titles = [...document.querySelectorAll('[title]')].map((e) => e.title).filter((t) => /⌘|Ctrl\+/.test(t));
    Shell.openPalette(); await wait(200);
    const hints = [...document.querySelectorAll('.hint')].map((h) => h.textContent.trim()).filter((h) => /⌘|Ctrl/.test(h));
    Shell.closePalette();
    const all = kbds.concat(titles, hints).join(' | ');
    if (win) {
      ok(!/⌘/.test(all), 'Windows: no ⌘ symbols in shortcut labels');
      ok(/Ctrl\+K/.test(all) && /Ctrl\+J/.test(all) && /Ctrl\+,/.test(all), 'Windows: Ctrl+K / Ctrl+J / Ctrl+, shown');
    } else {
      ok(/⌘K/.test(all) && !/Ctrl\+/.test(all), 'Mac: ⌘ labels kept');
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: win, metaKey: !win, bubbles: true })); await wait(200);
    ok(!document.getElementById('palette')?.classList.contains('hidden') || document.querySelector('.palette.open, .palette:not(.hidden)'), 'the shown shortcut opens the palette');
    R.push('INFO labels: ' + all);
  } catch (e) { R.push('FAIL exception: ' + (e && e.stack || e)); }
  const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = R.join('\n'); document.body.appendChild(pre);
})();
