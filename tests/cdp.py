"""Minimal Chrome DevTools Protocol driver used by the TORAL redesign tools.

Launches one headless Chrome, and for each job opens an isolated browser context
(separate localStorage), emulates the viewport, runs a prelude before page scripts,
loads the page, runs a script, waits in real time, and captures a screenshot plus
console errors.
"""
import asyncio, base64, json, os, socket, subprocess, tempfile, time, urllib.request
import websockets

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def _free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


class Browser:
    def __init__(self):
        self.port = _free_port()
        self.prof = tempfile.mkdtemp(prefix="toralcdp-")
        self.proc = subprocess.Popen(
            [CHROME, "--headless=new", f"--remote-debugging-port={self.port}", f"--user-data-dir={self.prof}",
             "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--hide-scrollbars",
             "--allow-file-access-from-files", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--auto-accept-this-tab-capture", "--auto-select-tab-capture-source-by-title=TORAL", "--no-first-run", "--no-default-browser-check", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                info = json.load(urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/version", timeout=1))
                self.ws_url = info["webSocketDebuggerUrl"]; break
            except Exception:
                time.sleep(0.1)
        else:
            raise RuntimeError("Chrome did not start")

    def close(self):
        self.proc.terminate()
        try: self.proc.wait(5)
        except Exception: self.proc.kill()
        import shutil
        shutil.rmtree(self.prof, ignore_errors=True)  # Chrome profiles are large; never leave them behind


class Session:
    """One websocket connection; supports flat-mode sessions for targets."""
    def __init__(self, ws):
        self.ws, self.n, self.pending, self.listeners = ws, 0, {}, []

    async def pump(self):
        async for raw in self.ws:
            msg = json.loads(raw)
            if "id" in msg and msg["id"] in self.pending:
                self.pending.pop(msg["id"]).set_result(msg)
            else:
                for fn in self.listeners: fn(msg)

    async def send(self, method, params=None, session_id=None):
        self.n += 1
        fut = asyncio.get_event_loop().create_future()
        self.pending[self.n] = fut
        msg = {"id": self.n, "method": method, "params": params or {}}
        if session_id: msg["sessionId"] = session_id
        await self.ws.send(json.dumps(msg))
        res = await asyncio.wait_for(fut, 400)
        if "error" in res: raise RuntimeError(f"{method}: {res['error']}")
        return res.get("result", {})


async def run_jobs(jobs, concurrency=4):
    """jobs: dicts with url, width, height, mobile, prelude, script, wait_ms, png (or None), result_expr (optional)."""
    br = Browser()
    try:
        async with websockets.connect(br.ws_url, max_size=2**28) as ws:
            sess = Session(ws)
            pump = asyncio.create_task(sess.pump())
            sem = asyncio.Semaphore(concurrency)

            async def one(job):
                async with sem:
                    ctx = (await sess.send("Target.createBrowserContext"))["browserContextId"]
                    tid = (await sess.send("Target.createTarget", {"url": "about:blank", "browserContextId": ctx}))["targetId"]
                    sid = (await sess.send("Target.attachToTarget", {"targetId": tid, "flatten": True}))["sessionId"]
                    errors = []

                    def on(msg):
                        if msg.get("sessionId") != sid: return
                        m, p = msg.get("method"), msg.get("params", {})
                        if m == "Runtime.exceptionThrown":
                            d = p.get("exceptionDetails", {})
                            errors.append("Uncaught " + (d.get("exception", {}).get("description") or d.get("text", ""))[:240])
                        elif m == "Runtime.consoleAPICalled" and p.get("type") == "error":
                            errors.append("console.error " + " ".join(str(a.get("value", a.get("description", ""))) for a in p.get("args", []))[:240])
                        elif m == "Log.entryAdded" and p.get("entry", {}).get("level") == "error":
                            e = p["entry"]; errors.append(f"{e.get('source')}: {e.get('text','')[:200]} {e.get('url','')[:120]}")
                    sess.listeners.append(on)
                    try:
                        for dom in ("Runtime.enable", "Page.enable", "Log.enable"):
                            await sess.send(dom, session_id=sid)
                        await sess.send("Emulation.setDeviceMetricsOverride", {
                            "width": job["width"], "height": job["height"], "deviceScaleFactor": job.get("scale", 1),
                            "mobile": bool(job.get("mobile"))}, session_id=sid)
                        if job.get("mobile"):
                            await sess.send("Emulation.setTouchEmulationEnabled", {"enabled": True}, session_id=sid)
                        if job.get("prelude"):
                            await sess.send("Page.addScriptToEvaluateOnNewDocument", {"source": job["prelude"]}, session_id=sid)
                        await sess.send("Page.navigate", {"url": job["url"]}, session_id=sid)
                        # Wait for the page (and its CDN scripts) to finish loading, then let the app boot.
                        for _ in range(240):
                            r = await sess.send("Runtime.evaluate", {"expression": "document.readyState === 'complete' && typeof Shell !== 'undefined'", "returnByValue": True}, session_id=sid)
                            if r.get("result", {}).get("value"): break
                            await asyncio.sleep(0.25)
                        await asyncio.sleep(job.get("boot_ms", 1200) / 1000)
                        frames = []
                        if job.get("record"):
                            # Screencast: Chrome pushes a JPEG whenever the page repaints; ack each one.
                            def on_frame(msg):
                                if msg.get("sessionId") == sid and msg.get("method") == "Page.screencastFrame":
                                    p = msg["params"]; frames.append((p["metadata"]["timestamp"], p["data"]))
                                    asyncio.ensure_future(sess.send("Page.screencastFrameAck", {"sessionId": p["sessionId"]}, session_id=sid))
                            sess.listeners.append(on_frame)
                            rec = job["record"]
                            await sess.send("Page.startScreencast", {"format": "jpeg", "quality": rec.get("quality", 88),
                                            "maxWidth": rec.get("max_w", 3000), "maxHeight": rec.get("max_h", 2000), "everyNthFrame": 1}, session_id=sid)
                        if job.get("script"):
                            await sess.send("Runtime.evaluate", {"expression": job["script"], "awaitPromise": True}, session_id=sid)
                        if job.get("record"):
                            await asyncio.sleep(job.get("wait_ms", 0) / 1000)
                            await sess.send("Page.stopScreencast", session_id=sid)
                            sess.listeners.remove(on_frame)
                        await asyncio.sleep(job.get("wait_ms", 2500) / 1000)
                        result = None
                        if job.get("result_expr"):
                            r = await sess.send("Runtime.evaluate", {"expression": job["result_expr"], "awaitPromise": True, "returnByValue": True}, session_id=sid)
                            result = r.get("result", {}).get("value")
                        if job.get("pdf"):
                            pdf = await sess.send("Page.printToPDF", {"printBackground": True, "preferCSSPageSize": True}, session_id=sid)
                            with open(job["pdf"], "wb") as f: f.write(base64.b64decode(pdf["data"]))
                        if job.get("png"):
                            shot = await sess.send("Page.captureScreenshot", {"format": "png"}, session_id=sid)
                            with open(job["png"], "wb") as f: f.write(base64.b64decode(shot["data"]))
                        return {"job": job, "errors": errors, "result": result, "frames": frames}
                    finally:
                        sess.listeners.remove(on)
                        try: await sess.send("Target.disposeBrowserContext", {"browserContextId": ctx})
                        except Exception: pass

            results = await asyncio.gather(*(one(j) for j in jobs))
            pump.cancel()
            return results
    finally:
        br.close()
