"""Security checks: accounts, password storage, CORS, sign-in mode and the AI request guard.

Starts throwaway servers on port 8011, each with its own temporary database, so the real ops database
is never touched. Provider keys are fake, so nothing that gets past the guard can cost money.
usage: python docs/redesign/tools/security_check.py
"""
import hashlib, os, sqlite3, subprocess, sys, tempfile, time, json, urllib.request, urllib.error

PY = sys.executable
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
TMP = tempfile.mkdtemp(prefix="toral_sec_")
R = []
ok = lambda c, m: R.append(("PASS " if c else "FAIL ") + m)


def serve(db, **env):
    e = dict(os.environ, TORAL_OPS_DB=db)
    for k in ("TORAL_ADMIN_PASSWORD", "TORAL_REVIEWER_PASSWORD", "TORAL_ANALYST_PASSWORD", "TORAL_CORS_ORIGINS", "TORAL_REQUIRE_SIGNIN"):
        e[k] = ""  # explicit blanks so .env cannot fill them
    e.update(env)
    log = open(os.path.join(TMP, f"log_{len(R)}_{time.time():.0f}.txt"), "w+")
    p = subprocess.Popen([PY, "-m", "uvicorn", "api.main:app", "--port", "8011"], cwd=ROOT, env=e, stdout=log, stderr=subprocess.STDOUT)
    for _ in range(240):
        try:
            urllib.request.urlopen("http://127.0.0.1:8011/ops/config", timeout=1); break
        except Exception:
            time.sleep(0.5)
    return p, log


def stop(p):
    p.terminate(); p.wait(15)


def req(path, method="GET", body=None, headers=None):
    h = {"Content-Type": "application/json", **(headers or {})}
    r = urllib.request.Request("http://127.0.0.1:8011" + path, method=method, headers=h,
                               data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            return resp.status, dict(resp.headers), json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), json.loads(e.read() or b"{}")


login = lambda u, pw: req("/auth/login", "POST", {"username": u, "password": pw})

# A. Fresh database, no passwords configured
db = os.path.join(TMP, "a.sqlite3"); p, log = serve(db)
log.seek(0); text = log.read()
users = [r[0] for r in sqlite3.connect(db).execute("select username from users")]
ok(users == ["admin"], f"fresh install creates only admin ({users})")
pw = text.split("created account 'admin' with password ")[1].split()[0] if "with password " in text else ""
ok(len(pw) >= 12, "random admin password printed once in the log")
ok(login("admin", pw)[0] == 200, "admin signs in with the printed password")
ok(login("admin", "admin123")[0] == 401, "admin123 does not work on a fresh install")
h = sqlite3.connect(db).execute("select password_hash from users").fetchone()[0]
ok(h.startswith("pbkdf2_sha256$600000$"), "password stored as salted PBKDF2")
# CORS defaults
for origin, allowed in [("http://localhost:5500", True), ("http://127.0.0.1:8000", True), ("null", True), ("https://evil.example", False)]:
    s, hd, _ = req("/ops/config", headers={"Origin": origin})
    got = hd.get("access-control-allow-origin") or hd.get("Access-Control-Allow-Origin")
    ok((got == origin) == allowed, f"CORS default {'allows' if allowed else 'blocks'} {origin} (ACAO={got})")
s, _, d = req("/ops/incidents"); ok(s == 200 and d.get("items") == [], "guest can list (empty) sessions when sign-in is not required")
stop(p)

# B. Fresh database with passwords from .env-style settings
db = os.path.join(TMP, "b.sqlite3")
p, log = serve(db, TORAL_ADMIN_PASSWORD="Adm1n-test-pass", TORAL_REVIEWER_PASSWORD="short", TORAL_ANALYST_PASSWORD="Analyst-test-pass")
users = sorted(r[0] for r in sqlite3.connect(db).execute("select username from users"))
ok(users == ["admin", "analyst"], f"accounts from settings; too-short reviewer password ignored ({users})")
ok(login("admin", "Adm1n-test-pass")[0] == 200 and login("analyst", "Analyst-test-pass")[0] == 200, "configured passwords sign in")
s, _, d = req("/auth/users", "POST", {"username": "newperson", "password": "1234567", "role": "analyst", "display_name": "N"},
              headers={"Authorization": "Bearer " + login("admin", "Adm1n-test-pass")[2]["token"]})
ok(s == 400 and "8 characters" in d.get("detail", ""), "new passwords need 8 characters")
stop(p)

# C. Existing database from before this change (plain SHA-256 defaults)
db = os.path.join(TMP, "c.sqlite3"); p, _ = serve(db, TORAL_ADMIN_PASSWORD="Adm1n-test-pass"); stop(p)
con = sqlite3.connect(db)
sha = lambda s: hashlib.sha256(s.encode()).hexdigest()
con.execute("update users set password_hash=? where username='admin'", (sha("admin123"),))
con.execute("insert into users (username,password_hash,role,display_name,created_at) values ('analyst',?,'analyst','A','x')", (sha("analyst123"),))
con.commit(); con.close()
p, log = serve(db, TORAL_ADMIN_PASSWORD="New-admin-pass1")
log.seek(0); text = log.read()
ok(login("admin", "admin123")[0] == 401 and login("admin", "New-admin-pass1")[0] == 200, "old default admin password replaced by TORAL_ADMIN_PASSWORD")
ok("Account 'analyst' still uses its default password" in text, "warning logged for an account still on its default")
ok(login("analyst", "analyst123")[0] == 200, "legacy account still signs in (no lock-out)")
h = sqlite3.connect(db).execute("select password_hash from users where username='analyst'").fetchone()[0]
ok(h.startswith("pbkdf2_sha256$"), "legacy hash upgraded to PBKDF2 at sign-in")
stop(p)

