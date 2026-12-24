try {
  const prefs = JSON.parse(localStorage.getItem('tornadonet.app.prefs.v1') || '{}');
  const mode = prefs.themeMode || 'system';
  const dark = mode === 'system'
    ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
    : mode === 'dark';
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (prefs.fieldMode) document.documentElement.setAttribute('data-field', '');
} catch (_) {
  document.documentElement.dataset.themeMode = 'system';
  document.documentElement.dataset.theme = 'light';
}
