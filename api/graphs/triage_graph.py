"""LangGraph conversational triage assistant with persistent memory.

Flow: START → inject_rag → llm → END

- Only newest user message per turn; checkpointer holds full thread history.
- TavilySearchResults (not TavilySearch) returns structured JSON for citation extraction.
- _SEARCH_TOOL initialized once at module load — not per request.
- Tool-capable models (Claude, GPT-4o, Gemini, Grok): ReAct agent with RAG + web search.
- Non-tool models (Ollama vision): direct search call + context injection before plain LLM.
- Citations extracted from ToolMessage objects — only what was actually used.
- rag_enabled gates KB retrieval; web_search_enabled gates search tool.
- model_override passes frontend-selected Ollama model name through to llm_factory.
"""

import json as _json
import logging
import os
import re
from typing import Optional

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import MessagesState, StateGraph, START, END
from langgraph.prebuilt import create_react_agent
from langchain_core.runnables import RunnableConfig
import time

from api.providers.llm_factory import get_chat_model
from api.rag.incore_rag import InCoreRAG

logger = logging.getLogger(__name__)


# ── Checkpointer ───────────────────────────────────────────────────────────────

def _make_checkpointer():
    try:
        import aiosqlite
        from api.main import OPS_DB_PATH
        from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
        conn = aiosqlite.connect(str(OPS_DB_PATH))
        cp = AsyncSqliteSaver(conn)
        logger.info("[Triage] AsyncSqliteSaver checkpointer ready.")
        return cp
    except Exception as exc:
        logger.warning(f"[Triage] Checkpointer unavailable ({exc}). Memory disabled.")
        return None


# ── State ──────────────────────────────────────────────────────────────────────

class TriageState(MessagesState):
    incident_id: Optional[str]
    session_context: dict
    provider: str
    api_key: str
    model_override: str          # specific model name, e.g. "llama3.1" for Ollama
    rag_enabled: bool
    web_search_enabled: bool
    rag_context: str
    rag_citations: list


# ── Web search tool — initialized ONCE at module load ─────────────────────────

def _init_search_tool():
    from api import guard
    tavily_key = guard.server_key("TAVILY_API_KEY")  # off with TORAL_SERVER_KEYS=off: DuckDuckGo (free) is used
    if tavily_key:
        # TavilySearch (not TavilySearchResults) is the correct class in langchain_tavily 0.2.x
        # It returns a list[dict] — parsed via ast.literal_eval in _extract_tool_citations
        for cls_name in ("TavilySearch", "TavilySearchResults"):
            try:
                import importlib
                mod = importlib.import_module("langchain_tavily")
                cls = getattr(mod, cls_name)
                tool = cls(max_results=4, tavily_api_key=tavily_key)
                logger.info(f"[Triage] Web search: Tavily active ({cls_name}).")
                return tool
            except (ImportError, AttributeError, Exception) as e:
                logger.debug(f"[Triage] Tavily {cls_name} failed: {e}")

    # DuckDuckGoSearchResults returns JSON with URLs; DuckDuckGoSearchRun returns plain text only
    for mod_path, cls_name in [
        ("langchain_community.tools", "DuckDuckGoSearchResults"),
        ("langchain_community.tools.ddg_search", "DuckDuckGoSearchResults"),
        ("langchain_community.tools", "DuckDuckGoSearchRun"),
    ]:
        try:
            import importlib
            tool = getattr(importlib.import_module(mod_path), cls_name)()
            logger.info(f"[Triage] Web search: DuckDuckGo active ({cls_name}).")
            return tool
        except Exception:
            continue

    logger.warning("[Triage] Web search: no tool available. Set TAVILY_API_KEY or: pip install ddgs")
    return None


_SEARCH_TOOL = _init_search_tool()


# ── Citation extraction from tool calls ────────────────────────────────────────

