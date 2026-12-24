"""Behavioral smoke test for the TORAL frontend, run in headless Chrome against the live backend.

usage: python tests/smoke.py [tests/smoke_x.js ...]   (default: smoke_shell.js)
Needs Google Chrome and a running server (uvicorn api.main:app --port 8000).
Each test script runs after boot and publishes its PASS/FAIL lines in <pre id="smoke">.
Tests that use the survey fixtures (toralLoadSurvey) get load_survey.js added automatically.
"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import run_jobs

HERE = os.path.dirname(os.path.abspath(__file__))
FRONT = os.path.abspath(os.path.join(HERE, "..", "frontend"))
tests = sys.argv[1:] or [os.path.join(HERE, "smoke_shell.js")]
# Tests must not write sessions into the real ops database: stub session saves (set window.__allowSave to opt in).
NO_SAVE = "(function(){var f=window.fetch;window.fetch=function(u,o){try{var s=String(u&&u.url||u),m=((o&&o.method)||'GET').toUpperCase();if(!window.__allowSave&&m!=='GET'&&/\\/ops\\/(sessions|incidents)/.test(s)){return Promise.resolve(new Response(JSON.stringify({ok:true,test_stub:true,saved_at:new Date().toISOString()}),{status:200,headers:{'Content-Type':'application/json'}}));}}catch(e){}return f.apply(this,arguments);};})();"
# SMOKE_PLATFORM=Win32 makes the page see a Windows browser (checks OS-aware shortcut labels).
PLAT = os.environ.get("SMOKE_PLATFORM")
PLAT_JS = ("(function(){var p=%r;Object.defineProperty(Navigator.prototype,'platform',{get:function(){return p}});"
           "Object.defineProperty(Navigator.prototype,'userAgentData',{get:function(){return {platform:p.indexOf('Win')===0?'Windows':p}}});})();" % PLAT) if PLAT else ""
# Sign-in tests use the passwords from the repo's .env (TORAL_ADMIN_PASSWORD etc.). A database made before
# those settings existed still has the old built-in defaults, so those are the fallback here (tests only).
try:
    from dotenv import dotenv_values
    ENV = dotenv_values(os.path.join(HERE, "..", ".env"))
except Exception:
    ENV = {}
_pw = lambda role, old: os.environ.get(f"TORAL_{role.upper()}_PASSWORD") or ENV.get(f"TORAL_{role.upper()}_PASSWORD") or old
CREDS = {"admin": _pw("admin", "admin123"), "reviewer": _pw("reviewer", "review123"), "analyst": _pw("analyst", "analyst123")}
CREDS_JS = ("window.__testCreds=%s;window.__fillLogin=function(role){var pw=window.__testCreds[role];"
            "['auth','settings-auth','gate-auth'].forEach(function(p){var u=document.getElementById(p+'-username'),"
            "w=document.getElementById(p+'-password');if(u)u.value=role;if(w)w.value=pw;});};" % json.dumps(CREDS))
jobs = []
for t in tests:
    body = open(t, encoding="utf-8").read()
    if "toralLoadSurvey" in body and "window.toralLoadSurvey =" not in body:
        body = open(os.path.join(HERE, "load_survey.js"), encoding="utf-8").read() + "\n" + body
    # Tests publish results by appending <pre id="smoke">; we wait for it.
    script = body
    wait_expr = """new Promise(res => { const t0 = Date.now(); (function poll(){
        const el = document.getElementById('smoke');
        if (el) return res(el.textContent);
        if (Date.now() - t0 > 380000) return res('FAIL test timed out');
        setTimeout(poll, 250); })(); })"""
    jobs.append({"url": "file://" + os.path.join(FRONT, "index.html"), "width": 1400, "height": 900,
                 "script": script, "wait_ms": 0, "result_expr": wait_expr, "png": None, "key": os.path.basename(t),
                 "prelude": PLAT_JS + NO_SAVE + CREDS_JS + "window.confirm=()=>true;window.alert=()=>{};window.prompt=(m,d)=>'TORAL smoke test session';window.print=()=>{window.__printed=(window.__printed||0)+1;};",
                 "pdf": os.environ.get("SMOKE_PDF") or None})
results = asyncio.run(run_jobs(jobs, concurrency=1))
code = 0
for r in results:
    lines = (r["result"] or "FAIL no result").strip().splitlines()
    fails = [l for l in lines if l.startswith("FAIL")]
    print(f"== {r['job']['key']}"); print("\n".join(lines))
    print(f"-- {len(lines) - len(fails)} passed, {len(fails)} failed; {len(r['errors'])} console errors")
    for e in r["errors"]: print("  ", e[:240])
    if fails or r["errors"]: code = 1
sys.exit(code)
