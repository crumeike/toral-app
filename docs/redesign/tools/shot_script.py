"""Run a JS snippet in the app, then screenshot. Same isolation and save-stubbing as smoke.py.

usage: python shot_script.py OUT.png 'JS (awaited)' [--size 1512x945] [--with load_survey.js] [--wait 1500]
"""
import argparse, asyncio, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import run_jobs

HERE = os.path.dirname(os.path.abspath(__file__))
FRONT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "frontend"))
NO_SAVE = re.search(r'^NO_SAVE = (".*")$', open(os.path.join(HERE, "smoke.py")).read(), re.M).group(1)
NO_SAVE = eval(NO_SAVE)  # the literal from smoke.py, so both tools stub the same writes

ap = argparse.ArgumentParser()
ap.add_argument("out"); ap.add_argument("js")
ap.add_argument("--size", default="1512x945"); ap.add_argument("--with", dest="pre", action="append", default=[])
ap.add_argument("--wait", type=int, default=1500); ap.add_argument("--scale", type=float, default=1)
a = ap.parse_args()
w, h = map(int, a.size.split("x"))
pre = "".join(open(os.path.join(HERE, p) if not os.path.isabs(p) else p).read() for p in a.pre)
script = pre + "\n(async()=>{ await new Promise(r=>setTimeout(r,1500)); " + a.js + " })()"
job = {"url": "file://" + os.path.join(FRONT, "index.html"), "width": w, "height": h, "scale": a.scale,
       "script": script, "wait_ms": a.wait, "png": os.path.abspath(a.out), "key": "shot",
       "prelude": NO_SAVE + "window.confirm=()=>true;window.alert=()=>{};window.__prompts=[];window.prompt=(m,d)=>{window.__prompts.push(m);return d||'';};"}
r = asyncio.run(run_jobs([job], concurrency=1))[0]
print("saved", a.out, "| console errors:", len(r["errors"]))
for e in r["errors"]: print("  ", e[:200])