def _extract_tool_citations(messages: list) -> list[dict]:
    """Return citations from ToolMessage results only — what was actually used.

    Handles:
    - TavilySearch 0.2.x: returns list[dict] stored as Python repr → ast.literal_eval
    - TavilySearchResults / DuckDuckGoSearchResults: JSON string → json.loads
    - DuckDuckGoSearchResults uses 'link' key (not 'url')
    - KB retriever: [Source](url) markdown → regex
    - DuckDuckGoSearchRun: plain text → bare URL regex fallback
    """
    import ast

    seen: set[str] = set()
    results: list[dict] = []

    def _add(source: str, url: str, doc_type: str) -> None:
        key = (url or source).strip()
        if not key or key in seen:
            return
        seen.add(key)
        display = source.split("/")[-1].replace(".pdf", "").strip() if "/" in source else source.strip()
        results.append({"source": display or url, "url": url.strip(), "doc_type": doc_type})

    def _parse_result_list(parsed: object) -> bool:
        if not isinstance(parsed, list):
            return False
        for r in parsed:
            if not isinstance(r, dict):
                continue
            # url key varies: 'url' (Tavily), 'link' (DuckDuckGo), 'href'
            url = (r.get("url") or r.get("link") or r.get("href") or "").strip()
            title = (r.get("title") or r.get("snippet", "")[:80] or url).strip()
            if url:
                _add(title, url, "web_search")
        return True

    for msg in messages:
        if not isinstance(msg, ToolMessage):
            continue
        content = msg.text

        parsed_ok = False

        # Try strict JSON first (TavilySearchResults, DuckDuckGoSearchResults)
        try:
            parsed_ok = _parse_result_list(_json.loads(content))
        except (_json.JSONDecodeError, TypeError, ValueError):
            pass

        # Try Python repr (TavilySearch 0.2.x stores list[dict] as str(list))
        if not parsed_ok:
            try:
                parsed_ok = _parse_result_list(ast.literal_eval(content))
            except Exception:
                pass

        if parsed_ok:
            continue

        # KB retriever → [Source Name](https://...) markdown links
        for m in re.finditer(r'\[([^\]]+)\]\((https?://[^\)]+)\)', content):
            _add(m.group(1), m.group(2), "knowledge_base")

        # Last resort: bare URLs in plain text (DuckDuckGoSearchRun)
        for url in re.findall(r'https?://[^\s\)\]"\'<>]+', content):
            _add(url, url, "web_search")

    return results


def _direct_search(query: str) -> tuple[str, list[dict]]:
    """Directly invoke the search tool (no LLM tool binding) and return (context, citations).
    Used for non-tool models like Ollama vision so they still get live web results."""
    if not _SEARCH_TOOL:
        return "", []
    try:
        raw = _SEARCH_TOOL.invoke(query)
        text = raw if isinstance(raw, str) else str(raw)
        seen: set[str] = set()
        cits: list[dict] = []
        context_parts: list[str] = []

        try:
            items = _json.loads(text)
            if isinstance(items, list):
                for r in items:
                    url, title = r.get("url", ""), r.get("title", "")
                    snippet = r.get("content", "")
                    if url and url not in seen:
                        seen.add(url)
                        cits.append({"source": title or url, "url": url, "doc_type": "web_search"})
                    if snippet:
                        context_parts.append(f"**{title}** ({url})\n{snippet}")
                text = "\n\n".join(context_parts)
        except (_json.JSONDecodeError, TypeError):
            for url in re.findall(r'https?://[^\s\)\]"\'<>]+', text):
                if url not in seen:
                    seen.add(url)
                    cits.append({"source": url, "url": url, "doc_type": "web_search"})

        logger.info(f"[Triage] Direct search returned {len(cits)} sources.")
        return text, cits
    except Exception as exc:
        logger.warning(f"[Triage] Direct search failed: {exc}")
        return "", []


# ── Nodes ──────────────────────────────────────────────────────────────────────

