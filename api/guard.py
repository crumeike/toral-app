"""Who may use the hosted AI providers through this server's own API keys, and how often.

TORAL_SERVER_KEYS=off: the server never uses the provider keys in .env (Anthropic, OpenAI, Gemini, xAI,
and Tavily web search) for anyone. Every user brings their own key in Settings; TORAL detection, the
built-in report and local Ollama models need none. Everything below about limits then never applies.

On a server others can reach (TORAL_REQUIRE_SIGNIN=1, e.g. behind an ngrok tunnel), a request that
would be paid for with a key from .env needs a signed-in user, and each user gets at most
TORAL_AI_LIMIT_PER_HOUR such requests per hour (default 60; 0 turns the limit off; admins are exempt).
Requests that bring their own key, or use a local Ollama model, are not limited.
On a server that only this machine uses (the default), nothing here applies.
"""
import os
import time
from collections import defaultdict, deque
from typing import Callable, Optional

from fastapi import HTTPException

# Providers paid for with a server-side key.
_SERVER_KEY_ENV = {
    "claude": "ANTHROPIC_API_KEY",
    "gpt4o": "OPENAI_API_KEY",
    "gemini": "GEMINI_API_KEY",
    "grok": "XAI_API_KEY",
}
_ALIASES = {"gpt": "gpt4o", "openai": "gpt4o", "gpt-4o": "gpt4o", "claude-sonnet": "claude", "xai": "grok"}
_NAMES = {"claude": "Claude", "gpt4o": "OpenAI", "gemini": "Gemini", "grok": "xAI Grok"}

# Set by api.main at start-up: Authorization header -> session dict (username, role) or None.
session_lookup: Callable[[Optional[str]], Optional[dict]] = lambda _auth: None

_WINDOW_S = 3600
_recent: dict[str, deque] = defaultdict(deque)


def server_keys_enabled() -> bool:
    return os.environ.get("TORAL_SERVER_KEYS", "").strip().lower() not in ("off", "0", "false", "no")


def server_key(env_name: str) -> str:
    """A provider key from .env, or "" when TORAL_SERVER_KEYS=off."""
    return os.environ.get(env_name, "").strip() if server_keys_enabled() else ""


OWN_KEY_MESSAGE = "This server does not provide {name} API keys. Add your own {name} key in Settings, or use a local Ollama model."


def own_key_message(provider: str) -> str:
    p = _ALIASES.get((provider or "").strip().lower(), (provider or "").strip().lower())
    return OWN_KEY_MESSAGE.format(name=_NAMES.get(p, p))


def signin_required() -> bool:
    return os.environ.get("TORAL_REQUIRE_SIGNIN", "").strip().lower() in ("1", "true", "yes", "on")


def hourly_limit() -> int:
    try:
        return max(0, int(os.environ.get("TORAL_AI_LIMIT_PER_HOUR", "60")))
    except ValueError:
        return 60


def check_ai_access(provider: str, own_key: str, authorization: Optional[str]) -> None:
    """Raise 401 or 429 when this request may not spend the server's provider key."""
    if not signin_required():
        return
    p = _ALIASES.get((provider or "").strip().lower(), (provider or "").strip().lower())
    env = _SERVER_KEY_ENV.get(p)
    if not env or (own_key or "").strip() or not server_key(env):
        return  # local model, the caller's own key, or no server key to protect
    session = session_lookup(authorization)
    name = _NAMES.get(p, p)
    if not session:
        raise HTTPException(status_code=401, detail=f"Sign in to use {name} on this server, or add your own {name} API key in Settings.")
    limit = hourly_limit()
    if not limit or session.get("role") == "admin":
        return
    now = time.monotonic()
    q = _recent[session["username"]]
    while q and now - q[0] > _WINDOW_S:
        q.popleft()
    if len(q) >= limit:
        wait_min = max(1, int((_WINDOW_S - (now - q[0])) // 60) + 1)
        raise HTTPException(status_code=429, detail=f"Request limit reached: {limit} AI requests per hour on this server. "
                                                    f"Try again in about {wait_min} minutes, or add your own API key in Settings.")
    q.append(now)
