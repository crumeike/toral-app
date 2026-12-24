import os

from api import guard
from typing import Optional

from fastapi import HTTPException
from langchain_core.language_models import BaseChatModel

# Provider alias normalization — mirrors main.py:1302-1310
_PROVIDER_ALIASES: dict[str, str] = {
    "gpt": "gpt4o",
    "openai": "gpt4o",
    "gpt-4o": "gpt4o",
    "claude-sonnet": "claude",
    "llava": "ollama",
    "llama": "ollama",
}

# Default model per provider key — mirrors main.py:1594-1599
_MODEL_MAP: dict[str, str] = {
    "claude": "claude-opus-5-5",
    "gpt4o": "gpt-4o",
    "gemini": "gemini-1.5-pro",
    "grok": "grok-2-latest",
    "ollama": "",  # resolved at runtime via env
}

# Env var carrying the API key for each provider — mirrors main.py:1601-1608
_ENV_KEY_MAP: dict[str, str] = {
    "claude": "ANTHROPIC_API_KEY",
    "gpt4o": "OPENAI_API_KEY",
    "gemini": "GEMINI_API_KEY",
    "grok": "XAI_API_KEY",
    "ollama": "",
}


def _normalize_provider(provider: str) -> str:
    p = provider.strip().lower()
    return _PROVIDER_ALIASES.get(p, p)


def _resolve_key(provider: str, api_key: str) -> str:
    env_var = _ENV_KEY_MAP.get(provider, "")
    return api_key or (guard.server_key(env_var) if env_var else "")


def _ollama_model(model_override: str, env_key: str = "OLLAMA_VLM_MODEL") -> str:
    """Re-uses the same env-var resolution logic as main.py:285-304 without importing main."""
    fallback = os.environ.get(env_key, os.environ.get("OLLAMA_DEFAULT_MODEL", "qwen3.5:9b"))
    return model_override.strip() or fallback


_THINKING_CAPS: dict[str, bool] = {}


def ollama_supports_thinking(model: str) -> bool:
    """Whether an Ollama model has a thinking mode (asking one that doesn't for reasoning is an error)."""
    if model in _THINKING_CAPS:
        return _THINKING_CAPS[model]
    try:
        import httpx
        url = os.environ.get("OLLAMA_URL", "http://localhost:11434") + "/api/show"
        caps = httpx.post(url, json={"model": model}, timeout=5).json().get("capabilities") or []
        _THINKING_CAPS[model] = "thinking" in caps
    except Exception:
        return False
    return _THINKING_CAPS[model]


def get_chat_model(
    provider: str,
    api_key: str = "",
    model_override: str = "",
    temperature: float = 0.0,
    max_tokens: int = 2048,
    show_thinking: bool = False,
) -> BaseChatModel:
    """Return a LangChain BaseChatModel for the given provider key.

    Accepts the same provider keys and aliases as the existing /chat and /vlm routes.
    Falls back to env vars in the same order as main.py.
    """
    provider = _normalize_provider(provider)
    key = _resolve_key(provider, api_key)
    if not key and _ENV_KEY_MAP.get(provider) and not guard.server_keys_enabled():
        # Without this the client libraries would read the key from the environment themselves.
        raise ValueError(guard.own_key_message(provider))
    model = model_override.strip() or _MODEL_MAP.get(provider, "")

    if provider == "claude":
        from langchain_anthropic import ChatAnthropic
        # Current Claude models reject sampling params (temperature/top_p/top_k) with a 400.
        kwargs = dict(model=model, max_tokens=max_tokens)
        # Claude Opus 5.5 always reasons (it cannot be switched off), so its reasoning summary is always returned
        # and shown; Think on/off sets how deeply it reasons (effort high or low).
        kwargs["thinking"] = {"type": "adaptive", "display": "summarized"}
        kwargs["effort"] = "high" if show_thinking else "low"
        if key:
            kwargs["anthropic_api_key"] = key  # omit if empty — ChatAnthropic reads ANTHROPIC_API_KEY
        return ChatAnthropic(**kwargs)

    if provider == "gpt4o":
        from langchain_openai import ChatOpenAI
        # No temperature: OpenAI reasoning models reject non-default values. langchain-openai sends the limit
        # as max_completion_tokens (max_tokens is deprecated).
        kwargs = dict(model=model, max_tokens=max_tokens,
                      base_url=os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"))
        if key:
            kwargs["api_key"] = key
        return ChatOpenAI(**kwargs)

    if provider == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI
        kwargs = dict(model=model, max_output_tokens=max_tokens)
        if os.environ.get("GEMINI_BASE_URL"):
            # The client wants the host only; it adds the API version itself.
            kwargs["base_url"] = os.environ["GEMINI_BASE_URL"].rstrip("/").removesuffix("/v1beta")
        if key:
            kwargs["google_api_key"] = key
        return ChatGoogleGenerativeAI(**kwargs)

    if provider == "grok":
        from langchain_openai import ChatOpenAI
        kwargs = dict(model=model, base_url=os.environ.get("XAI_BASE_URL", "https://api.x.ai/v1"), max_tokens=max_tokens)
        if key:
            kwargs["api_key"] = key
        return ChatOpenAI(**kwargs)

    if provider == "ollama":
        from langchain_ollama import ChatOllama
        ollama_url = os.environ.get("OLLAMA_URL", "http://localhost:11434")
        resolved_model = _ollama_model(model, "OLLAMA_CHAT_MODEL")
        show_thinking = bool(show_thinking) and ollama_supports_thinking(resolved_model)
        return ChatOllama(
            model=resolved_model,
            base_url=ollama_url,
            temperature=temperature,
            # Thinking on (to show it) needs room for the reasoning as well as the answer.
            num_predict=max(max_tokens, 8192) if show_thinking else max_tokens,
            # Off by default: thinking models (e.g. qwen3.5) can spend the whole budget thinking and return
            # no text, and it is much slower. On only when the user asks to see the reasoning.
            reasoning=bool(show_thinking),
        )

    raise HTTPException(status_code=400, detail=f"Unknown provider: '{provider}'. Valid: claude, gpt4o, gemini, grok, ollama")


def get_multimodal_model(
    provider: str,
    api_key: str = "",
    model_override: str = "",
) -> BaseChatModel:
    """Like get_chat_model but resolves vision-capable model variants for Ollama."""
    provider = _normalize_provider(provider)
    if provider == "ollama":
        vlm = _ollama_model(model_override, "OLLAMA_VLM_MODEL")
        return get_chat_model(provider, api_key, model_override=vlm)
    return get_chat_model(provider, api_key, model_override=model_override)