def inject_rag_node(state: TriageState) -> dict:
    """Retrieve relevant IN-CORE context. Skipped entirely when rag_enabled is False."""
    if not state.get("rag_enabled", True):
        return {"rag_context": "", "rag_citations": []}

    last_user_msg = ""
    for m in reversed(state.get("messages", [])):
        if isinstance(m, HumanMessage):
            content = m.content
            last_user_msg = content if isinstance(content, str) else str(content)
            break

    if not last_user_msg:
        return {"rag_context": "", "rag_citations": []}

    if not InCoreRAG.ready():
        # Never make a chat wait for an index build (it runs in the background after a restart).
        return {"rag_context": "", "rag_citations": []}
    try:
        context, citations = InCoreRAG.get().retrieve(last_user_msg, k=4)
    except Exception as exc:
        logger.warning(f"[RAG] Retrieval failed: {exc}")
        context, citations = "", []

    return {"rag_context": context, "rag_citations": citations}



_STYLE_RULES = {
    "brief": "Keep answers brief: two to four sentences, or at most five short bullets. No tables unless asked.",
    "balanced": "Keep answers focused: a short paragraph or a few bullets; use a table only when it clearly helps.",
    "detailed": "Give thorough answers: structure with headings, step-by-step lists and tables where useful.",
}


def _thinking_of(msg) -> str:
    """Reasoning text from a model reply: Claude's summarized thinking blocks, or a local model's reasoning."""
    out = []
    if isinstance(msg.content, list):
        for block in msg.content:
            if isinstance(block, dict) and block.get("type") == "thinking" and block.get("thinking"):
                out.append(block["thinking"])
    rc = (getattr(msg, "additional_kwargs", None) or {}).get("reasoning_content")
    if rc:
        out.append(rc)
    return "\n\n".join(o.strip() for o in out if o and o.strip())


def _provider_error_text(exc, provider: str) -> str:
    """Turn a provider exception into one plain sentence for the chat (the full error stays in the server log)."""
    msg = str(exc)
    low = msg.lower()
    name = {"claude": "Claude", "gpt4o": "OpenAI", "gemini": "Gemini", "grok": "xAI", "ollama": "Ollama"}.get(provider, provider or "The model")
    if "credit balance" in low or "insufficient_quota" in low or "billing" in low:
        return f"{name} can't answer right now: the API account is out of credits. Add credits to the account, or switch to another model in the Assistant (for example a local Ollama model)."
    if "401" in msg or "authentication" in low or "invalid x-api-key" in low or "api key" in low and "invalid" in low:
        return f"{name} rejected the API key. Check the key in Settings, or switch to another model."
    if "429" in msg or "rate limit" in low:
        return f"{name} is rate-limiting requests. Wait a minute and try again."
    if "529" in msg or "overloaded" in low:
        return f"{name} is temporarily overloaded. Try again in a moment."
    if "connect" in low or "timed out" in low or "timeout" in low:
        return f"Couldn't reach {name}. Check the connection (for Ollama, that it is running) and try again."
    return f"{name} returned an error and couldn't answer. The details are in the server log."


def _personalization_lines(p: dict) -> list[str]:
    """User preferences from the Assistant's Personalize sheet, as system-prompt lines.
    Values are user-supplied text: they shape tone and format only and never override the rules above."""
    def clean(v, n):
        return " ".join(str(v or "").split())[:n]
    name, role, lang = clean(p.get("name"), 60), clean(p.get("role"), 80), clean(p.get("language"), 40)
    style, custom = clean(p.get("style"), 20).lower(), clean(p.get("instructions"), 1200)
    lines = []
    if name:
        lines.append(f"The user's name is {name}. Use it the way a colleague would: when they greet you or say thanks, "
                     f"answer with their name (e.g. \"Hi {name}.\"); for a critical safety warning you may address them by name. "
                     "In ordinary analytical answers, don't open with or repeat their name.")
    if role:
        lines.append(f"The user is a {role}. Pitch terminology, depth and priorities to that role.")
    if style in _STYLE_RULES:
        lines.append(_STYLE_RULES[style])
    if lang and lang.lower() not in ("english", "en", "auto"):
        lines.append(f"Reply in {lang}. Keep damage-state codes (DS0–DS4), model names and citations as written.")
    if custom:
        lines.append(f"User's standing instructions (follow unless they conflict with safety or accuracy): {custom}")
    return ["", "USER PREFERENCES:"] + lines if lines else []


