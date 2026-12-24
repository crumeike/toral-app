"""
TornadoNet FastAPI Backend
CRADA CN-24-0590 | Johns Hopkins University, University of Alabama, University of South Alabama, Colorado State University, NIST

Loads TornadoNet .pt checkpoints via Ultralytics and exposes:
  POST /predict         — single image inference
  POST /predict/batch   — multiple images
  GET  /health          — connection test + loaded models
  GET  /models          — available model metadata
"""

import io
import base64
import hashlib
import json
import os
from api.providers import frontier as _frontier
from api import guard as _guard
import secrets
import sqlite3
import time
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
import torch

# ── Detect best available compute device ──────────────────────────────────────
# Priority: CUDA (NVIDIA) > MPS (Apple Silicon) > CPU
def _get_apple_chip() -> str:
    """Read actual chip name from macOS sysctl — e.g. 'Apple M1 Max'."""
    try:
        out = subprocess.check_output(
            ["sysctl", "-n", "machdep.cpu.brand_string"], text=True
        ).strip()
        return out if out else "Apple Silicon"
    except Exception:
        return "Apple Silicon"

def _best_device():
    if torch.cuda.is_available():
        name = torch.cuda.get_device_name(0)
        # ROCm (AMD) exposes itself via torch.cuda but HIP version is set
        backend = "ROCm" if getattr(torch.version, "hip", None) else "CUDA"
        return "cuda", f"{name} ({backend} GPU)", name
    mps_ok = getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()
    if mps_ok:
        chip = _get_apple_chip()
        return "mps", f"{chip} (Apple GPU, MPS)", chip
    xpu_ok = getattr(torch, "xpu", None) and torch.xpu.is_available()
    if xpu_ok:
        name = torch.xpu.get_device_name(0) if hasattr(torch.xpu, "get_device_name") else "Intel GPU"
        return "xpu", f"{name} (Intel GPU, XPU)", name
    return "cpu", "CPU (no GPU detected)", None

DEVICE, DEVICE_TYPE, DEVICE_NAME = _best_device()
print(f"[TornadoNet] Compute device: {DEVICE_TYPE}")

import cv2
import numpy as np
from fastapi import FastAPI, File, UploadFile, HTTPException, Query, Form, Body, WebSocket, WebSocketDisconnect, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from ultralytics import YOLO, RTDETR
from PIL import Image

from dotenv import load_dotenv
load_dotenv()

import logging
logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(message)s")

# ── App ────────────────────────────────────────────────────────────────────────

app = FastAPI(
    title="TornadoNet Inference API",
    description="Post-tornado building damage detection using IN-CORE DS0–DS4 classification",
    version="1.0.0",
)

