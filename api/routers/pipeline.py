"""Pipeline router — additive endpoints for LangChain + LangGraph features.

POST /pipeline/assess  — full detect → assess (parallel) → report pipeline
POST /pipeline/chat    — stateful triage assistant with RAG, citations, web search
"""

import base64
import json
import logging
from typing import Optional

from fastapi import APIRouter, File, Form, Header, Query, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from api import guard
from langchain_core.messages import AIMessage, HumanMessage

# Import graphs at module level so they compile once on startup, not on first request
from api.graphs.assessment_graph import assessment_graph, AssessmentState
from api.graphs.triage_graph import triage_graph, triage_graph_stateless, TriageState

router = APIRouter()
logger = logging.getLogger(__name__)

# ── /pipeline/assess ───────────────────────────────────────────────────────────

@router.post("/assess", tags=["Pipeline"])
async def pipeline_assess(
    file: UploadFile = File(..., description="Street-view image (JPG/PNG)"),
    model_id: str = Query(default="rtdetr-ord", description="TornadoNet model ID"),
    conf: float = Query(default=0.25, ge=0.01, le=0.99, description="Confidence threshold"),
    provider: str = Query(default="claude", description="LLM provider key"),
    api_key: str = Form(default="", description="Provider API key (falls back to env var)"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
) -> JSONResponse:
    """Full detect → parallel per-building VLM assess → aggregate → NIST report pipeline.

    Returns: TornadoNet detections + structured BuildingAssessment list + report text.
    Existing /predict and /vlm routes are unchanged.
    """
    guard.check_ai_access(provider, api_key, authorization)
    # Validate content type
    ct = (file.content_type or "").lower()
    if not any(t in ct for t in ("jpeg", "jpg", "png", "image")):
        return JSONResponse(status_code=400, content={"error": "Image file required (JPEG or PNG)."})

    raw = await file.read()
    image_b64 = base64.standard_b64encode(raw).decode()
    media_type = file.content_type or "image/jpeg"

    initial_state: AssessmentState = {
        "image_b64": image_b64,
        "image_media_type": media_type,
        "model_id": model_id,
        "conf_threshold": conf,
        "provider": provider,
        "api_key": api_key,
        "detections": [],
        "damage_distribution": {},
        "annotated_image_b64": "",
        "original_image_b64": "",
        "inference_ms": 0.0,
        "model_label": "",
        "building_assessments": [],
        "report": "",
    }

    try:
        final_state = await assessment_graph.ainvoke(initial_state)
    except Exception as exc:
        logger.error(f"[/pipeline/assess] Graph failed: {exc}", exc_info=True)
        return JSONResponse(status_code=500, content={"error": str(exc)})

    # Serialize BuildingAssessment Pydantic objects
    assessments_json = []
    for a in final_state.get("building_assessments", []):
        try:
            assessments_json.append(a.model_dump() if hasattr(a, "model_dump") else dict(a))
        except Exception:
            assessments_json.append(str(a))

    return JSONResponse(content={
        "detections": final_state.get("detections", []),
        "detection_count": len(final_state.get("detections", [])),
        "damage_distribution": final_state.get("damage_distribution", {}),
        "annotated_image_b64": final_state.get("annotated_image_b64", ""),
        "inference_ms": final_state.get("inference_ms", 0),
        "model_id": model_id,
        "model_label": final_state.get("model_label", ""),
        "building_assessments": assessments_json,
        "report": final_state.get("report", ""),
    })


# ── /pipeline/chat ─────────────────────────────────────────────────────────────

@router.post("/chat", tags=["Pipeline"])
async def pipeline_chat(
    payload: str = Form(..., description="JSON string — same schema as /chat"),
    provider: str = Query(default="claude"),
    api_key: str = Query(default=""),
    api_key_body: str = Form(default="", alias="api_key"),
    file: Optional[UploadFile] = File(default=None),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
) -> JSONResponse:
    """Stateful triage assistant with LangGraph MemorySaver + RAG + web search + citations.

    Accepts the identical FormData contract as /chat.
    Response is a superset of /chat: adds `citations` field.
    """
    try:
        data = json.loads(payload)
    except Exception:
        return JSONResponse(status_code=400, content={"error": "Invalid JSON in payload field."})

    resolved_key = api_key_body or api_key
    guard.check_ai_access(provider, resolved_key, authorization)
    incident_id = data.get("incident_id") or "default"

    # Only pass the NEWEST user message — checkpointer holds full thread history.
    # Sending all messages would duplicate them on top of what the checkpointer restores.
    raw_messages = data.get("messages", [])
    last_user = next((m for m in reversed(raw_messages) if m.get("role") == "user"), None)
    if not last_user:
        return JSONResponse(status_code=400, content={"error": "No user message in payload."})

    content = last_user.get("content", "")
    as_text = lambda c: c if isinstance(c, str) else str(c)
    if file:
        file_bytes = await file.read()
        b64 = base64.standard_b64encode(file_bytes).decode()
        media_type = file.content_type or "image/jpeg"
        newest = HumanMessage(content=[
            {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{b64}"}},
            {"type": "text", "text": as_text(content)},
        ])
    else:
        newest = HumanMessage(content=as_text(content))

    # history="client": the conversation shown in the UI is the whole history (last 30 turns).
    stateless = data.get("history") == "client"
    if stateless:
        idx = max(i for i, m in enumerate(raw_messages) if m is last_user)
        prior = []
        for m in raw_messages[:idx][-30:]:
            text = as_text(m.get("content", "")).strip()
            if not text:
                continue
            prior.append(AIMessage(content=text) if m.get("role") == "assistant" else HumanMessage(content=text))
        lc_messages = prior + [newest]
    else:
        lc_messages = [newest]

    _aliases = {"gpt": "gpt4o", "openai": "gpt4o", "gpt-4o": "gpt4o", "claude-sonnet": "claude"}
    norm_provider = _aliases.get(provider.lower(), provider.lower())

    rag_enabled = data.get("rag_enabled", True)
    web_search_enabled = data.get("web_search_enabled", True)

    # Resolve specific model name for Ollama (frontend sends e.g. "llama3.1" or "ollama:llama3.1")
    raw_model = data.get("model", "")
    # Ollama: the local model name. OpenAI / Gemini / xAI: the model chosen in Settings (blank = newest suitable).
    STALE = {"gpt-4o", "gemini-1.5-pro", "grok-2-latest"}
    if norm_provider == "ollama":
        model_override = raw_model.removeprefix("ollama:")
    elif norm_provider in ("gpt4o", "gemini", "grok") and raw_model not in STALE:
        model_override = raw_model
    else:
        model_override = ""

    session_context = {
        "context": data.get("context", "assess"),
        "images_analyzed": data.get("images_analyzed", 0),
        "buildings_detected": data.get("buildings_detected", 0),
        "active_model": data.get("active_model", ""),
        "damage_distribution": data.get("damage_distribution", {}),
        "detections_detail": _build_detections_detail(data.get("results", []), data.get("image_size")),
        "personalization": data.get("personalization") if isinstance(data.get("personalization"), dict) else {},
        "think": bool(data.get("think", data.get("show_thinking"))),
    }

    initial_state: TriageState = {
        "messages": lc_messages,
        "incident_id": incident_id,
        "session_context": session_context,
        "provider": norm_provider,
        "api_key": resolved_key,
        "model_override": model_override,
        "rag_enabled": rag_enabled,
        "web_search_enabled": web_search_enabled,
        "rag_context": "",
        "rag_citations": [],
    }

    # Thread per model per incident — includes model_override so llava vs qwen3.5 are separate
    model_slug = model_override.replace(":", "-").replace(".", "_") if model_override else ""
    thread_id = f"{incident_id}__{norm_provider}__{model_slug}" if model_slug else f"{incident_id}__{norm_provider}"
    config = {"configurable": {"thread_id": thread_id}}

    if stateless and data.get("stream"):
        # Stream reasoning, tool status and the answer as they are produced (one JSON object per line).
        return StreamingResponse(_stream_chat(initial_state, session_context, incident_id),
                                 media_type="application/x-ndjson", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    try:
        if stateless:
            final_state = await triage_graph_stateless.ainvoke(initial_state)
        else:
            final_state = await triage_graph.ainvoke(initial_state, config=config)
    except Exception as exc:
        logger.error(f"[/pipeline/chat] Graph failed: {exc}", exc_info=True)
        return JSONResponse(status_code=500, content={"error": str(exc)})

    reply_text, thinking, thinking_seconds = "", "", None
    for m in reversed(final_state.get("messages", [])):
        if isinstance(m, AIMessage):
            reply_text = m.text
            thinking = (m.additional_kwargs or {}).get("thinking", "")
            thinking_seconds = (m.additional_kwargs or {}).get("thinking_seconds")
            break

    citations = final_state.get("rag_citations", [])

    return JSONResponse(content={
        "content": [{"text": reply_text}],
        "thinking": thinking,
        "thinking_seconds": thinking_seconds,
        "citations": citations,
        "evidence": {
            "incident_id": incident_id,
            "context": session_context.get("context"),
            "grounding": "langgraph_rag_session",
            "images_analyzed": session_context.get("images_analyzed"),
            "buildings_detected": session_context.get("buildings_detected"),
            "active_model": session_context.get("active_model"),
            "damage_distribution": session_context.get("damage_distribution"),
        },
    })


def _tool_status(name: str) -> str:
    n = (name or "").lower()
    if "knowledge" in n or "incore" in n:
        return "Searching the knowledge base"
    if "search" in n or "tavily" in n or "duckduckgo" in n:
        return "Searching the web"
    return "Using a tool"


async def _stream_chat(initial_state: dict, session_context: dict, incident_id: str):
    """NDJSON events: {"type": "thinking" | "text", "delta"}, {"type": "status", "text"}, then one
    {"type": "done", ...} carrying the final reply (the client replaces what it streamed with it)."""
    def line(obj) -> bytes:
        return (json.dumps(obj) + "\n").encode("utf-8")
    show_thinking = True   # reasoning the model produces is always streamed; "think" decides whether it reasons
    final = None
    try:
        async for ev in triage_graph_stateless.astream_events(initial_state, version="v2"):
            kind = ev.get("event")
            if kind == "on_chat_model_stream":
                ch = ev["data"].get("chunk")
                if ch is None:
                    continue
                content = ch.content
                if isinstance(content, str):
                    if content:
                        yield line({"type": "text", "delta": content})
                else:
                    for b in content or []:
                        if not isinstance(b, dict):
                            continue
                        if b.get("type") == "thinking" and b.get("thinking") and show_thinking:
                            yield line({"type": "thinking", "delta": b["thinking"]})
                        elif b.get("type") == "text" and b.get("text"):
                            yield line({"type": "text", "delta": b["text"]})
                rc = (getattr(ch, "additional_kwargs", None) or {}).get("reasoning_content")
                if rc and show_thinking:
                    yield line({"type": "thinking", "delta": rc})
            elif kind == "on_tool_start":
                yield line({"type": "status", "text": _tool_status(ev.get("name", ""))})
            elif kind == "on_chain_end" and not ev.get("parent_ids"):
                final = ev["data"].get("output")
    except Exception as exc:
        logger.error(f"[/pipeline/chat stream] {exc}", exc_info=True)
        yield line({"type": "error", "text": "The assistant stopped unexpectedly. Please try again."})
        return
    reply_text, thinking, thinking_seconds = "", "", None
    for m in reversed((final or {}).get("messages", [])):
        if isinstance(m, AIMessage):
            reply_text = m.text
            thinking = (m.additional_kwargs or {}).get("thinking", "")
            thinking_seconds = (m.additional_kwargs or {}).get("thinking_seconds")
            break
    yield line({"type": "done", "content": [{"text": reply_text}], "thinking": thinking,
                "thinking_seconds": thinking_seconds, "citations": (final or {}).get("rag_citations", []),
                "evidence": {"incident_id": incident_id, "context": session_context.get("context"),
                             "grounding": "langgraph_rag_session"}})


# ── Helpers ────────────────────────────────────────────────────────────────────

def _build_detections_detail(results: list, image_size=None) -> str:
    """One line per building, numbered as in the app's detection list. With boxes and the image size,
    each line also says where the building sits in the photo, so the model can tie ratings to buildings."""
    if not results:
        return ""
    W, H = (image_size or [0, 0])[:2] if isinstance(image_size, (list, tuple)) else (0, 0)
    cols = ["far left", "left", "centre", "right", "far right"]
    parts = []
    for i, r in enumerate(results[:60], 1):
        ds = r.get("ds_id", r.get("ds", "?"))
        conf = r.get("confidence", r.get("conf", 0))
        conf_str = f"{conf:.0%}" if isinstance(conf, (int, float)) else str(conf)
        where = ""
        b = r.get("bbox")
        if W and H and isinstance(b, (list, tuple)) and len(b) == 4:
            x1, y1, x2, y2 = [float(v) for v in b]
            cx = (x1 + x2) / 2 / W
            where = f", {cols[min(4, max(0, int(cx * 5)))]} of the photo (box spans {x1 / W:.0%} to {x2 / W:.0%} of the width)"
        if not where and r.get("frame"):
            # Survey: say which frame (and where on the map) the building is in.
            loc = f" at {r['lat']:.4f}, {r['lon']:.4f}" if isinstance(r.get("lat"), (int, float)) and isinstance(r.get("lon"), (int, float)) else ""
            where = f", in {r['frame']}{loc}"
        parts.append(f"Building {i}: {ds} at {conf_str} confidence{where}")
    return "; ".join(parts)