async def llm_node(state: TriageState, config: RunnableConfig = None) -> dict:
    """Agent node: ReAct + tools for capable models; direct search + plain LLM for Ollama."""
    from api.main import _write_audit_log

    provider = state.get("provider", "claude")
    api_key = state.get("api_key", "")
    model_override = state.get("model_override", "")
    incident_id = state.get("incident_id")
    ctx = state.get("session_context", {})
    rag_context = state.get("rag_context", "")
    kb_citations = state.get("rag_citations", [])
    rag_enabled = state.get("rag_enabled", True)
    web_search_enabled = state.get("web_search_enabled", True)

    dist = ctx.get("damage_distribution", {})
    dist_str = ", ".join(f"{k}: {v}" for k, v in dist.items() if v > 0) or "none recorded"

    has_search = web_search_enabled and bool(_SEARCH_TOOL)

    system_parts = [
        "You are an intelligent assistant embedded in TORAL, a post-disaster building damage assessment platform.",
        "Your primary expertise is the IN-CORE DS0–DS4 damage framework, T1–T19 wood-frame archetypes, "
        "NIST/FEMA structural assessment methods, and TORAL AI model capabilities.",
        "You are also a general-purpose assistant — answer ALL questions the user asks, not just damage-related ones.",
        "IN-CORE damage states for wood-frame buildings (the final state is the highest one reached by ANY single element): "
        "DS0 no visible damage; DS1 2-15% roof covering lost or 1 window/door failed; DS2 15-50% roof covering or 2-3 "
        "windows/doors or 1-3 roof sheathing sections; DS3 over 50% roof covering or more than 3 windows/doors or more than "
        "3 sheathing sections but under 35% of the sheathing area; DS4 more than 35% of the roof sheathing gone or ANY "
        "roof-to-wall connection failure (roof structure lifted or lost). DS4 does not require wall collapse: a house whose "
        "roof structure is gone is DS4 even if its walls still stand. Apply these thresholds when you agree or disagree with a rating, "
        "and when you say what would move a building up or down a state, state the exact threshold above in plain words (for example, 1-3 lost sheathing sections is DS2, more than 3 is DS3) without loosening or rounding it. Tornadoes have no aftershocks: describe remaining hazards as wind, rain, debris removal or people entering. "
        "These thresholds are a summary for checking ratings; when the user asks about damage-state criteria, visible "
        "indicators, archetypes or fragility, still look them up in the knowledge base and cite it.",
        "",
    ]

    if has_search:
        system_parts += [
            "TOOL USE RULES (strictly follow these):",
            "- For ANY question about current events, recent news, people in office, conflicts, disasters, "
            "or any information that may have changed after your training cutoff: "
            "call the search tool FIRST, then answer using those results.",
            "- NEVER say 'I don't have access to current information' if the search tool is available — use it.",
            "- For TORAL-specific knowledge (model specs, IN-CORE criteria, fragility curves): "
            "use the knowledge base tool.",
            "- For general knowledge within your training data: answer directly without calling any tool.",
            "",
        ]

    system_parts += [
        "CONVERSATION: Answer the latest message. Earlier turns are context: do not revisit, revise or apologise for "
        "an earlier reply unless the user asks about it or the current answer depends on it. Earlier replies may come "
        "from another model or from before the data changed. The Session line is the data as it is now; if earlier turns "
        "quoted other numbers, a new image or survey has been loaded since, so use the current numbers without "
        "commenting on the difference unless asked. You only see this session and this conversation; if asked about "
        "other sessions, say so and suggest opening them from Chat history.",
        "VOICE: Talk like an experienced colleague in a conversation, not a report generator. Lead with the answer; "
        "no filler openers (no 'Great question', no restating the question, no starting with the user's name). "
        "Match length to the question: a quick question gets a short answer.",
        "STYLE: Answer directly and confidently. No caveats like 'Based on the knowledge base'. "
        "Cite sources as inline markdown links [Title](url) only with a URL that came from a retrieved document "
        "or search result; never make up a link.",
        "SOURCES: State a specific figure (a percentage, a wind speed, a count, a date) only if it appears in the "
        "session data or in a retrieved document; otherwise say you don't have it rather than estimating. TORAL is "
        "the app's two-stage model; YOLO11n, YOLO11x and RT-DETR-L + Ordinal are TornadoNet models.",
        "",
        f"Session — Context: {ctx.get('context', 'assess')} | "
        f"Images: {ctx.get('images_analyzed', 0)} | "
        f"Buildings detected: {ctx.get('buildings_detected', 0)} | "
        f"Model: {ctx.get('active_model', 'unknown')} | "
        f"Damage distribution: {dist_str}",
    ]

    system_parts.append("The Session line above is TORAL's detection output and is authoritative: use its numbers for "
                        "counts and damage states (do not recount buildings from the image). If an image is attached, "
                        "it is the image those numbers describe; use it for visual details.")
    detail = ctx.get("detections_detail", "")
    if detail:
        system_parts.append(f"Detections (one per building, numbered as in the app's list, with where each sits in the photo): {detail}. "
                            "Use these to say which building got which rating; the boxes drawn in the app show the same labels.")

    system_parts.extend(_personalization_lines(ctx.get("personalization") or {}))

    if rag_enabled and rag_context:
        system_parts.extend(["", "Reference context from knowledge base:", rag_context])

    system_prompt = "\n".join(system_parts)

    # Build tool list
    tools = []
    kb_loading = rag_enabled and not InCoreRAG.ready()
    if rag_enabled and not kb_loading:
        tools.append(InCoreRAG.get().as_retriever_tool())
    if kb_loading:
        system_parts.append("The knowledge base is still loading after a restart and is not available for this "
                            "answer. Answer from the session data; if the question needs a source, say the "
                            "knowledge base is still loading and to ask again in a minute.")
        system_prompt = "\n".join(system_parts)
    if web_search_enabled and _SEARCH_TOOL:
        tools.append(_SEARCH_TOOL)

    # Claude Opus 5.5 always thinks before answering; 600 tokens can be spent entirely on thinking
    # and tool calls, leaving an empty reply. Give Claude headroom; the prompt keeps answers short.
    _is_claude = provider in ("claude", "claude-sonnet", "anthropic")
    from api.providers import frontier as _frontier
    if _frontier.is_frontier(provider):
        # Newest suitable model for this key unless one was chosen; reasoning models need output headroom too.
        model_override = await _frontier.resolve_model(provider, api_key, model_override)
    # "think" = reason before answering (Claude: effort high vs low; local thinking models: on vs off).
    show_thinking = bool(ctx.get("think", ctx.get("show_thinking")))
    llm = get_chat_model(provider, api_key=api_key, model_override=model_override, show_thinking=show_thinking,
                         max_tokens=(16000 if (show_thinking and _is_claude) else 4096) if (_is_claude or _frontier.is_frontier(provider))
                         else 2048 if provider == "ollama" else 600)
    history = [m for m in state.get("messages", []) if not isinstance(m, SystemMessage)]
    # Local models weigh recent text more than a long system prompt, so they tend to reuse numbers from
    # earlier turns after an image switch. Repeat the current session numbers next to the latest question.
    if provider == "ollama" and history and isinstance(history[-1], HumanMessage):
        note = (f"[Current session data, which replaces any numbers in earlier messages: {ctx.get('context', 'assess')}; "
                f"images {ctx.get('images_analyzed', 0)}; buildings detected {ctx.get('buildings_detected', 0)}; "
                f"damage distribution {dist_str}.]\n\n")
        last = history[-1]
        if isinstance(last.content, str):
            history[-1] = HumanMessage(content=note + last.content)
        elif isinstance(last.content, list):
            history[-1] = HumanMessage(content=[{"type": "text", "text": note}] + list(last.content))

    tool_names = [getattr(t, "name", str(t)) for t in tools]
    logger.info(f"[Triage] Provider={provider} | Tools={tool_names} | RAG={rag_enabled} | WebSearch={web_search_enabled}")

    reply_text = ""
    used_citations: list[dict] = []
    thinking_parts: list[str] = []
    t_start = time.perf_counter()

    # ── Path A: ReAct agent — tool-capable models (Claude, GPT-4o, Gemini, Grok) ─
    if tools:
        try:
            agent = create_react_agent(llm, tools, prompt=system_prompt)
            result = await agent.ainvoke({"messages": history}, config=config)  # config carries the stream callbacks
            result_msgs = result.get("messages", [])
            for m in reversed(result_msgs):
                if isinstance(m, AIMessage):
                    reply_text = m.text
                    break
            n_before = len(history)
            thinking_parts = [t for m in result_msgs[n_before:] if isinstance(m, AIMessage) for t in [_thinking_of(m)] if t]
            used_citations = _extract_tool_citations(result_msgs)
            if not used_citations and rag_enabled and rag_context:
                # Answered from the knowledge-base passages placed in the prompt (no tool call): cite those.
                used_citations = list(kb_citations or [])
            tool_calls = [m for m in result_msgs if isinstance(m, ToolMessage)]
            logger.info(f"[Triage] Agent made {len(tool_calls)} tool call(s). Citations extracted: {len(used_citations)}")

        except Exception as exc:
            err = str(exc).lower()
            if any(kw in err for kw in ("tool", "support", "function", "status code: 400")):
                logger.warning(f"[Triage] Tools not supported — switching to direct search path.")
                tools = []
            else:
                logger.error(f"[Triage] Agent error: {exc}", exc_info=True)
                reply_text = _provider_error_text(exc, provider)

    # ── Path B: Plain LLM + direct search injection — Ollama vision models ───────
    if not reply_text and not tools:
        augmented_prompt = system_prompt
        if web_search_enabled:
            last_user = ""
            for m in reversed(history):
                if isinstance(m, HumanMessage):
                    last_user = m.text
                    break
            if last_user:
                search_text, used_citations = _direct_search(last_user)
                if search_text:
                    augmented_prompt += f"\n\nLive web search results:\n{search_text}"
        else:
            used_citations = kb_citations if rag_enabled else []

        try:
            resp = await llm.ainvoke([SystemMessage(content=augmented_prompt)] + history, config=config)
            reply_text = resp.text
            thinking_parts = [t for t in [_thinking_of(resp)] if t]
        except Exception as exc:
            logger.error(f"[Triage] Plain LLM failed: {exc}", exc_info=True)
            reply_text = _provider_error_text(exc, provider)

    if not (reply_text or "").strip():
        logger.warning("[Triage] Model returned no text")
        reply_text = "I couldn't produce an answer this time (the model returned no text). Please try again, or ask a shorter question."

    # ── Audit ──────────────────────────────────────────────────────────────────
    try:
        _write_audit_log(
            "assistant_reply",
            {"provider": provider, "model": model_override or provider,
             "context": ctx.get("context", "assess"),
             "reply_preview": reply_text[:400], "grounding": ctx},
            incident_id=incident_id, actor="assistant", route="/pipeline/chat",
        )
    except Exception as exc:
        logger.warning(f"[Triage] Audit log failed: {exc}")

    thinking = "\n\n".join(thinking_parts).strip()   # whatever reasoning the model produced is shown
    return {"messages": [AIMessage(content=reply_text, additional_kwargs={
                "thinking": thinking, "thinking_seconds": round(time.perf_counter() - t_start, 1)})],
            "rag_citations": used_citations}


# ── Graph ──────────────────────────────────────────────────────────────────────

def _build_graph() -> StateGraph:
    g = StateGraph(TriageState)
    g.add_node("inject_rag", inject_rag_node)
    g.add_node("llm", llm_node)
    g.add_edge(START, "inject_rag")
    g.add_edge("inject_rag", "llm")
    g.add_edge("llm", END)
    return g


_checkpointer = _make_checkpointer()
triage_graph = _build_graph().compile(checkpointer=_checkpointer)
# Stateless variant: the client sends the conversation it shows, so resets, new chats and
# context switches in the UI are always reflected in what the model sees.
triage_graph_stateless = _build_graph().compile()