# CORS: which web pages may call this API from a browser.
# By default only pages on this machine (localhost / 127.0.0.1, any port) and the app opened
# straight from disk (file://, which browsers send as Origin "null" or "file://"). The app served by this
# server at /app is same-origin and needs no entry. For a hosted deployment, list the sites that
# serve the frontend in TORAL_CORS_ORIGINS (comma separated); the file origins are then dropped unless listed.
_cors_env = [o.strip().rstrip("/") for o in os.environ.get("TORAL_CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_env or ["null", "file://"],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$",
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Persistence / ops scaffolding ──────────────────────────────────────────────

DATA_DIR = Path(__file__).parent.parent / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
# TORAL_OPS_DB points a deployment (or a test server) at its own database file.
OPS_DB_PATH = Path(os.environ["TORAL_OPS_DB"]) if os.environ.get("TORAL_OPS_DB") else DATA_DIR / "tornadonet_ops.sqlite3"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _db_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(OPS_DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _ops_token_required() -> bool:
    return bool(os.environ.get("APP_ADMIN_TOKEN", "").strip())


def _verify_ops_token(x_app_token: Optional[str]) -> None:
    expected = os.environ.get("APP_ADMIN_TOKEN", "").strip()
    if expected and x_app_token != expected:
        raise HTTPException(status_code=401, detail="Valid X-App-Token required for ops endpoint.")


def _init_ops_db() -> None:
    with _db_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS incidents (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'draft',
                context TEXT NOT NULL DEFAULT 'assess',
                priority TEXT NOT NULL DEFAULT 'normal',
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS session_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id TEXT NOT NULL,
                context TEXT NOT NULL,
                reason TEXT NOT NULL DEFAULT 'manual',
                snapshot_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (incident_id) REFERENCES incidents(id)
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id TEXT,
                event_type TEXT NOT NULL,
                actor TEXT NOT NULL DEFAULT 'system',
                route TEXT,
                detail_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS exports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id TEXT NOT NULL,
                export_type TEXT NOT NULL,
                content_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (incident_id) REFERENCES incidents(id)
            );

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL,
                display_name TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS auth_sessions (
                token TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                role TEXT NOT NULL,
                display_name TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                token_hash TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                used_at TEXT
            );
            """
        )


def _upsert_incident(incident_id: str, title: str, context: str, status: str = "draft",
                     priority: str = "normal", metadata: Optional[dict] = None, viewer: Optional[dict] = None) -> None:
    now = _utc_now()
    v = viewer or {"role": "admin", "username": None, "device": None}
    with _db_conn() as conn:
        existing = conn.execute("SELECT owner, device_id FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        if existing is not None:
            # Reviewers may update others' sessions (review status); everyone else only their own.
            if not (_can_access(v, existing, write=True) or v["role"] == "reviewer"
                    or (existing["owner"] is None and existing["device_id"] is None)):
                raise HTTPException(status_code=403, detail="This session belongs to someone else.")
        conn.execute(
            """
            INSERT INTO incidents (id, title, status, context, priority, metadata_json, created_at, updated_at, owner, device_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title=excluded.title,
                status=excluded.status,
                context=excluded.context,
                priority=excluded.priority,
                metadata_json=excluded.metadata_json,
                updated_at=excluded.updated_at,
                owner=COALESCE(incidents.owner, excluded.owner),
                device_id=COALESCE(incidents.device_id, excluded.device_id)
            """,
            (
                incident_id,
                title,
                status,
                context,
                priority,
                json.dumps(metadata or {}),
                now,
                now,
                v.get("username"),
                v.get("device"),
            ),
        )


_PBKDF2_ITERS = 600_000


def _hash_password(password: str) -> str:
    """Salted PBKDF2-SHA256, stored as pbkdf2_sha256$iterations$salt$hash."""
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), _PBKDF2_ITERS).hex()
    return f"pbkdf2_sha256${_PBKDF2_ITERS}${salt}${digest}"


def _verify_password(password: str, stored: str) -> bool:
    if stored.startswith("pbkdf2_sha256$"):
        try:
            _, iters, salt, digest = stored.split("$")
            calc = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), int(iters)).hex()
        except ValueError:
            return False
        return secrets.compare_digest(calc, digest)
    # Accounts created before salted hashing: plain SHA-256, upgraded at the next sign-in.
    return secrets.compare_digest(hashlib.sha256(password.encode("utf-8")).hexdigest(), stored)


def _password_is_legacy(stored: str) -> bool:
    return not stored.startswith("pbkdf2_sha256$")


def _signin_required() -> bool:
    """Hosted deployments set TORAL_REQUIRE_SIGNIN=1: saved sessions (Cases, chat history) and AI requests
    paid for with this server's provider keys then need an account (see api/guard.py)."""
    return _guard.signin_required()


def _hash_reset_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# Built-in accounts. Their passwords come from .env (TORAL_ADMIN_PASSWORD, TORAL_REVIEWER_PASSWORD,
# TORAL_ANALYST_PASSWORD). A password set in .env is applied when the account is created, and also
# replaces an old well-known default (admin123 and the like) the first time the server starts with it.
# With no password set, a fresh install gets an admin account with a random password, printed once
# to the server log; reviewer and analyst accounts are only created when .env gives them a password.
_SEED_ACCOUNTS = [
    ("admin", "TORAL_ADMIN_PASSWORD", "admin", "Operations Admin", "admin123"),
    ("reviewer", "TORAL_REVIEWER_PASSWORD", "reviewer", "Field Reviewer", "review123"),
    ("analyst", "TORAL_ANALYST_PASSWORD", "analyst", "Damage Analyst", "analyst123"),
]


def _bootstrap_users() -> None:
    log = logging.getLogger("toral.auth")
    with _db_conn() as conn:
        rows = {r["username"]: r["password_hash"] for r in conn.execute("SELECT username, password_hash FROM users").fetchall()}
        for username, env_var, role, display_name, old_default in _SEED_ACCOUNTS:
            env_pw = os.environ.get(env_var, "").strip()
            if env_pw and len(env_pw) < 8:
                log.warning("%s is shorter than 8 characters; ignoring it.", env_var)
                env_pw = ""
            if username not in rows:
                password = env_pw
                if not password and username == "admin" and not rows:
                    password = secrets.token_urlsafe(12)
                    log.warning("First run: created account 'admin' with password %s  "
                                "(set TORAL_ADMIN_PASSWORD in .env to choose your own).", password)
                if password:
                    conn.execute(
                        "INSERT INTO users (username, password_hash, role, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
                        (username, _hash_password(password), role, display_name, _utc_now()),
                    )
                continue
            if _verify_password(old_default, rows[username]):
                if env_pw:
                    conn.execute("UPDATE users SET password_hash = ? WHERE username = ?", (_hash_password(env_pw), username))
                    conn.execute("DELETE FROM auth_sessions WHERE username = ?", (username,))
                    log.info("Account '%s': default password replaced with %s.", username, env_var)
                else:
                    log.warning("Account '%s' still uses its default password. Set %s in .env "
                                "or change it in Settings before sharing this server.", username, env_var)


def _session_from_token(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    with _db_conn() as conn:
        row = conn.execute(
            "SELECT token, username, role, display_name, created_at, expires_at FROM auth_sessions WHERE token = ?",
            (token,),
        ).fetchone()
    if not row:
        return None
    if row["expires_at"] <= _utc_now():
        with _db_conn() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token,))
        return None
    return dict(row)


def _get_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    if authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    return None


_guard.session_lookup = lambda authorization: _session_from_token(_get_bearer_token(authorization))


def _require_user(authorization: Optional[str], roles: Optional[set[str]] = None) -> dict:
    session = _session_from_token(_get_bearer_token(authorization))
    if not session:
        raise HTTPException(status_code=401, detail="Sign in required.")
    if roles and session["role"] not in roles:
        raise HTTPException(status_code=403, detail="Your role does not have access to this action.")
    return session


def _migrate_ownership() -> None:
    """Sessions record who made them: the signed-in user (owner) and the browser (device_id)."""
    with _db_conn() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(incidents)").fetchall()}
        if "owner" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN owner TEXT")
        if "device_id" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN device_id TEXT")


def _viewer(authorization: Optional[str], device: Optional[str]) -> dict:
    """Who is asking. A missing or expired token means a guest, identified only by the browser's device id."""
    session = _session_from_token(_get_bearer_token(authorization))
    device = (device or "").strip()[:64] or None
    if session:
        return {"role": session["role"], "username": session["username"], "device": device}
    if _signin_required():
        raise HTTPException(status_code=401, detail="Sign in to see and save sessions on this server.")
    return {"role": "guest", "username": None, "device": device}


# Session visibility by role:
#   admin    - every session
#   reviewer - every session (they review others' work); can delete only their own
#   analyst  - their own sessions, plus unclaimed ones started in this browser before signing in
#   guest    - unclaimed sessions started in this browser
# Sessions saved before ownership existed (no owner, no device) are visible to admins and reviewers only.
def _visible_where(v: dict, alias: str = "") -> tuple:
    a = f"{alias}." if alias else ""
    if v["role"] in ("admin", "reviewer"):
        return "1=1", []
    if v["role"] == "analyst":
        return f"({a}owner = ? OR ({a}owner IS NULL AND {a}device_id = ?))", [v["username"], v["device"] or "-"]
    if v["device"]:
        return f"({a}owner IS NULL AND {a}device_id = ?)", [v["device"]]
    return "0=1", []


def _can_access(v: dict, row, write: bool = False) -> bool:
    owner, device = row["owner"], row["device_id"]
    if v["role"] == "admin":
        return True
    if v["role"] == "reviewer" and not write:
        return True
    if v["username"] and owner == v["username"]:
        return True
    return owner is None and device is not None and device == v["device"]


def _check_access(incident_id: str, v: dict, write: bool = False):
    with _db_conn() as conn:
        row = conn.execute("SELECT id, owner, device_id FROM incidents WHERE id = ?", (incident_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found.")
    if not _can_access(v, row, write):
        raise HTTPException(status_code=403, detail="This session belongs to someone else.")
    return row


def _normalize_role(role: str) -> str:
    clean = (role or "").strip().lower()
    if clean not in {"admin", "reviewer", "analyst"}:
        raise HTTPException(status_code=400, detail="Role must be one of: admin, reviewer, analyst.")
    return clean


def _write_audit_log(event_type: str, detail: Optional[dict] = None, *, incident_id: Optional[str] = None,
                     actor: str = "system", route: Optional[str] = None) -> int:
    with _db_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO audit_logs (incident_id, event_type, actor, route, detail_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (incident_id, event_type, actor, route, json.dumps(detail or {}), _utc_now()),
        )
        return int(cur.lastrowid)


_init_ops_db()
_migrate_ownership()
_bootstrap_users()

# ── Ollama model selection ────────────────────────────────────────────────────

def _ollama_model_name(requested: Optional[str] = None, default_env: str = "OLLAMA_VLM_MODEL") -> str:
    """Resolve UI-friendly Ollama model aliases to actual local model tags."""
    fallback = os.environ.get(default_env, os.environ.get("OLLAMA_DEFAULT_MODEL", "qwen3.5:9b"))
    clean = (requested or "").strip()
    if not clean:
        return fallback
    aliases = {
        "llava13b": os.environ.get("OLLAMA_MODEL_LLAVA_13B", "llava:13b"),
        "llava-13b": os.environ.get("OLLAMA_MODEL_LLAVA_13B", "llava:13b"),
        "llava:13b": os.environ.get("OLLAMA_MODEL_LLAVA_13B", "llava:13b"),
        "llama32vision11b": os.environ.get("OLLAMA_MODEL_LLAMA32_VISION_11B", "llama3.2-vision:latest"),
        "llama3.2-vision:11b": os.environ.get("OLLAMA_MODEL_LLAMA32_VISION_11B", "llama3.2-vision:latest"),
        "llama3.2-vision:latest": os.environ.get("OLLAMA_MODEL_LLAMA32_VISION_11B", "llama3.2-vision:latest"),
        "qwen2.5vl:7b": "qwen2.5vl:7b",
        "qwen25vl7b": "qwen2.5vl:7b",
        "qwen2.5-vl:7b": "qwen2.5vl:7b",
        "qwen3.5:9b": "qwen3.5:9b",
        "qwen3.5:27b": "qwen3.5:27b",
        "gemma4:e4b": "gemma4:e4b",
        "gemma4:27b": "gemma4:27b",
        "gemma4:4b": "gemma4:4b",
    }
    key = clean.lower().replace(" ", "").replace("_", "-")
    compact_key = key.replace("-", "")
    return aliases.get(key) or aliases.get(compact_key) or clean

# ── IN-CORE damage state metadata ─────────────────────────────────────────────

DS_LABELS = {
    4: {"id": "DS0", "name": "Undamaged",  "color": "#4a9e6b"},
    0: {"id": "DS1", "name": "Slight",     "color": "#e6b800"},
    1: {"id": "DS2", "name": "Moderate",   "color": "#e8883a"},
    2: {"id": "DS3", "name": "Extensive",  "color": "#d44e2a"},
    3: {"id": "DS4", "name": "Complete",   "color": "#8b1a1a"},
}

# ── Model registry ─────────────────────────────────────────────────────────────

CHECKPOINT_DIR = Path(__file__).parent.parent / "checkpoints"

MODEL_REGISTRY = {
    "rtdetr-ord": {
        "label":       "RT-DETR-L + Ordinal Supervision (psi=0.5, K=1)",
        "short":       "RT-DETR-L + Ordinal",
        "file":        "tornadonet-rtdetr-l-ordinal-psi0.5-k1.pt",
        "hf_repo":     "crumeike/toral-checkpoints",
        "hf_filename": "tornadonet-v1/tornadonet-rtdetr-l-ordinal-psi0.5-k1/best.pt",
        "map50":       44.70,
        "maoe":        0.56,
        "ord_acc":     91.15,
        "fps":         78,
        "params_m":    32.0,
        "loader":      "rtdetr",
    },
    "yolo11x": {
        "label":       "YOLO11x Baseline",
        "short":       "YOLO11x",
        "file":        "tornadonet-yolo11-x-baseline.pt",
        "hf_repo":     "crumeike/toral-checkpoints",
        "hf_filename": "tornadonet-v1/tornadonet-yolo11-x-baseline/best.pt",
        "map50":       46.05,
        "maoe":        0.76,
        "ord_acc":     85.20,
        "fps":         66,
        "params_m":    56.8,
        "loader":      "yolo",
    },
    "toral": {
        "label":       "TORAL: RT-DETR-L + DINOv2 grader",
        "short":       "TORAL",
        "file":        "toral-two-stage",
        "hf_repo":     "crumeike/toral-checkpoints",
        "hf_filename": "toral/graders/toral_argmax_seed0.pt",
        "map50":       41.30,
        "maoe":        0.56,
        "ord_acc":     91.7,
        "fps":         18,
        "params_m":    32.0 + 304.0,
        "loader":      "toral",
    },
    "yolo11n": {
        "label":       "YOLO11n Baseline",
        "short":       "YOLO11n",
        "file":        "tornadonet-yolo11-n-baseline.pt",
        "hf_repo":     "crumeike/toral-checkpoints",
        "hf_filename": "tornadonet-v1/tornadonet-yolo11-n-baseline/best.pt",
        "map50":       41.14,
        "maoe":        0.77,
        "ord_acc":     84.79,
        "fps":         239,
        "params_m":    2.6,
        "loader":      "yolo",
    },
}

# Cache loaded models so we don't reload on every request
_model_cache: dict = {}


def load_model(model_id: str):
    """Load a model by registry ID, caching after first load."""
    if model_id in _model_cache:
        return _model_cache[model_id]

    if model_id not in MODEL_REGISTRY:
        raise HTTPException(status_code=404, detail=f"Model '{model_id}' not in registry.")

    meta = MODEL_REGISTRY[model_id]
    ckpt_path = CHECKPOINT_DIR / meta["file"]

    # Try local checkpoint first, fall back to HuggingFace
    if ckpt_path.exists():
        weights = str(ckpt_path)
    else:
        # Requires huggingface_hub installed and HF_TOKEN set if private
        try:
            from huggingface_hub import hf_hub_download
            weights = hf_hub_download(
                repo_id=meta["hf_repo"],
                filename=meta["hf_filename"],
            )
        except Exception as e:
            raise HTTPException(
                status_code=503,
                detail=(
                    f"Checkpoint not found locally at '{ckpt_path}' "
                    f"and HuggingFace download failed: {e}. "
                    f"Place the .pt file in checkpoints/ or set HF_TOKEN."
                ),
            )

    loader = RTDETR if meta["loader"] == "rtdetr" else YOLO
    print(f"[TornadoNet] Loading '{model_id}' onto {DEVICE_TYPE} …")
    t0 = time.perf_counter()
    model = loader(weights)
    # Warm up on the target device — this also moves internal tensors to DEVICE
    dummy = torch.zeros(1, 3, 320, 320).to(DEVICE)
    try:
        model(dummy, verbose=False, device=DEVICE)
    except Exception:
        pass  # warmup failure is non-fatal; inference will still use DEVICE
    print(f"[TornadoNet] '{model_id}' ready in {time.perf_counter()-t0:.1f}s on {DEVICE_TYPE}")
    _model_cache[model_id] = model
    return model


# ── Helpers ────────────────────────────────────────────────────────────────────

def bytes_to_cv2(data: bytes) -> np.ndarray:
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image.")
    return img


def cv2_to_base64(img: np.ndarray, quality: int = 90) -> str:
    _, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return base64.b64encode(buf.tobytes()).decode("utf-8")


def hex_to_bgr(hex_color: str) -> tuple:
    """Convert '#rrggbb' to OpenCV BGR tuple."""
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return (b, g, r)


def annotate_with_ds_colors(frame_bgr: np.ndarray, result) -> np.ndarray:
    """Draw an Ultralytics result with the same style as TORAL (one look for every model):
    IN-CORE DS colours, size-scaled lines, and a label tag sitting flush on the box."""
    from api.toral_pipeline import annotate
    if result.boxes is None or len(result.boxes) == 0:
        return frame_bgr.copy()
    dets = []
    for box in result.boxes:
        cls_idx = int(box.cls[0])
        ds = DS_LABELS.get(cls_idx, {"id": f"DS{cls_idx}", "name": "Unknown", "color": "#888888"})
        rank = int(ds["id"][2:]) if ds["id"][2:].isdigit() else 0
        dets.append({"bbox_xyxy": [float(v) for v in box.xyxy[0]], "ds_color": ds["color"], "ds_id": ds["id"],
                     "ds_rank": rank, "confidence": float(box.conf[0])})
    return annotate(frame_bgr, dets)


def _toral():
    """TORAL two-stage pipeline (detector + DINOv2 grader), loaded once and cached."""
    from api.toral_pipeline import ToralPipeline
    pipe = ToralPipeline.get(DEVICE)
    _model_cache.setdefault("toral", pipe)
    return pipe


def _run_toral(img_bgr: np.ndarray, conf_threshold: float = 0.25):
    from api.toral_pipeline import annotate as toral_annotate
    t0 = time.perf_counter()
    detections, timing = _toral().predict(img_bgr, conf_threshold=conf_threshold)
    dist = {f"DS{i}": 0 for i in range(5)}
    for d in detections:
        dist[d["ds_id"]] += 1
    return {
        "detections":          detections,
        "detection_count":     len(detections),
        "damage_distribution": dist,
        "annotated_image_b64": cv2_to_base64(toral_annotate(img_bgr, detections)),
        "original_image_b64":  cv2_to_base64(img_bgr),
        "inference_ms":        round((time.perf_counter() - t0) * 1000, 1),
        "timing":              timing,
        "model_id":            "toral",
        "model_label":         MODEL_REGISTRY["toral"]["label"],
    }


def run_inference(model_id: str, img_bgr: np.ndarray, conf_threshold: float = 0.25):
    """Run inference and return structured detection results + annotated image."""
    if model_id == "toral":
        return _run_toral(img_bgr, conf_threshold)
    model = load_model(model_id)
    t0 = time.perf_counter()
    results = model(img_bgr, conf=conf_threshold, iou=0.5, agnostic_nms=True, verbose=False, device=DEVICE)
    inference_ms = round((time.perf_counter() - t0) * 1000, 1)

    detections = []
    for r in results:
        boxes = r.boxes
        if boxes is None:
            continue
        for box in boxes:
            cls_idx = int(box.cls[0])
            conf    = float(box.conf[0])
            x1, y1, x2, y2 = [round(float(v), 1) for v in box.xyxy[0]]
            ds = DS_LABELS.get(cls_idx, {"id": f"DS{cls_idx}", "name": "Unknown", "color": "#888888"})
            detections.append({
                "class_idx":   cls_idx,
                "ds_id":       ds["id"],
                "ds_name":     ds["name"],
                "ds_color":    ds["color"],
                "confidence":  round(conf, 4),
                "bbox_xyxy":   [x1, y1, x2, y2],
                "bbox_xywh":   [x1, y1, round(x2 - x1, 1), round(y2 - y1, 1)],
            })

    # Sort by severity descending, then confidence descending
    detections.sort(key=lambda d: (-d["class_idx"], -d["confidence"]))

    # Annotated image — drawn with IN-CORE DS colors
    annotated = annotate_with_ds_colors(img_bgr, results[0])
    annotated_b64 = cv2_to_base64(annotated)
    original_b64 = cv2_to_base64(img_bgr)  # unannotated, for VLM

    # Damage distribution summary
    dist = {f"DS{i}": 0 for i in range(5)}
    for d in detections:
        dist[d["ds_id"]] += 1

    return {
        "detections":          detections,
        "detection_count":     len(detections),
        "damage_distribution": dist,
        "annotated_image_b64": annotated_b64,
        "original_image_b64":  original_b64,
        "inference_ms":        inference_ms,
        "model_id":            model_id,
        "model_label":         MODEL_REGISTRY[model_id]["label"],
    }


# ── Pydantic models ────────────────────────────────────────────────────────────

class HealthResponse(BaseModel):
    status: str
    loaded_models: list[str]
    available_models: list[str]
    version: str
    device: str         # short key: "mps" | "cuda" | "cpu"
    device_type: str    # human label: "Apple M1 Max (Apple GPU, MPS)"
    device_name: str | None


class IncidentPayload(BaseModel):
    id: str
    title: str
    context: str = "assess"
    status: str = "draft"
    priority: str = "normal"
    metadata: dict = {}


class SessionSnapshotPayload(BaseModel):
    incident: IncidentPayload
    context: str = "assess"
    reason: str = "manual"
    snapshot: dict


class AuditEventPayload(BaseModel):
    incident_id: Optional[str] = None
    event_type: str
    actor: str = "frontend"
    route: Optional[str] = None
    detail: dict = {}


class LoginPayload(BaseModel):
    username: str
    password: str


class ForgotPasswordPayload(BaseModel):
    username: str
    recovery_code: str


class ResetPasswordPayload(BaseModel):
    token: str
    password: str


class UserCreatePayload(BaseModel):
    username: str
    password: str
    role: str
    display_name: str


class UserUpdatePayload(BaseModel):
    role: Optional[str] = None
    display_name: Optional[str] = None
    password: Optional[str] = None


# ── Routes ─────────────────────────────────────────────────────────────────────

@app.get("/health", response_model=HealthResponse, tags=["System"])
async def health():
    """Connection test. Returns loaded model cache and available model IDs."""
    return {
        "status":           "ok",
        "loaded_models":    list(_model_cache.keys()),
        "available_models": list(MODEL_REGISTRY.keys()),
        "version":          "1.0.0",
        "device":           DEVICE,
        "device_type":      DEVICE_TYPE,
        "device_name":      DEVICE_NAME,
    }


@app.get("/models", tags=["System"])
async def list_models():
    """Return metadata for all available TornadoNet models."""
    return {
        mid: {k: v for k, v in meta.items() if k not in ("loader", "hf_filename")}
        for mid, meta in MODEL_REGISTRY.items()
    }


@app.post("/auth/login", tags=["Auth"])
async def auth_login(payload: LoginPayload):
    with _db_conn() as conn:
        row = conn.execute(
            "SELECT username, password_hash, role, display_name FROM users WHERE username = ?",
            (payload.username.strip().lower(),),
        ).fetchone()
    if not row or not _verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid username or password.")
    if _password_is_legacy(row["password_hash"]):
        with _db_conn() as conn:
            conn.execute("UPDATE users SET password_hash = ? WHERE username = ?",
                         (_hash_password(payload.password), row["username"]))
    token = secrets.token_urlsafe(32)
    created_at = _utc_now()
    expires_at_iso = datetime.fromtimestamp(datetime.now(timezone.utc).timestamp() + 12 * 60 * 60, tz=timezone.utc).isoformat()
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO auth_sessions (token, username, role, display_name, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (token, row["username"], row["role"], row["display_name"], created_at, expires_at_iso),
        )
    _write_audit_log("auth_login", {"username": row["username"], "role": row["role"]}, actor=row["username"], route="/auth/login")
    return {
        "token": token,
        "user": {
            "username": row["username"],
            "role": row["role"],
            "display_name": row["display_name"],
        },
        "expires_at": expires_at_iso,
    }


@app.post("/auth/forgot-password", tags=["Auth"])
async def auth_forgot_password(payload: ForgotPasswordPayload):
    reset_code = os.environ.get("APP_PASSWORD_RESET_CODE", "").strip()
    if not reset_code:
        raise HTTPException(status_code=503, detail="Password reset is not configured on this server.")
    if not secrets.compare_digest(payload.recovery_code.strip(), reset_code):
        raise HTTPException(status_code=403, detail="Invalid recovery code.")

    username = payload.username.strip().lower()
    with _db_conn() as conn:
        row = conn.execute(
            "SELECT username FROM users WHERE username = ?",
            (username,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"User '{username}' not found.")

    token = secrets.token_urlsafe(32)
    created_at = _utc_now()
    expires_at = datetime.fromtimestamp(
        datetime.now(timezone.utc).timestamp() + 15 * 60,
        tz=timezone.utc,
    ).isoformat()
    with _db_conn() as conn:
        conn.execute("DELETE FROM password_reset_tokens WHERE username = ? OR expires_at < ?", (username, created_at))
        conn.execute(
            """
            INSERT INTO password_reset_tokens (token_hash, username, created_at, expires_at, used_at)
            VALUES (?, ?, ?, ?, NULL)
            """,
            (_hash_reset_token(token), username, created_at, expires_at),
        )
    _write_audit_log("password_reset_requested", {"username": username}, actor=username, route="/auth/forgot-password")
    return {"ok": True, "reset_token": token, "expires_at": expires_at}


@app.post("/auth/reset-password", tags=["Auth"])
async def auth_reset_password(payload: ResetPasswordPayload):
    token = payload.token.strip()
    if not token:
        raise HTTPException(status_code=400, detail="Reset token is required.")
    if not payload.password or len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")

    now = _utc_now()
    token_hash = _hash_reset_token(token)
    with _db_conn() as conn:
        row = conn.execute(
            "SELECT token_hash, username, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?",
            (token_hash,),
        ).fetchone()
        if not row or row["used_at"] or row["expires_at"] < now:
            raise HTTPException(status_code=400, detail="Reset link is invalid or expired.")
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE username = ?",
            (_hash_password(payload.password), row["username"]),
        )
        conn.execute("DELETE FROM auth_sessions WHERE username = ?", (row["username"],))
        conn.execute("UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?", (now, token_hash))
    _write_audit_log("password_reset_completed", {"username": row["username"]}, actor=row["username"], route="/auth/reset-password")
    return {"ok": True}


@app.get("/auth/me", tags=["Auth"])
async def auth_me(authorization: Optional[str] = Header(default=None, alias="Authorization")):
    session = _require_user(authorization)
    return {
        "user": {
            "username": session["username"],
            "role": session["role"],
            "display_name": session["display_name"],
        },
        "expires_at": session["expires_at"],
    }


@app.post("/auth/logout", tags=["Auth"])
async def auth_logout(authorization: Optional[str] = Header(default=None, alias="Authorization")):
    token = _get_bearer_token(authorization)
    session = _session_from_token(token)
    if token:
        with _db_conn() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token,))
    if session:
        _write_audit_log("auth_logout", {"username": session["username"]}, actor=session["username"], route="/auth/logout")
    return {"ok": True}


@app.get("/auth/users", tags=["Auth"])
async def auth_users(authorization: Optional[str] = Header(default=None, alias="Authorization")):
    _require_user(authorization, roles={"admin"})
    with _db_conn() as conn:
        rows = conn.execute("SELECT username, role, display_name, created_at FROM users ORDER BY role, username").fetchall()
    return {"items": [dict(row) for row in rows]}


@app.post("/auth/users", tags=["Auth"])
async def auth_create_user(payload: UserCreatePayload, authorization: Optional[str] = Header(default=None, alias="Authorization")):
    admin = _require_user(authorization, roles={"admin"})
    username = payload.username.strip().lower()
    if not username or len(username) < 3:
        raise HTTPException(status_code=400, detail="Username must be at least 3 characters.")
    if not payload.password or len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    role = _normalize_role(payload.role)
    display_name = payload.display_name.strip() or username.title()
    try:
        with _db_conn() as conn:
            conn.execute(
                "INSERT INTO users (username, password_hash, role, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
                (username, _hash_password(payload.password), role, display_name, _utc_now()),
            )
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"User '{username}' already exists.")
    _write_audit_log("user_created", {"username": username, "role": role}, actor=admin["username"], route="/auth/users")
    return {"ok": True, "username": username}


@app.patch("/auth/users/{username}", tags=["Auth"])
async def auth_update_user(username: str, payload: UserUpdatePayload, authorization: Optional[str] = Header(default=None, alias="Authorization")):
    admin = _require_user(authorization, roles={"admin"})
    username = username.strip().lower()
    updates = []
    params: list[str] = []
    if payload.role is not None:
        updates.append("role = ?")
        params.append(_normalize_role(payload.role))
    if payload.display_name is not None:
        updates.append("display_name = ?")
        params.append(payload.display_name.strip() or username.title())
    if payload.password is not None:
        if len(payload.password) < 8:
            raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
        updates.append("password_hash = ?")
        params.append(_hash_password(payload.password))
    if not updates:
        raise HTTPException(status_code=400, detail="No user updates were provided.")
    params.append(username)
    with _db_conn() as conn:
        cur = conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE username = ?", params)
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail=f"User '{username}' not found.")
    _write_audit_log("user_updated", {"username": username, "fields": [u.split('=')[0].strip() for u in updates]}, actor=admin["username"], route="/auth/users/{username}")
    return {"ok": True, "username": username}


@app.delete("/auth/users/{username}", tags=["Auth"])
async def auth_delete_user(username: str, authorization: Optional[str] = Header(default=None, alias="Authorization")):
    admin = _require_user(authorization, roles={"admin"})
    username = username.strip().lower()
    if username == admin["username"]:
        raise HTTPException(status_code=400, detail="Admins cannot delete their own account.")
    with _db_conn() as conn:
        conn.execute("DELETE FROM auth_sessions WHERE username = ?", (username,))
        cur = conn.execute("DELETE FROM users WHERE username = ?", (username,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail=f"User '{username}' not found.")
    _write_audit_log("user_deleted", {"username": username}, actor=admin["username"], route="/auth/users/{username}")
    return {"ok": True, "username": username}


@app.get("/ops/config", tags=["Ops"])
async def ops_config():
    """Expose non-secret ops configuration so the frontend can adapt safely."""
    return {
        "persistence_enabled": True,
        "auth_required": _ops_token_required(),
        "signin_required": _signin_required(),
        "storage": "sqlite",
        "version": app.version,
        # Which hosted providers have a server-side key in .env (booleans only, never the key).
        "server_keys": {p: bool(_guard.server_key(v)) for p, v in
                        {"claude": "ANTHROPIC_API_KEY", "gpt4o": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY", "grok": "XAI_API_KEY"}.items()},
    }


@app.get("/ops/providers", tags=["Ops"])
async def ops_providers():
    """Check each hosted provider's server-side key against that provider's model-list endpoint.
    Sends no prompts or user data; returns status only (never the key)."""
    import httpx
    checks = {
        "claude": ("ANTHROPIC_API_KEY", "https://api.anthropic.com/v1/models", lambda k: {"x-api-key": k, "anthropic-version": "2023-06-01"}, None),
        "gpt4o": ("OPENAI_API_KEY", "https://api.openai.com/v1/models", lambda k: {"Authorization": f"Bearer {k}"}, None),
        "gemini": ("GEMINI_API_KEY", "https://generativelanguage.googleapis.com/v1beta/models", lambda k: {"x-goog-api-key": k}, None),
        "grok": ("XAI_API_KEY", "https://api.x.ai/v1/models", lambda k: {"Authorization": f"Bearer {k}"}, None),
    }
    out = {}
    async with httpx.AsyncClient(timeout=8.0) as client:
        for name, (env, url, headers, _) in checks.items():
            key = _guard.server_key(env)
            if not key:
                out[name] = {"configured": False, "status": "missing"}
                continue
            try:
                r = await client.get(url, headers=headers(key))
                status = "ok" if r.status_code == 200 else ("rejected" if r.status_code in (400, 401, 403) else "error")
                out[name] = {"configured": True, "status": status, "http": r.status_code}
            except Exception as exc:  # network problems are reported, not raised
                out[name] = {"configured": True, "status": "unreachable", "detail": type(exc).__name__}
    return {"providers": out}


@app.get("/ops/health", tags=["Ops"])
async def ops_health(x_app_token: Optional[str] = Header(default=None, alias="X-App-Token")):
    _verify_ops_token(x_app_token)
    with _db_conn() as conn:
        incident_count = conn.execute("SELECT COUNT(*) FROM incidents").fetchone()[0]
        snapshot_count = conn.execute("SELECT COUNT(*) FROM session_snapshots").fetchone()[0]
        audit_count = conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0]
    return {
        "status": "ok",
        "db_path": str(OPS_DB_PATH),
        "incident_count": incident_count,
        "snapshot_count": snapshot_count,
        "audit_count": audit_count,
        "auth_required": _ops_token_required(),
    }


@app.get("/ops/incidents", tags=["Ops"])
async def list_incidents(limit: int = Query(default=20, ge=1, le=200), x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    where, params = _visible_where(_viewer(authorization, x_device))
    with _db_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT id, title, status, context, priority, metadata_json, created_at, updated_at, owner
            FROM incidents
            WHERE {where}
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (*params, limit),
        ).fetchall()
    return {
        "items": [
            {
                "id": row["id"],
                "title": row["title"],
                "status": row["status"],
                "context": row["context"],
                "priority": row["priority"],
                "metadata": json.loads(row["metadata_json"] or "{}"),
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "owner": row["owner"],
            }
            for row in rows
        ]
    }


@app.get("/ops/ollama/thinking", tags=["Ops"])
async def ollama_thinking(model: str = Query(...)):
    """Whether a local model can show its reasoning (Ollama lists a thinking capability)."""
    from api.providers.llm_factory import ollama_supports_thinking
    return {"model": model, "thinking": ollama_supports_thinking(model)}


@app.get("/ops/models", tags=["Ops"])
async def provider_models(provider: str = Query(...), x_provider_key: Optional[str] = Header(default=None, alias="X-Provider-Key")):
    """Chat models this key can use for OpenAI, Gemini or xAI, and the one the app would pick by default.
    The key comes from the request header or the server's .env; it is never returned or logged."""
    p = {"openai": "gpt4o", "gpt": "gpt4o", "xai": "grok"}.get(provider.strip().lower(), provider.strip().lower())
    if not _frontier.is_frontier(p):
        raise HTTPException(status_code=400, detail="provider must be gpt4o, gemini or grok")
    ids = await _frontier.list_models(p, x_provider_key or "")
    return {"provider": p, "default": await _frontier.resolve_model(p, x_provider_key or ""), "models": ids}


@app.get("/geo/reverse", tags=["Ops"])
async def geo_reverse(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180)):
    """Place name for a survey's GPS centre (report Event suggestion). Asked for explicitly by the user;
    sends only the coordinates to OpenStreetMap Nominatim, identified as TORAL."""
    import httpx
    try:
        async with httpx.AsyncClient(timeout=8, headers={"User-Agent": "TORAL damage assessment (open-source research tool)"}) as client:
            r = await client.get("https://nominatim.openstreetmap.org/reverse",
                                 params={"format": "jsonv2", "lat": f"{lat:.5f}", "lon": f"{lon:.5f}", "zoom": 10, "addressdetails": 1})
            r.raise_for_status()
            a = r.json().get("address", {})
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Place lookup failed: {type(exc).__name__}")
    town = a.get("city") or a.get("town") or a.get("village") or a.get("hamlet") or a.get("county") or ""
    return {"place": ", ".join(x for x in (town, a.get("state")) if x), "town": town, "state": a.get("state", ""),
            "county": a.get("county", ""), "country": a.get("country", "")}


@app.get("/ops/chats", tags=["Ops"])
async def list_chats(limit: int = Query(default=60, ge=1, le=200), x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    """Chat history for the Assistant: one entry per saved conversation (session x context x model),
    read from each session's latest snapshot. Returns previews only, not full threads."""
    where, params = _visible_where(_viewer(authorization, x_device), "i")
    with _db_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT i.id, i.title, i.updated_at, s.snapshot_json
            FROM incidents i
            JOIN session_snapshots s ON s.id = (SELECT MAX(id) FROM session_snapshots WHERE incident_id = i.id)
            WHERE {where}
            ORDER BY i.updated_at DESC
            LIMIT ?
            """,
            (*params, limit),
        ).fetchall()

    def text(m):
        return " ".join(str(m.get("display") or m.get("content") or "").split())

    items = []
    for row in rows:
        try:
            snap = json.loads(row["snapshot_json"] or "{}")
        except Exception:
            continue
        for ctx in ("assess", "survey"):
            threads = (snap.get(ctx) or {}).get("chatThreads") or {}
            if not isinstance(threads, dict):
                continue
            for key, msgs in threads.items():
                msgs = [m for m in (msgs or []) if isinstance(m, dict) and text(m)]
                if not msgs:
                    continue
                first_user = next((text(m) for m in msgs if m.get("role") == "user"), text(msgs[0]))
                items.append({
                    "incident_id": row["id"],
                    "session_title": row["title"],
                    "context": ctx,
                    "thread": key,
                    "title": first_user[:90],
                    "preview": text(msgs[-1])[:140],
                    "messages": len(msgs),
                    "updated_at": row["updated_at"],
                })
    return {"items": items}


@app.get("/ops/incidents/{incident_id}", tags=["Ops"])
async def get_incident_detail(incident_id: str, x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    _check_access(incident_id, _viewer(authorization, x_device))
    with _db_conn() as conn:
        incident = conn.execute(
            "SELECT id, title, status, context, priority, metadata_json, created_at, updated_at FROM incidents WHERE id = ?",
            (incident_id,),
        ).fetchone()
        if not incident:
            raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found.")
        snapshots = conn.execute(
            "SELECT id, context, reason, snapshot_json, created_at FROM session_snapshots WHERE incident_id = ? ORDER BY id DESC LIMIT 12",
            (incident_id,),
        ).fetchall()
        audits = conn.execute(
            "SELECT id, event_type, actor, route, detail_json, created_at FROM audit_logs WHERE incident_id = ? ORDER BY id DESC LIMIT 50",
            (incident_id,),
        ).fetchall()
    return {
        "incident": {
            "id": incident["id"],
            "title": incident["title"],
            "status": incident["status"],
            "context": incident["context"],
            "priority": incident["priority"],
            "metadata": json.loads(incident["metadata_json"] or "{}"),
            "created_at": incident["created_at"],
            "updated_at": incident["updated_at"],
        },
        "snapshots": [
            {
                "id": row["id"],
                "context": row["context"],
                "reason": row["reason"],
                "snapshot": json.loads(row["snapshot_json"] or "{}"),
                "created_at": row["created_at"],
            }
            for row in snapshots
        ],
        "audit_logs": [
            {
                "id": row["id"],
                "event_type": row["event_type"],
                "actor": row["actor"],
                "route": row["route"],
                "detail": json.loads(row["detail_json"] or "{}"),
                "created_at": row["created_at"],
            }
            for row in audits
        ],
    }


@app.post("/ops/incidents", tags=["Ops"])
async def upsert_incident(payload: IncidentPayload, x_app_token: Optional[str] = Header(default=None, alias="X-App-Token"),
                          x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    _verify_ops_token(x_app_token)
    _upsert_incident(
        payload.id,
        payload.title,
        payload.context,
        status=payload.status,
        priority=payload.priority,
        metadata=payload.metadata,
        viewer=_viewer(authorization, x_device),
    )
    audit_id = _write_audit_log(
        "incident_upserted",
        {"title": payload.title, "status": payload.status, "context": payload.context},
        incident_id=payload.id,
        actor="ops",
        route="/ops/incidents",
    )
    return {"ok": True, "incident_id": payload.id, "audit_id": audit_id}


@app.post("/ops/sessions", tags=["Ops"])
async def save_session_snapshot(payload: SessionSnapshotPayload, x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    incident = payload.incident
    _upsert_incident(
        incident.id,
        incident.title,
        payload.context or incident.context,
        status=incident.status,
        priority=incident.priority,
        metadata=incident.metadata,
        viewer=_viewer(authorization, x_device),
    )
    created_at = _utc_now()
    with _db_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO session_snapshots (incident_id, context, reason, snapshot_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                incident.id,
                payload.context,
                payload.reason,
                json.dumps(payload.snapshot),
                created_at,
            ),
        )
        snapshot_id = int(cur.lastrowid)
    audit_id = _write_audit_log(
        "session_saved",
        {"snapshot_id": snapshot_id, "reason": payload.reason, "context": payload.context},
        incident_id=incident.id,
        actor="frontend",
        route="/ops/sessions",
    )
    return {"ok": True, "snapshot_id": snapshot_id, "audit_id": audit_id, "saved_at": created_at}


@app.get("/ops/sessions/latest", tags=["Ops"])
async def latest_session_snapshot(incident_id: str = Query(...), x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    _check_access(incident_id, _viewer(authorization, x_device))
    with _db_conn() as conn:
        row = conn.execute(
            """
            SELECT s.id, s.incident_id, s.context, s.reason, s.snapshot_json, s.created_at,
                   i.title, i.status, i.priority, i.metadata_json
            FROM session_snapshots s
            JOIN incidents i ON i.id = s.incident_id
            WHERE s.incident_id = ?
            ORDER BY s.id DESC
            LIMIT 1
            """,
            (incident_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"No saved session found for incident '{incident_id}'.")
    return {
        "snapshot_id": row["id"],
        "incident": {
            "id": row["incident_id"],
            "title": row["title"],
            "status": row["status"],
            "priority": row["priority"],
            "metadata": json.loads(row["metadata_json"] or "{}"),
        },
        "context": row["context"],
        "reason": row["reason"],
        "snapshot": json.loads(row["snapshot_json"] or "{}"),
        "saved_at": row["created_at"],
    }


@app.post("/ops/audit", tags=["Ops"])
async def create_audit_event(payload: AuditEventPayload):
    audit_id = _write_audit_log(
        payload.event_type,
        payload.detail,
        incident_id=payload.incident_id,
        actor=payload.actor,
        route=payload.route,
    )
    return {"ok": True, "audit_id": audit_id}


@app.get("/ops/export/{incident_id}", tags=["Ops"])
async def export_incident_package(incident_id: str, x_device: Optional[str] = Header(default=None, alias="X-Toral-Device"), authorization: Optional[str] = Header(default=None, alias="Authorization")):
    _check_access(incident_id, _viewer(authorization, x_device))
    with _db_conn() as conn:
        incident = conn.execute(
            "SELECT id, title, status, context, priority, metadata_json, created_at, updated_at FROM incidents WHERE id = ?",
            (incident_id,),
        ).fetchone()
        if not incident:
            raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found.")
        snapshots = conn.execute(
            "SELECT id, context, reason, snapshot_json, created_at FROM session_snapshots WHERE incident_id = ? ORDER BY id DESC",
            (incident_id,),
        ).fetchall()
        audits = conn.execute(
            "SELECT id, event_type, actor, route, detail_json, created_at FROM audit_logs WHERE incident_id = ? ORDER BY id DESC LIMIT 200",
            (incident_id,),
        ).fetchall()

    package = {
        "incident": {
            "id": incident["id"],
            "title": incident["title"],
            "status": incident["status"],
            "context": incident["context"],
            "priority": incident["priority"],
            "metadata": json.loads(incident["metadata_json"] or "{}"),
            "created_at": incident["created_at"],
            "updated_at": incident["updated_at"],
        },
        "latest_snapshot": json.loads(snapshots[0]["snapshot_json"] or "{}") if snapshots else {},
        "snapshots": [
            {
                "id": row["id"],
                "context": row["context"],
                "reason": row["reason"],
                "snapshot": json.loads(row["snapshot_json"] or "{}"),
                "created_at": row["created_at"],
            }
            for row in snapshots
        ],
        "audit_logs": [
            {
                "id": row["id"],
                "event_type": row["event_type"],
                "actor": row["actor"],
                "route": row["route"],
                "detail": json.loads(row["detail_json"] or "{}"),
                "created_at": row["created_at"],
            }
            for row in audits
        ],
    }

    with _db_conn() as conn:
        conn.execute(
            "INSERT INTO exports (incident_id, export_type, content_json, created_at) VALUES (?, ?, ?, ?)",
            (incident_id, "incident_package", json.dumps(package), _utc_now()),
        )

    return JSONResponse(content=package)


@app.delete("/ops/incidents/{incident_id}", tags=["Ops"])
async def delete_incident(incident_id: str, authorization: Optional[str] = Header(default=None, alias="Authorization"),
                          x_device: Optional[str] = Header(default=None, alias="X-Toral-Device")):
    v = _viewer(authorization, x_device)
    _check_access(incident_id, v, write=True)
    user = {"username": v["username"] or f"guest:{(v['device'] or '')[:8]}"}
    with _db_conn() as conn:
        conn.execute("DELETE FROM session_snapshots WHERE incident_id = ?", (incident_id,))
        conn.execute("DELETE FROM audit_logs WHERE incident_id = ?", (incident_id,))
        conn.execute("DELETE FROM incidents WHERE id = ?", (incident_id,))
    _write_audit_log("incident_deleted", {"incident_id": incident_id}, actor=user["username"], route="/ops/incidents/{incident_id}")
    return JSONResponse(content={"deleted": incident_id})


@app.post("/predict", tags=["Inference"])
async def predict(
    file: UploadFile = File(..., description="Street-view image (JPG, PNG)"),
    model_id: str = Query(default="rtdetr-ord", description="Model ID from /models"),
    conf: float  = Query(default=0.25, ge=0.01, le=0.99, description="Confidence threshold"),
):
    """
    Run TornadoNet inference on a single image.

    Returns:
    - `detections`: list of buildings with DS class, confidence, and bounding box
    - `annotated_image_b64`: JPEG annotated image as base64 string
    - `damage_distribution`: count per DS level
    - `inference_ms`: model forward pass time
    """
    if not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="File must be an image (JPG or PNG).")

    raw = await file.read()
    img_bgr = bytes_to_cv2(raw)
    result = run_inference(model_id, img_bgr, conf_threshold=conf)
    return JSONResponse(content=result)


@app.post("/predict/batch", tags=["Inference"])
async def predict_batch(
    files: list[UploadFile] = File(..., description="Multiple street-view images"),
    model_id: str = Query(default="rtdetr-ord"),
    conf: float  = Query(default=0.25, ge=0.01, le=0.99),
):
    """
    Run TornadoNet inference on multiple images.

    Returns a list of per-image results in the same format as /predict,
    plus an aggregate damage distribution across all images.
    """
    if len(files) > 50:
        raise HTTPException(status_code=400, detail="Maximum 50 images per batch request.")

    results = []
    aggregate_dist = {f"DS{i}": 0 for i in range(5)}

    for f in files:
        if not f.content_type.startswith("image/"):
            continue
        raw = await f.read()
        img_bgr = bytes_to_cv2(raw)
        r = run_inference(model_id, img_bgr, conf_threshold=conf)
        r["filename"] = f.filename
        results.append(r)
        for ds_key, count in r["damage_distribution"].items():
            aggregate_dist[ds_key] += count

    total_buildings = sum(aggregate_dist.values())
    return JSONResponse(content={
        "image_count":       len(results),
        "total_buildings":   total_buildings,
        "aggregate_distribution": aggregate_dist,
        "results":           results,
        "model_id":          model_id,
        "model_label":       MODEL_REGISTRY[model_id]["label"],
    })


@app.post("/predict/video-frame", tags=["Inference"])
async def predict_video_frame(
    file: UploadFile = File(..., description="Video file (MP4, AVI, MOV)"),
    timestamp_sec: float = Query(default=0.0, ge=0.0, description="Timestamp in seconds to extract"),
    model_id: str = Query(default="rtdetr-ord"),
    conf: float  = Query(default=0.25, ge=0.01, le=0.99),
):
    """
    Extract a frame from a video at `timestamp_sec` and run inference.

    The frontend sends the selected frame timestamp from the frame strip.
    Returns the same structure as /predict plus the raw extracted frame as base64.
    """
    raw = await file.read()

    # Write to a temp file — OpenCV needs a file path for video
    import tempfile, os
    suffix = Path(file.filename).suffix or ".mp4"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(raw)
        tmp_path = tmp.name

    try:
        cap = cv2.VideoCapture(tmp_path)
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        frame_idx = int(timestamp_sec * fps)
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
        ret, frame = cap.read()
        cap.release()
    finally:
        os.unlink(tmp_path)

    if not ret or frame is None:
        raise HTTPException(status_code=400, detail=f"Could not extract frame at {timestamp_sec}s.")

    result = run_inference(model_id, frame, conf_threshold=conf)
    result["extracted_frame_b64"] = cv2_to_base64(frame)
    result["timestamp_sec"]       = timestamp_sec
    return JSONResponse(content=result)

@app.post("/predict/video-stream", tags=["Inference"])
async def predict_video_stream(
    file: UploadFile = File(..., description="Video file (MP4, AVI, MOV)"),
    model_id: str = Query(default="rtdetr-ord"),
    conf: float = Query(default=0.25, ge=0.01, le=0.99),
    iou: float = Query(default=0.50, ge=0.01, le=0.99),
    agnostic_nms: bool = Query(default=True),
):
    """
    Stream TornadoNet inference over an entire video using YOLO stream=True.

    Returns Server-Sent Events (SSE): one JSON event per frame containing:
    - frame_idx, detections, detection_count, damage_distribution, annotated_image_b64
    Final event: {"done": true, "total_frames": N, "total_buildings": N}
    """
    from fastapi.responses import StreamingResponse
    import tempfile, os, json

    suffix = Path(file.filename or "video.mp4").suffix or ".mp4"

    # Stream upload directly to disk in 4MB chunks — never loads entire file into RAM
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    tmp_path = tmp.name
    try:
        while True:
            chunk = await file.read(4 * 1024 * 1024)  # 4 MB
            if not chunk:
                break
            tmp.write(chunk)
    finally:
        tmp.close()

    async def generate():
        try:

            def _frames():
                """(original frame, detections, annotated frame) for each video frame."""
                if model_id == "toral":
                    from api.toral_pipeline import annotate as toral_annotate
                    pipe = _toral()
                    cap_ = cv2.VideoCapture(tmp_path)
                    try:
                        while True:
                            ok, fr = cap_.read()
                            if not ok:
                                break
                            dets, _ = pipe.predict(fr, conf_threshold=conf)
                            yield fr, [{"ds_id": d["ds_id"], "ds_color": d["ds_color"], "confidence": d["confidence"],
                                        "bbox_xyxy": d["bbox_xyxy"]} for d in dets], toral_annotate(fr, dets)
                    finally:
                        cap_.release()
                    return
                model = load_model(model_id)
                for r in model(tmp_path, stream=True, conf=conf, iou=iou, agnostic_nms=agnostic_nms, verbose=False):
                    dets = []
                    if r.boxes is not None:
                        for box in r.boxes:
                            cls_idx = int(box.cls[0])
                            x1, y1, x2, y2 = [round(float(v), 1) for v in box.xyxy[0]]
                            ds = DS_LABELS.get(cls_idx, {"id": f"DS{cls_idx}", "name": "Unknown", "color": "#888888"})
                            dets.append({"ds_id": ds["id"], "ds_color": ds["color"],
                                         "confidence": round(float(box.conf[0]), 4), "bbox_xyxy": [x1, y1, x2, y2]})
                    yield r.orig_img, dets, annotate_with_ds_colors(r.orig_img, r)

            cap = cv2.VideoCapture(tmp_path)
            fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            cap.release()

            total_frames = 0
            total_buildings = 0
            aggregate_dist = {f"DS{i}": 0 for i in range(5)}

            for frame_idx, (orig_frame, detections, annotated) in enumerate(_frames()):
                original_b64 = cv2_to_base64(orig_frame, quality=85)  # unannotated, for VLM
                annotated_b64 = cv2_to_base64(annotated, quality=85)
                detections.sort(key=lambda d: -d["confidence"])

                dist = {f"DS{i}": 0 for i in range(5)}
                for d in detections:
                    dist[d["ds_id"]] += 1
                for k, v in dist.items():
                    aggregate_dist[k] += v

                total_frames    += 1
                total_buildings += len(detections)

                payload = json.dumps({
                    "frame_idx":           frame_idx,
                    "timestamp_sec":       round(frame_idx / fps, 3),
                    "fps":                 round(fps, 3),
                    "detections":          detections,
                    "detection_count":     len(detections),
                    "damage_distribution": dist,
                    "annotated_image_b64": annotated_b64,
                    "original_image_b64":  original_b64,
                })
                try:
                    yield f"data: {payload}\n\n"
                except (GeneratorExit, Exception):
                    # Client disconnected — stop processing immediately
                    return

            try:
                yield f'data: {json.dumps({"done": True, "total_frames": total_frames, "total_buildings": total_buildings, "aggregate_distribution": aggregate_dist})}\n\n'
            except (GeneratorExit, Exception):
                pass

        except GeneratorExit:
            pass  # Normal client disconnect
        except Exception as e:
            try:
                yield f'data: {json.dumps({"error": str(e)})}\n\n'
            except Exception:
                pass
        finally:
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except Exception:
                    pass

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Access-Control-Allow-Origin": "*",
        },
    )


@app.websocket("/ws/live-survey")
async def live_survey_ws(websocket: WebSocket):
    """
    WebSocket endpoint for real-time live camera survey.

    Client sends JSON:
      {"frame_b64": "<JPEG base64>", "model_id": "rtdetr-ord", "conf": 0.25,
       "lat": 35.1, "lng": -86.9, "timestamp": 1234567890, "seq": 42}

    Server responds with the same structure as /predict, plus echoed lat/lng/timestamp/seq.
    """
    await websocket.accept()
    try:
        while True:
            msg = await websocket.receive_json()
            frame_b64 = msg.get("frame_b64", "")
            model_id   = msg.get("model_id", "rtdetr-ord")
            conf       = float(msg.get("conf", 0.25))

            img_bytes = base64.b64decode(frame_b64)
            img_bgr   = bytes_to_cv2(img_bytes)
            result    = run_inference(model_id, img_bgr, conf_threshold=conf)

            result["lat"]       = msg.get("lat")
            result["lng"]       = msg.get("lng")
            result["timestamp"] = msg.get("timestamp")
            result["seq"]       = msg.get("seq", 0)

            await websocket.send_json(result)

    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_json({"error": str(e)})
        except Exception:
            pass


def _claude_text_only(body: dict) -> dict:
    """Drop thinking blocks so content[0] is the text block the frontend reads.

    Current Claude models think by default and return a `thinking` block before the answer.
    """
    if isinstance(body, dict) and isinstance(body.get("content"), list):
        body = {**body, "content": [b for b in body["content"] if b.get("type") not in ("thinking", "redacted_thinking")]}
    return body


@app.post("/vlm", tags=["AI Analysis"])
async def vlm_assess(
    file: UploadFile = File(...),
    provider: str = Query(default="claude"),
    model: str = Query(default=""),
    api_key: str = Form(default=""),  # ← Form instead of Query
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
):
    import httpx, base64
    provider = (provider or "claude").strip().lower()
    provider = {
        "gpt": "gpt4o",
        "openai": "gpt4o",
        "gpt-4o": "gpt4o",
        "claude-sonnet": "claude",
        "llava": "ollama",
        "llama": "ollama",
    }.get(provider, provider)
    _guard.check_ai_access(provider, api_key, authorization)

    # Read and encode image
    raw = await file.read()
    b64 = base64.standard_b64encode(raw).decode("utf-8")
    ext = file.content_type  # e.g. image/jpeg

    prompt = """You are a structural engineer assessing post-tornado building damage from street-view imagery.
                Identify every visually distinct building you can assess in this image.
                For each building, apply the IN-CORE T1-T5 decision matrix (for wood frame archetypes T1-T5) and assign a damage state.

                Use the following IN-CORE T1-T5 damage state criteria:

                DS1 (Slight):     Roof covering 2-15% damaged AND/OR 1 window/door failure AND/OR no roof sheathing failure AND/OR no roof-to-wall connection failure
                DS2 (Moderate):   Roof covering 15-50% damaged AND/OR 2-3 windows/doors failed AND/OR 1-3 sections of roof sheathing failed AND/OR no roof-to-wall connection failure  
                DS3 (Extensive):  Roof covering >50% damaged AND/OR >3 windows/doors failed AND/OR >3 sheathing sections failed AND less than 35% sheathing area AND/OR no roof-to-wall connection failure
                DS4 (Complete):   Roof covering >50% damaged (typically) AND/OR >3 windows/doors failed (typically) AND/OR >35% of roof sheathing failed AND/OR roof-to-wall connection failure

                Rule: assign the rightmost (highest) DS column reached by ANY single element.
                DS0 (Undamaged): no visible damage to any element.

                For each building provide:
                - building: sequential number
                - location_description: relative position in the scene (e.g. "left foreground", "center background")
                - color: primary exterior color (e.g. "white", "red brick", "beige vinyl siding")
                - stories: number of visible stories (e.g. 1, 2, "1.5")
                - structure_type: brief description (e.g. "residential wood building", "light/heavy industrial building", "Office building", "business and retail building", 
                "community center/church", "hospital", "fire/police station", "mobile home", "brick ranch", "shopping center", "middle/high school (reinforced/Unreinforced masonry)")
                - plan_type: size and shape description (e.g. "small rectangular plan", " medium rectangular plan","large L-shaped plan")
                - roof_type: brief description (e.g. "gable roof", "hip roof", "flat roof", "roof covered with blue/black tarps", "partially collapsed roof")
                - roofCovering: observation and DS assignment
                - windowDoor: observation and DS assignment
                - roofSheathing: observation and DS assignment
                - roofWall: observation and DS assignment
                - overall: final DS0-DS4 using the rightmost column rule
                - confidence_pct: integer 0-100 representing your visual assessment confidence
                - rationale: 1 sentence referencing which element drove the final DS assignment

                Keep all observations and rationales concise, preferably under 12 words each, so the JSON is complete.
                Respond ONLY with a valid JSON array, no markdown:
                [{
                "building": 1,
                "location_description": "left foreground",
                "color": "white vinyl siding",
                "stories": 1,
                "structure_type": "residential wood building",
                "plan_type": "small rectangular plan",
                "roof_type": "gable roof",
                "roofCovering": {"obs": "brief observation", "ds": "DS0-DS4"},
                "windowDoor": {"obs": "brief observation", "ds": "DS0-DS4"},
                "roofSheathing": {"obs": "brief observation", "ds": "DS0-DS4"},
                "roofWall": {"obs": "brief observation", "ds": "DS0-DS4"},
                "overall": "DS0-DS4",
                "confidence_pct": 83,
                "rationale": "1 sentence referencing the rightmost column rule"
                }]"""

    messages = [{
        "role": "user",
        "content": [
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": ext,
                    "data": b64
                }
            },
            {"type": "text", "text": prompt}
        ]
    }]

    if provider == "claude":
        key = api_key or _guard.server_key("ANTHROPIC_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail=_guard.own_key_message("claude"))
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "Content-Type": "application/json",
                    "x-api-key": key,
                    "anthropic-version": "2023-06-01",
                },
                json={"model": "claude-opus-5-5", "max_tokens": 3000, "messages": messages},
                timeout=120.0,
            )
            print(f"Anthropic status: {resp.status_code}")
        return JSONResponse(content=_claude_text_only(resp.json()), status_code=resp.status_code)

    if provider == "ollama":
        ollama_url = os.environ.get("OLLAMA_URL", "http://localhost:11434")
        ollama_model = _ollama_model_name(model, "OLLAMA_VLM_MODEL")
        oa_messages = [{
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": f"data:{ext};base64,{b64}"}},
                {"type": "text", "text": prompt},
            ]
        }]
        # large VLMs (qwen3.5:9b) are slow on Apple Silicon
        text = await _ollama_chat(ollama_model, oa_messages, max_tokens=4096, timeout=360.0) or "No response."
        return JSONResponse(content={"content": [{"text": text}]})

    if _frontier.is_frontier(provider):
        text, used = await _frontier.chat(provider, [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": f"data:{ext};base64,{b64}"}},
            {"type": "text", "text": prompt}]}], key=api_key, model=model, max_tokens=4096, timeout=180.0)
        return JSONResponse(content={"content": [{"text": text or "No response."}], "model": used})

    raise HTTPException(status_code=400, detail=f"Provider '{provider}' not yet supported.")

async def _ollama_chat(model: str, messages: list, max_tokens: int = 1200, timeout: float = 300.0) -> str:
    """Call Ollama's native chat API with thinking off, so thinking models (Qwen 3.5) put their answer in
    `content` instead of a hidden reasoning field. Accepts OpenAI-style messages (text or image_url parts)."""
    import httpx
    url = os.environ.get("OLLAMA_URL", "http://localhost:11434") + "/api/chat"
    native = []
    for m in messages:
        content, images = m.get("content", ""), []
        if isinstance(content, list):
            texts = []
            for part in content:
                if part.get("type") == "text":
                    texts.append(part.get("text", ""))
                elif part.get("type") == "image_url":
                    u = (part.get("image_url") or {}).get("url", "")
                    if "base64," in u:
                        images.append(u.split("base64,", 1)[1])
            content = "\n".join(texts)
        msg = {"role": m.get("role", "user"), "content": content}
        if images:
            msg["images"] = images
        native.append(msg)
    body = {"model": model, "messages": native, "stream": False, "think": False, "options": {"num_predict": max_tokens}}
    async with httpx.AsyncClient() as client:
        resp = await client.post(url, json=body, timeout=timeout)
        data = resp.json()
        if "error" in data and "think" in str(data["error"]).lower():
            body.pop("think")                      # model has no thinking switch: ask again without it
            resp = await client.post(url, json=body, timeout=timeout)
            data = resp.json()
    if "error" in data:
        raise HTTPException(status_code=502, detail=f"Ollama ({model}): {str(data['error'])[:300]}")
    return (data.get("message") or {}).get("content", "").strip()


@app.post("/chat", tags=["AI Analysis"])
async def chat(
    payload: str = Form(...),
    provider: str = Query(default="claude"),
    api_key: str = Query(default=""),
    api_key_body: str = Form(default="", alias="api_key"),
    file: Optional[UploadFile] = File(default=None),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
):
    import httpx, os, json, base64
    data = json.loads(payload)
    provider = (provider or "claude").strip().lower()
    provider = {
        "gpt": "gpt4o",
        "openai": "gpt4o",
        "gpt-4o": "gpt4o",
        "claude-sonnet": "claude",
        "llava": "ollama",
        "llama": "ollama",
    }.get(provider, provider)
    _guard.check_ai_access(provider, api_key_body or api_key, authorization)

    def _normalize_content(content):
        if isinstance(content, list):
            return content
        if isinstance(content, str):
            return [{"type": "text", "text": content}]
        return []

    def _merge_text(left: str, right: str) -> str:
        if left and right:
            return f"{left}\n\n{right}"
        return left or right

    def _merge_content(left, right):
        left_norm = _normalize_content(left)
        right_norm = _normalize_content(right)
        if left_norm or right_norm:
            return left_norm + right_norm
        return _merge_text(str(left or ""), str(right or ""))

    def _sanitize_messages(raw_messages, target_provider: str):
        cleaned = []
        for raw_msg in raw_messages or []:
            if not isinstance(raw_msg, dict):
                continue
            role = str(raw_msg.get("role", "user")).strip().lower()
            if role not in {"user", "assistant"}:
                continue
            parts = []
            for item in _normalize_content(raw_msg.get("content")):
                if not isinstance(item, dict):
                    continue
                if item.get("type") == "text":
                    text = str(item.get("text", "")).strip()
                    if text:
                        parts.append({"type": "text", "text": text})
                elif item.get("type") == "image":
                    src = item.get("source") or {}
                    data_b64 = src.get("data", "")
                    if data_b64:
                        parts.append({
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": src.get("media_type", "image/jpeg"),
                                "data": data_b64,
                            }
                        })

            content = parts if parts else str(raw_msg.get("content", "")).strip()
            if not content:
                continue

            if cleaned and cleaned[-1]["role"] == role:
                cleaned[-1]["content"] = _merge_content(cleaned[-1]["content"], content)
            else:
                cleaned.append({"role": role, "content": content})

        if target_provider == "claude":
            while cleaned and cleaned[0]["role"] != "user":
                cleaned.pop(0)

        return cleaned

    def _to_openai_messages(messages):
        out = []
        for msg in messages:
            parts = []
            for item in _normalize_content(msg.get("content")):
                if item.get("type") == "text":
                    parts.append({"type": "text", "text": item.get("text", "")})
                elif item.get("type") == "image":
                    src = item.get("source", {})
                    media_type = src.get("media_type", "image/jpeg")
                    b64 = src.get("data", "")
                    if b64:
                        parts.append({
                            "type": "image_url",
                            "image_url": {"url": f"data:{media_type};base64,{b64}"}
                        })
            out.append({
                "role": msg.get("role", "user"),
                "content": parts if parts else msg.get("content", "")
            })
        return out

    def _to_gemini_contents(messages):
        out = []
        for msg in messages:
            parts = []
            for item in _normalize_content(msg.get("content")):
                if item.get("type") == "text":
                    parts.append({"text": item.get("text", "")})
                elif item.get("type") == "image":
                    src = item.get("source", {})
                    b64 = src.get("data", "")
                    if b64:
                        parts.append({
                            "inline_data": {
                                "mime_type": src.get("media_type", "image/jpeg"),
                                "data": b64,
                            }
                        })
            out.append({
                "role": "model" if msg.get("role") == "assistant" else "user",
                "parts": parts or [{"text": str(msg.get("content", ""))}]
            })
        return out

    # If an image file is provided, inject it into the last user message
    if file:
        raw = await file.read()
        b64 = base64.standard_b64encode(raw).decode("utf-8")
        media_type = file.content_type or "image/jpeg"
        
        # Find the last user message and add image to it
        messages = data.get("messages", [])
        for i in range(len(messages) - 1, -1, -1):
            if messages[i]["role"] == "user":
                # Convert text content to multimodal content
                existing_text = messages[i]["content"]
                if isinstance(existing_text, str):
                    messages[i]["content"] = [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": media_type,
                                "data": b64
                            }
                        },
                        {"type": "text", "text": existing_text}
                    ]
                break
        data["messages"] = messages

    messages = _sanitize_messages(data.get("messages", []), provider)
    incident_id = data.get("incident_id")
    evidence = {
        "incident_id": incident_id,
        "context": data.get("context", "assess"),
        "grounding": data.get("grounding", "session"),
        "images_analyzed": data.get("images_analyzed"),
        "buildings_detected": data.get("buildings_detected"),
        "active_model": data.get("active_model"),
        "damage_distribution": data.get("damage_distribution"),
    }
    model_map = {
        "claude": "claude-opus-5-5",
        "gpt4o": "gpt-4o",
        "gemini": "gemini-1.5-pro",
        "grok": "grok-2-latest",
        "ollama": _ollama_model_name(default_env="OLLAMA_CHAT_MODEL"),
    }
    env_key_map = {
        "claude": "ANTHROPIC_API_KEY",
        "gpt4o": "OPENAI_API_KEY",
        "gemini": "GEMINI_API_KEY",
        "grok": "XAI_API_KEY",
        "ollama": "",
    }
    key = api_key_body or api_key or (_guard.server_key(env_key_map[provider]) if env_key_map.get(provider) else "")
    if not key and env_key_map.get(provider) and not _guard.server_keys_enabled():
        raise HTTPException(status_code=400, detail=_guard.own_key_message(provider))
    model = data.get("model") or model_map.get(provider, model_map["claude"])
    if provider == "ollama":
        model = _ollama_model_name(model, "OLLAMA_CHAT_MODEL")

    def _audit_chat_reply(reply_text: str) -> Optional[int]:
        if not incident_id:
            return None
        return _write_audit_log(
            "assistant_reply",
            {
                "provider": provider,
                "model": model,
                "context": evidence["context"],
                "reply_preview": reply_text[:400],
                "grounding": evidence,
            },
            incident_id=incident_id,
            actor="assistant",
            route="/chat",
        )

    async with httpx.AsyncClient() as client:
        if provider == "claude":
            resp = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "Content-Type": "application/json",
                    "x-api-key": key,
                    "anthropic-version": "2023-06-01",
                },
                json={
                    "model": model,
                    "max_tokens": max(int(data.get("max_tokens") or 3000), 4096),
                    "system": data.get("system", ""),
                    "messages": messages,
                },
                timeout=60.0,
            )
            body = _claude_text_only(resp.json())
            text = (body.get("content") or [{}])[0].get("text", "") or "No response."
            return JSONResponse(
                content={**body, "evidence": evidence, "audit_id": _audit_chat_reply(text)},
                status_code=resp.status_code,
            )

        if _frontier.is_frontier(provider):
            text, used = await _frontier.chat(provider, _to_openai_messages(messages), system=data.get("system") or "",
                                              key=key, model=data.get("model") if data.get("model") not in (None, "", "gpt-4o", "gemini-1.5-pro", "grok-2-latest") else "",
                                              max_tokens=int(data.get("max_tokens", 3000)))
            text = text or "No response."
            return JSONResponse(content={"content": [{"text": text}], "model": used, "evidence": evidence, "audit_id": _audit_chat_reply(text)})

        if provider == "ollama":
            ollama_url = os.environ.get("OLLAMA_URL", "http://localhost:11434")
            oa_messages = []
            if data.get("system"):
                oa_messages.append({"role": "system", "content": data["system"]})
            oa_messages.extend(_to_openai_messages(messages))
            text = await _ollama_chat(model, oa_messages, max_tokens=int(data.get("max_tokens", 1200)), timeout=300.0) or "No response."
            return JSONResponse(content={"content": [{"text": text}], "evidence": evidence, "audit_id": _audit_chat_reply(text)})

    raise HTTPException(status_code=400, detail=f"Provider '{provider}' not yet supported.")


# ── LangChain + LangGraph pipeline (additive — no existing routes modified) ────

from api.routers.pipeline import router as _pipeline_router
from api.rag.incore_rag import InCoreRAG


@app.on_event("startup")
async def _warm_rag():
    """Pre-warm InMemoryVectorStore in a background thread — server ready immediately."""
    import asyncio
    asyncio.create_task(asyncio.to_thread(InCoreRAG.get))


app.include_router(_pipeline_router, prefix="/pipeline", tags=["Pipeline"])

# Serve the frontend at /app — must be last so API routes take priority
app.mount("/app", StaticFiles(directory="frontend", html=True), name="frontend")
