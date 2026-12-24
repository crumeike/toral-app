// Scripted product demo for the README: Analyze → Assistant → Survey replay → Report.
// Runs inside the app (after load_survey.js). Adds a visible cursor and captions; marks the
// waits on the backend in window.__demoFast so the recorder can speed those stretches up.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  window.__demoFast = [];
  const fastStart = () => window.__demoFast.push([Date.now() / 1000, null]);
  const fastEnd = () => { const m = window.__demoFast[window.__demoFast.length - 1]; if (m && m[1] == null) m[1] = Date.now() / 1000; };

  const st = document.createElement('style');
  st.textContent = `
    #demo-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; width: 26px; height: 26px;
      transform: translate(720px, 520px); transition: transform 750ms cubic-bezier(.45,0,.2,1); filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); }
    #demo-cursor .ring { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%;
      background: rgba(10,132,255,.35); transform: scale(0); opacity: 0; }
    #demo-cursor.click .ring { animation: demo-ring 420ms ease-out; }
    @keyframes demo-ring { 0% { transform: scale(.2); opacity: 1; } 100% { transform: scale(1.6); opacity: 0; } }
    #demo-cap { position: fixed; top: 16px; left: 50%; z-index: 2147483646; transform: translate(-50%, -8px); opacity: 0;
      padding: 9px 18px; border-radius: 999px; background: rgba(20,20,22,.86); color: #fff; font: 600 16px/1.3 -apple-system, "Segoe UI", sans-serif;
      letter-spacing: .1px; box-shadow: 0 8px 24px rgba(0,0,0,.25); transition: opacity 300ms, transform 300ms; pointer-events: none; white-space: nowrap; }
    #demo-cap.on { opacity: 1; transform: translate(-50%, 0); }
    #demo-cap b { color: #64a8ff; margin-right: 8px; }`;
  document.head.appendChild(st);
  const cur = document.createElement('div'); cur.id = 'demo-cursor';
  cur.innerHTML = '<span class="ring"></span><svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5 19.5 12l-6.6 1.6 3.9 7.2-2.7 1.4-3.9-7.2L5.6 19.6Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  document.body.appendChild(cur);
  const cap = document.createElement('div'); cap.id = 'demo-cap'; document.body.appendChild(cap);
  let cx = 720, cy = 520;

  const caption = async (step, text) => { cap.classList.remove('on'); await wait(250); cap.innerHTML = (step ? `<b>${step}</b>` : '') + text; cap.classList.add('on'); await wait(400); };
  const hideCaption = () => cap.classList.remove('on');
  const moveTo = async (el, dx = 0, dy = 0) => {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) return null;
    el.scrollIntoView?.({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    cx = r.left + r.width / 2 + dx; cy = r.top + r.height / 2 + dy;
    cur.style.transform = `translate(${cx - 4}px, ${cy - 2}px)`;
    await wait(800);
    return el;
  };
  const click = async (el, dx, dy) => {
    el = await moveTo(el, dx, dy); if (!el) return;
    cur.classList.remove('click'); void cur.offsetWidth; cur.classList.add('click');
    await wait(160); el.click(); await wait(350);
  };
  const type = async (el, text) => {
    el = await moveTo(el); el.focus();
    for (const ch of text) { el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true })); await wait(38 + Math.random() * 30); }
  };
  const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const until = async (fn, ms = 120000) => { const t0 = Date.now(); while (!fn() && Date.now() - t0 < ms) await wait(250); };
  const scroller = (el) => { for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 4) return n; } return document.scrollingElement; };
  const smoothScroll = async (el, px, ms) => { const sc = scroller(el), y0 = sc.scrollTop, t0 = performance.now();
    while (performance.now() - t0 < ms) { const k = (performance.now() - t0) / ms; sc.scrollTop = y0 + px * (k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2); await wait(16); } };

  try {
    nav('analyze'); await wait(1200);

    // 1 · Analyze
    await caption('1', 'Analyze a street-view photo with TORAL');
    await wait(900);
    await click(document.querySelectorAll('#preview-placeholder .az-demo')[2]);
    await until(() => /Ready/.test($('prev-status').textContent), 20000);
    await wait(1400);
    await click($('run-analysis-btn'));
    fastStart(); await until(() => S.results && S.results.length); fastEnd();
    await wait(1200);
    const rows = [...document.querySelectorAll('#det-list .det-row')];
    for (const r of rows.slice(0, 3)) { await moveTo(r); r.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); await wait(700); }
    await wait(800);

    // 2 · Assistant
    await caption('2', 'Ask the Assistant about the results');
    await click($('assess-asst-btn').offsetParent ? $('assess-asst-btn') : document.querySelector('#az-next [onclick="askAssessAssistant()"]'));
    await wait(700);
    await type($('chat-in'), 'Which building should a field team check first, and why?');
    await wait(300);
    await click($('send-chat-btn'));
    fastStart(); await wait(800); await until(() => !document.querySelector('#chat-msgs .pulse'), 150000); fastEnd();
    window.__demoReply = ([...document.querySelectorAll('#chat-msgs .cm.a .cb')].pop()?.innerText || '').trim();
    window.__demoDetections = S.results.map((r, i) => `Building ${i + 1}: ${r.ds} ${Math.round(r.conf * 100)}% x ${Math.round(r.bbox[0])}-${Math.round(r.bbox[2])} of ${S._img.naturalWidth}`);
    await wait(600);
    // Show the reasoning for a moment, then the answer.
    const thought = [...document.querySelectorAll('#chat-msgs details.cm-think')].pop();
    if (thought) { await click(thought.querySelector('summary')); await wait(2600); await click(thought.querySelector('summary')); await wait(500); }
    await smoothScroll(document.querySelector('#chat-msgs .cm.a:last-child') || $('chat-msgs'), 420, 2600);
    await wait(2200);
    await click('.asst-drawer [data-act="close"]');

    // 3 · Survey
    await caption('3', 'Replay a geotagged survey: every frame lands on the map');
    await click(document.querySelector('.side-item[data-route="survey"], [data-route="survey"]'));
    await wait(900);
    await moveTo('#rp-upload-zone .list-row');
    fastStart(); await toralLoadSurvey('toral'); fastEnd();
    await wait(1500);
    await click($('rp-play-btn'));
    await wait(6500);
    await click($('rp-play-btn'));
    await wait(600);

    await caption('3', 'Open any frame large, with the map alongside');
    await click($('sv-expand-btn'));
    await wait(1200); hideCaption();          // the caption would cover the viewer's header
    await wait(600);
    await moveTo('.svv-nav .icon-btn:last-child'); key('ArrowLeft'); await wait(1600); key('ArrowLeft'); await wait(1800);
    await click('#sv-viewer .svv-head > .icon-btn');
    await wait(900);

    // 4 · Report
    await caption('4', 'Turn the survey into a report');
    await click($('rp-open-report-btn'));
    await wait(1500);
    await click($('rpt-event-suggest'));                 // event name from the survey's GPS
    await until(() => ($('rpt-event').textContent || '').trim(), 15000);
    await wait(1200);
    await click($('gen-btn'));
    fastStart(); await wait(800); await until(() => $('gen-sp').classList.contains('hidden'), 180000); fastEnd();
    await wait(1200);
    await moveTo('#rpt-body', 0, 120);
    await smoothScroll($('rpt-body'), 1300, 7000);
    await wait(1500);

    await caption('', 'TORAL: tornado damage assessment from street-view imagery');
    await wait(3000);
    hideCaption();
  } catch (e) {
    window.__demoError = String(e && e.stack || e);
  }
  window.__demoDone = true;
})();