# D. Hosted settings: explicit origins + sign-in required
p, _ = serve(db, TORAL_ADMIN_PASSWORD="New-admin-pass1", TORAL_CORS_ORIGINS="https://toral.example.org", TORAL_REQUIRE_SIGNIN="1")
for origin, allowed in [("https://toral.example.org", True), ("null", False), ("https://evil.example", False), ("http://localhost:5500", True)]:
    s, hd, _ = req("/ops/config", headers={"Origin": origin})
    got = hd.get("access-control-allow-origin") or hd.get("Access-Control-Allow-Origin")
    ok((got == origin) == allowed, f"CORS with TORAL_CORS_ORIGINS {'allows' if allowed else 'blocks'} {origin}")
ok(req("/ops/config")[2].get("signin_required") is True, "config reports signin_required")
ok(req("/ops/incidents")[0] == 401 and req("/ops/chats")[0] == 401, "guests get 401 for Cases and chat history")
ok(req("/ops/sessions", "POST", {"incident": {"id": "x", "title": "t"}, "context": "assess", "snapshot": {}})[0] in (401, 422), "guests cannot save sessions")
tok = login("admin", "New-admin-pass1")[2]["token"]
ok(req("/ops/incidents", headers={"Authorization": "Bearer " + tok})[0] == 200, "signed-in users can list sessions")
stop(p)

# E. AI requests on a sign-in server: fake provider keys, so nothing that passes the guard can cost money
import urllib.parse
def chat(provider="claude", token=None, own_key=""):
    boundary = "toralb"
    fields = {"payload": json.dumps({"messages": [{"role": "user", "content": "hi"}], "max_tokens": 5})}
    if own_key: fields["api_key"] = own_key
    body = "".join(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in fields.items()) + f"--{boundary}--\r\n"
    h = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    if token: h["Authorization"] = "Bearer " + token
    r = urllib.request.Request(f"http://127.0.0.1:8011/chat?provider={provider}", method="POST", headers=h, data=body.encode())
    try:
        with urllib.request.urlopen(r, timeout=60) as resp: return resp.status, resp.read().decode()[:300]
    except urllib.error.HTTPError as e: return e.code, e.read().decode()[:300]
blocked = lambda res: res[0] in (401, 429) and ("Sign in to use" in res[1] or "Request limit reached" in res[1])
FAKE = dict(ANTHROPIC_API_KEY="sk-ant-fake-for-tests", OPENAI_API_KEY="", GEMINI_API_KEY="", XAI_API_KEY="")
p, _ = serve(db, TORAL_ADMIN_PASSWORD="New-admin-pass1", TORAL_REQUIRE_SIGNIN="1", TORAL_AI_LIMIT_PER_HOUR="2", **FAKE)
r = chat(); ok(r[0] == 401 and "Sign in to use Claude" in r[1], f"guest cannot spend the server's Claude key ({r[0]})")
ok(not blocked(chat(own_key="sk-ant-guest-own-fake")), "guest with their own key is let through")
ok(not blocked(chat(provider="gemini")), "provider with no server key is not gated")
atok = login("admin", "New-admin-pass1")[2]["token"]
req("/auth/users", "POST", {"username": "limituser", "password": "Limit-user-pass1", "role": "analyst", "display_name": "L"}, headers={"Authorization": "Bearer " + atok})
utok = login("limituser", "Limit-user-pass1")[2]["token"]
r1, r2, r3 = chat(token=utok), chat(token=utok), chat(token=utok)
ok(not blocked(r1) and not blocked(r2), "signed-in user's first 2 requests pass the guard")
ok(r3[0] == 429 and "2 AI requests per hour" in r3[1], f"third request in the hour is limited ({r3[0]})")
ok(not blocked(chat(token=utok, own_key="sk-ant-own-fake")), "own key is not counted against the limit")
ok(all(not blocked(chat(token=atok)) for _ in range(3)), "admin is not limited")
stop(p)
p, _ = serve(db, **FAKE)
ok(not blocked(chat()), "local server (no TORAL_REQUIRE_SIGNIN): guest uses the server key as before")
stop(p)

# F. TORAL_SERVER_KEYS=off: the server never spends its own provider keys
p, _ = serve(db, TORAL_SERVER_KEYS="off", **FAKE)
cfg = req("/ops/config")[2]
ok(not any(cfg.get("server_keys", {}).values()), "config reports no server keys")
ok(all(v.get("status") == "missing" for v in req("/ops/providers")[2]["providers"].values()), "provider check treats server keys as absent")
r = chat(); ok(r[0] == 400 and "This server does not provide Claude API keys" in r[1], f"report writer without own key refused ({r[0]})")
r = chat(own_key="sk-ant-own-fake"); ok("does not provide" not in r[1], "own key is used")
boundary = "toralb"
body = (f'--{boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n'
        + json.dumps({"messages": [{"role": "user", "content": "What is DS3?"}], "history": "client"}) + f"\r\n--{boundary}--\r\n")
rq = urllib.request.Request("http://127.0.0.1:8011/pipeline/chat?provider=claude", method="POST",
                            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"}, data=body.encode())
try:
    with urllib.request.urlopen(rq, timeout=120) as resp: txt = resp.read().decode()
except urllib.error.HTTPError as e: txt = e.read().decode()
ok("does not provide Claude API keys" in txt, "Assistant without own key explains it needs the user's key")
stop(p)

print("\n".join(R)); print(f"-- {sum(r.startswith('PASS') for r in R)}/{len(R)} passed; temp dir {TMP}")
