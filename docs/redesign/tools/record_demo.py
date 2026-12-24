"""Record the scripted app demo (demo_app.js) to an H.264 MP4 for the README.

usage: python record_demo.py OUT.mp4 [--size 1440x900] [--scale 1.5] [--out-w 1920] [--fps 30] [--fast 6]
Backend waits marked by the script (window.__demoFast) play `--fast` times quicker. Session saves are
stubbed exactly as in smoke.py, so recording never writes to the ops database.
"""
import argparse, asyncio, base64, os, re, sys
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import run_jobs

HERE = os.path.dirname(os.path.abspath(__file__))
FRONT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "frontend"))
NO_SAVE = eval(re.search(r'^NO_SAVE = (".*")$', open(os.path.join(HERE, "smoke.py")).read(), re.M).group(1))

ap = argparse.ArgumentParser()
ap.add_argument("out"); ap.add_argument("--size", default="1440x900"); ap.add_argument("--scale", type=float, default=1.5)
ap.add_argument("--out-w", type=int, default=1920); ap.add_argument("--fps", type=int, default=30); ap.add_argument("--fast", type=float, default=6)
a = ap.parse_args()
w, h = map(int, a.size.split("x"))
script = open(os.path.join(HERE, "load_survey.js")).read() + "\n" + open(os.path.join(HERE, "demo_app.js")).read()
job = {"url": "file://" + os.path.join(FRONT, "index.html"), "width": w, "height": h, "scale": a.scale, "boot_ms": 2500,
       "script": script, "wait_ms": 600, "key": "demo", "record": {"quality": 90},
       "result_expr": "({fast: window.__demoFast || [], err: window.__demoError || null, reply: window.__demoReply || '', dets: window.__demoDetections || []})",
       "prelude": NO_SAVE + "window.confirm=()=>true;window.alert=()=>{};"}
r = asyncio.run(run_jobs([job], concurrency=1))[0]
frames, res = r["frames"], r["result"] or {}
print(f"captured {len(frames)} screencast frames; console errors {len(r['errors'])}; script error {res.get('err')}")
for e in r["errors"]: print("  ", e[:200])
if not frames: sys.exit(1)
with open(os.path.splitext(a.out)[0] + "_transcript.txt", "w") as fh:
    fh.write("Detections:\n" + "\n".join(res.get("dets") or []) + "\n\nAssistant reply:\n" + (res.get("reply") or "") + "\n")

# Build a constant-rate timeline: real time, except marked waits run `fast` times quicker.
fast = [(s, e) for s, e in res.get("fast", []) if e]
t0 = frames[0][0]
def video_time(t):
    # Real elapsed time, minus the part of each marked wait that the speed-up removes.
    saved = sum(max(0.0, min(t, e) - max(t0, s)) for s, e in fast)
    return (t - t0) - saved * (1 - 1 / a.fast)
vt = [video_time(t) for t, _ in frames]
out_h = int(round(a.out_w * h / w / 2) * 2)
vw = cv2.VideoWriter(a.out, cv2.VideoWriter_fourcc(*"avc1"), a.fps, (a.out_w, out_h))
decoded = {}
def img(i):
    if i not in decoded:
        decoded.clear()
        im = cv2.imdecode(np.frombuffer(base64.b64decode(frames[i][1]), np.uint8), cv2.IMREAD_COLOR)
        decoded[i] = cv2.resize(im, (a.out_w, out_h), interpolation=cv2.INTER_AREA)
    return decoded[i]
j, n = 0, int((vt[-1] + 1.0) * a.fps)
for k in range(n):
    t = k / a.fps
    while j + 1 < len(frames) and vt[j + 1] <= t: j += 1
    vw.write(img(j))
vw.release()
print(f"wrote {a.out}: {n / a.fps:.1f}s at {a.fps} fps, {a.out_w}x{out_h}, {os.path.getsize(a.out) / 1e6:.1f} MB")
