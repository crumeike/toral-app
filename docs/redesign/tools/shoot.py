"""Screenshot harness for the TORAL frontend redesign (Chrome DevTools Protocol).

Renders each view x theme x viewport in an isolated headless Chrome context, waits in
real time (so vector maps and network tiles finish), and records console errors.

usage: python shoot.py OUTDIR [--views map,analyze] [--themes light,dark] [--sizes desktop,tablet,phone]
                              [--go 'JS with %s for the view'] [--wait 3000] [--field] [--entry index.html]
Default --go navigates with the hash router: location.hash = '#/<view>'.
"""
import argparse, asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import run_jobs

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
FRONT = os.path.join(ROOT, "frontend")
SIZES = {"desktop": (1512, 945, False), "tablet": (1024, 1366, True), "phone": (390, 844, True)}
PREFS_KEYS = ["tornadonet.app.prefs.v1"]
# Screenshots must not write sessions into the real ops database.
NO_SAVE = "(function(){var f=window.fetch;window.fetch=function(u,o){try{var s=String(u&&u.url||u),m=((o&&o.method)||'GET').toUpperCase();if(!window.__allowSave&&m!=='GET'&&/\\/ops\\/(sessions|incidents)/.test(s)){return Promise.resolve(new Response(JSON.stringify({ok:true,test_stub:true,saved_at:new Date().toISOString()}),{status:200,headers:{'Content-Type':'application/json'}}));}}catch(e){}return f.apply(this,arguments);};})();"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--views", default="survey,analyze,assistant,report,overview,cases,models,settings")
    ap.add_argument("--themes", default="light,dark")
    ap.add_argument("--sizes", default="desktop,tablet,phone")
    ap.add_argument("--go", default="location.hash='#/%s'")
    ap.add_argument("--wait", type=int, default=3000)
    ap.add_argument("--entry", default="index.html")
    ap.add_argument("--field", action="store_true")
    ap.add_argument("--scale", type=float, default=1)
    ap.add_argument("--script-file", help="JS file evaluated before --go (e.g. load_survey.js)")
    a = ap.parse_args()
    out = os.path.abspath(a.out); os.makedirs(out, exist_ok=True)
    url = "file://" + os.path.join(FRONT, a.entry)
    pre_js = open(a.script_file).read() + "\n" if a.script_file else ""
    jobs = []
    for view in a.views.split(","):
        for theme in a.themes.split(","):
            prefs = {"themeMode": theme, "fieldMode": bool(a.field)}
            prelude = NO_SAVE + "".join(
                "try{var p=JSON.parse(localStorage.getItem(%r)||'{}');Object.assign(p,%s);localStorage.setItem(%r,JSON.stringify(p));}catch(e){}"
                % (k, json.dumps(prefs), k) for k in PREFS_KEYS)
            for size in a.sizes.split(","):
                w, h, mobile = SIZES[size]
                jobs.append({"url": url, "width": w, "height": h, "mobile": mobile, "scale": a.scale,
                             "prelude": prelude, "script": pre_js + (a.go % view), "wait_ms": a.wait,
                             "png": os.path.join(out, f"{view}-{theme}-{size}.png"), "key": f"{view}-{theme}-{size}"})
    results = asyncio.run(run_jobs(jobs))
    report = {r["job"]["key"]: r["errors"] for r in results}
    json.dump(report, open(os.path.join(out, "console.json"), "w"), indent=1)
    bad = {k: v for k, v in report.items() if v}
    print(f"{len(jobs)} shots -> {out}; {len(bad)} with console errors")
    seen = set()
    for k, v in bad.items():
        for line in v:
            if line not in seen: seen.add(line); print(" ", k, line[:240])


if __name__ == "__main__":
    main()
