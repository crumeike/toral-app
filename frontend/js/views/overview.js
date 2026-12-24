/* TORAL: Overview: show the empty state when the current session has no results. */
(function () {
  'use strict';
  const view = document.getElementById('v-dashboard');
  const imgs = document.getElementById('d-i'), bld = document.getElementById('d-b');
  if (!view || !imgs || !bld) return;
  const sync = () => view.classList.toggle('is-empty', (+imgs.textContent || 0) === 0 && (+bld.textContent || 0) === 0);
  [imgs, bld].forEach((el) => new MutationObserver(sync).observe(el, { childList: true, characterData: true, subtree: true }));
  sync();
})();
