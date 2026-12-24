"""OpenAI, Google Gemini and xAI Grok, ready to work as soon as a key is provided.

Model names change often, so nothing here depends on a hard-coded model: with a key, the provider's own
model list is read (and cached) and the newest suitable chat model is used unless a model is chosen in
Settings or set in the environment (OPENAI_MODEL, GEMINI_MODEL, XAI_MODEL). Base URLs can be overridden
(OPENAI_BASE_URL, GEMINI_BASE_URL, XAI_BASE_URL) for proxies or compatible gateways.

All calls take OpenAI-style messages (text, or a list of text / image_url parts) and return plain text.
"""
import hashlib
import os

from api import guard
import re
import time
from typing import Optional

import httpx
from fastapi import HTTPException

CONFIG = {
    "gpt4o": {"name": "OpenAI", "key_env": "OPENAI_API_KEY", "model_env": "OPENAI_MODEL",
              "base_env": "OPENAI_BASE_URL", "base": "https://api.openai.com/v1", "fallback": "gpt-4o"},
    "grok": {"name": "xAI", "key_env": "XAI_API_KEY", "model_env": "XAI_MODEL",
             "base_env": "XAI_BASE_URL", "base": "https://api.x.ai/v1", "fallback": "grok-4"},
    "gemini": {"name": "Gemini", "key_env": "GEMINI_API_KEY", "model_env": "GEMINI_MODEL",
               "base_env": "GEMINI_BASE_URL", "base": "https://generativelanguage.googleapis.com/v1beta", "fallback": "gemini-2.5-pro"},
}
_CACHE: dict = {}          # (provider, key hash) -> (time, [model ids])
_TTL = 3600


def is_frontier(provider: str) -> bool:
    return provider in CONFIG


def base_url(provider: str) -> str:
    c = CONFIG[provider]
    return os.environ.get(c["base_env"], c["base"]).rstrip("/")


def resolve_key(provider: str, key: str = "") -> str:
    return (key or guard.server_key(CONFIG[provider]["key_env"])).strip()


def _need_key(provider: str, key: str) -> None:
    if not key:
        raise HTTPException(status_code=401, detail=f"No {CONFIG[provider]['name']} API key. Add one in Settings or the server's .env.")


def _error(provider: str, resp: httpx.Response) -> HTTPException:
    try:
        body = resp.json()
        err = body.get("error") if isinstance(body, dict) else None
        msg = (err.get("message") if isinstance(err, dict) else err) or body.get("message") or resp.text
    except Exception:
        msg = resp.text
    return HTTPException(status_code=resp.status_code if resp.status_code >= 400 else 502,
                         detail=f"{CONFIG[provider]['name']}: {str(msg)[:300]}")


# ---------- model discovery ----------
_SKIP = re.compile(r"(embed|audio|realtime|transcribe|tts|whisper|dall|image|moderation|search|computer|codex|instruct|"
                   r"babbage|davinci|live|aqa|learnlm|imagen|veo|robotics|-exp|nano)", re.I)


def _version(mid: str) -> tuple:
    nums = re.findall(r"\d+(?:\.\d+)?", mid)
    return tuple(float(n) for n in nums[:2]) or (0.0,)


def pick_default(provider: str, ids: list[str]) -> Optional[str]:
    """Newest flagship chat model from a provider's list (no mini/lite/flash variants unless that is all there is)."""
    if provider == "gpt4o":
        pool = [m for m in ids if re.match(r"^(gpt-\d|o\d)", m) and not _SKIP.search(m)]
        main = [m for m in pool if m.startswith("gpt-") and not re.search(r"(mini|preview|\d{4}-\d{2}-\d{2})", m)]
    elif provider == "grok":
        pool = [m for m in ids if m.startswith("grok") and not _SKIP.search(m)]
        main = [m for m in pool if not re.search(r"(mini|code|vision|non-reasoning|fast)", m)]
    else:
        pool = [m for m in ids if m.startswith("gemini") and not _SKIP.search(m)]
        main = [m for m in pool if "pro" in m and not re.search(r"(preview|\d{3,})", m)] or [m for m in pool if "pro" in m]
    cands = main or pool
    if not cands:
        return None
    return sorted(cands, key=lambda m: (_version(m), -len(m)), reverse=True)[0]


