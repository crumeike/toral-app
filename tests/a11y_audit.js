// Accessibility audit of the visible UI: unnamed controls, unlabeled fields, images without alt.
window.toralA11y = function () {
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.innerText || el.querySelector('img[alt]')?.alt || '').trim();
  const out = [];
  const where = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].slice(0, 2).join('.')) + ' in ' + (el.closest('[id^="v-"]')?.id || el.closest('aside,nav,.menu,.sheet')?.className.split(' ')[0] || 'shell');
  document.querySelectorAll('button, a[href], [role="button"], [onclick]:not(body)').forEach((el) => {
    if (!vis(el)) return;
    if (el.tagName === 'DIV' && !el.getAttribute('role') && el.querySelector('button')) return;
    if (!name(el)) out.push('unnamed control ' + where(el));
    if (el.matches('[onclick]:not(button):not(a):not([role]):not(input):not(select):not(label)') && !el.closest('button')) out.push('clickable without role/keyboard ' + where(el));
  });
  document.querySelectorAll('input:not([type="hidden"]):not([type="file"]), select, textarea').forEach((el) => {
    if (!vis(el)) return;
    const labelled = el.getAttribute('aria-label') || el.getAttribute('title') || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest('label');
    if (!labelled) out.push('unlabeled field ' + where(el) + (el.placeholder ? ' (placeholder only)' : ''));
  });
  document.querySelectorAll('img').forEach((el) => { if (vis(el) && !el.hasAttribute('alt')) out.push('img without alt ' + where(el)); });
  return [...new Set(out)];
};