async def list_models(provider: str, key: str = "") -> list[str]:
    key = resolve_key(provider, key)
    _need_key(provider, key)
    ck = (provider, hashlib.sha256(key.encode()).hexdigest()[:16])
    hit = _CACHE.get(ck)
    if hit and time.time() - hit[0] < _TTL:
        return hit[1]
    async with httpx.AsyncClient(timeout=15) as client:
        if provider == "gemini":
            ids, page = [], None
            for _ in range(5):
                params = {"key": key, "pageSize": 200, **({"pageToken": page} if page else {})}
                r = await client.get(f"{base_url(provider)}/models", params=params)
                if r.status_code >= 400:
                    raise _error(provider, r)
                data = r.json()
                ids += [m["name"].split("/", 1)[-1] for m in data.get("models", [])
                        if "generateContent" in (m.get("supportedGenerationMethods") or [])]
                page = data.get("nextPageToken")
                if not page:
                    break
        else:
            r = await client.get(f"{base_url(provider)}/models", headers={"Authorization": f"Bearer {key}"})
            if r.status_code >= 400:
                raise _error(provider, r)
            ids = [m.get("id") for m in r.json().get("data", []) if m.get("id")]
    ids = sorted(set(ids))
    _CACHE[ck] = (time.time(), ids)
    return ids


async def resolve_model(provider: str, key: str = "", requested: str = "") -> str:
    """Chosen in Settings > environment > newest suitable model from the provider's list > fallback."""
    if requested and requested.strip():
        return requested.strip()
    env = os.environ.get(CONFIG[provider]["model_env"], "").strip()
    if env:
        return env
    try:
        return pick_default(provider, await list_models(provider, key)) or CONFIG[provider]["fallback"]
    except HTTPException:
        return CONFIG[provider]["fallback"]


# ---------- chat ----------
def _gemini_parts(content) -> list:
    if isinstance(content, str):
        return [{"text": content}]
    parts = []
    for p in content or []:
        if p.get("type") == "text":
            parts.append({"text": p.get("text", "")})
        elif p.get("type") == "image_url":
            url = (p.get("image_url") or {}).get("url", "")
            m = re.match(r"data:([^;]+);base64,(.*)", url, re.S)
            if m:
                parts.append({"inline_data": {"mime_type": m.group(1), "data": m.group(2)}})
    return parts


async def chat(provider: str, messages: list, system: str = "", key: str = "", model: str = "",
               max_tokens: int = 3000, timeout: float = 120.0) -> tuple[str, str]:
    """Returns (text, model used)."""
    key = resolve_key(provider, key)
    _need_key(provider, key)
    model = await resolve_model(provider, key, model)
    async with httpx.AsyncClient(timeout=timeout) as client:
        if provider == "gemini":
            contents = [{"role": "model" if m.get("role") == "assistant" else "user", "parts": _gemini_parts(m.get("content"))}
                        for m in messages if m.get("role") in ("user", "assistant")]
            body = {"contents": contents, "generationConfig": {"maxOutputTokens": max_tokens}}
            if system:
                body["systemInstruction"] = {"parts": [{"text": system}]}
            r = await client.post(f"{base_url(provider)}/models/{model}:generateContent", params={"key": key}, json=body)
            if r.status_code >= 400:
                raise _error(provider, r)
            cand = (r.json().get("candidates") or [{}])[0]
            text = "\n".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts", []) if p.get("text")).strip()
            return text, model
        msgs = ([{"role": "system", "content": system}] if system else []) + \
               [{"role": m.get("role"), "content": m.get("content")} for m in messages if m.get("role") in ("user", "assistant")]
        # Both OpenAI and xAI deprecate max_tokens for max_completion_tokens; reasoning models reject max_tokens
        # and non-default temperature, so neither is sent.
        body = {"model": model, "messages": msgs, "max_completion_tokens": max_tokens}
        r = await client.post(f"{base_url(provider)}/chat/completions", json=body,
                              headers={"Authorization": f"Bearer {key}"})
        if r.status_code >= 400:
            raise _error(provider, r)
        msg = ((r.json().get("choices") or [{}])[0].get("message") or {})
        content = msg.get("content")
        if isinstance(content, list):
            content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
        return (content or "").strip(), model
