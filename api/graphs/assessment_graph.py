"""LangGraph multi-building assessment pipeline.

Flow: START → detect → [Send fan-out per building] → assess_building (parallel) → aggregate → generate_report → END

Exposes: `assessment_graph` (compiled)
Invoke with: await assessment_graph.ainvoke(initial_state)
"""

import base64
import logging
import operator
from collections import Counter
from typing import Annotated, Optional

import numpy as np
from langchain_core.messages import HumanMessage
from langgraph.graph import StateGraph, START, END
from langgraph.types import Send
from typing_extensions import TypedDict

from api.providers.llm_factory import get_chat_model, get_multimodal_model
from api.schemas.damage import BuildingAssessment

logger = logging.getLogger(__name__)


# ── State ──────────────────────────────────────────────────────────────────────

class AssessmentState(TypedDict):
    # Inputs
    image_b64: str
    image_media_type: str
    model_id: str
    conf_threshold: float
    provider: str
    api_key: str
    # Inference outputs (filled by detect_node)
    detections: list[dict]
    damage_distribution: dict
    annotated_image_b64: str
    original_image_b64: str
    inference_ms: float
    model_label: str
    # Accumulated per-building results — operator.add merges parallel Send outputs
    building_assessments: Annotated[list[BuildingAssessment], operator.add]
    # Statistical summary (filled by aggregate_node)
    summary_statistics: dict
    # Final NIST narrative
    report: str


class PerBuildingState(TypedDict):
    """State passed to each parallel assess_building invocation via Send."""
    image_b64: str
    image_media_type: str
    detection: dict
    building_index: int
    total_buildings: int
    provider: str
    api_key: str


# ── Nodes ──────────────────────────────────────────────────────────────────────

def detect_node(state: AssessmentState) -> dict:
    """Decode image bytes and run TornadoNet inference (sync, CPU-bound)."""
    import cv2
    from api.main import run_inference

    img_bytes = base64.b64decode(state["image_b64"])
    img_array = np.frombuffer(img_bytes, dtype=np.uint8)
    img_bgr = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
    if img_bgr is None:
        raise ValueError("Could not decode image — invalid format or corrupt bytes.")

    result = run_inference(state["model_id"], img_bgr, conf_threshold=state["conf_threshold"])
    return {
        "detections": result["detections"],
        "damage_distribution": result["damage_distribution"],
        "annotated_image_b64": result["annotated_image_b64"],
        "original_image_b64": result["original_image_b64"],
        "inference_ms": result["inference_ms"],
        "model_label": result["model_label"],
        "building_assessments": [],
    }


def assess_building_node(state: PerBuildingState) -> dict:
    """Ask the VLM to assess a single detected building using structured output."""
    det = state["detection"]
    idx = state["building_index"]
    total = state["total_buildings"]
    media_type = state.get("image_media_type") or "image/jpeg"

    prompt = (
        f"You are an expert structural engineer conducting a post-tornado damage assessment.\n"
        f"This image shows {total} building(s). Focus ONLY on building #{idx} "
        f"(detected at bounding box {det['bbox_xyxy']}, AI model predicted {det['ds_id']}).\n\n"
        f"Apply the IN-CORE T1–T5 decision matrix and the rightmost-column rule to assign DS0–DS4 "
        f"for roofCovering, windowDoor, roofSheathing, and roofWall. "
        f"Return ONLY the structured BuildingAssessment — no extra text."
    )

    llm = get_multimodal_model(state["provider"], api_key=state["api_key"])
    # Claude rejects forced tool_choice, so use native structured outputs for it.
    _method = "json_schema" if state["provider"] in ("claude", "claude-sonnet", "anthropic") else "function_calling"
    structured_llm = llm.with_structured_output(BuildingAssessment, method=_method)

    msg = HumanMessage(content=[
        {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{state['image_b64']}"}},
        {"type": "text", "text": prompt},
    ])

    try:
        result: BuildingAssessment = structured_llm.invoke([msg])
        result = result.model_copy(update={"building": idx})
    except Exception as exc:
        logger.warning(f"[assess_building #{idx}] Structured output failed ({exc}). Using fallback.")
        from api.schemas.damage import ElementAssessment
        result = BuildingAssessment(
            building=idx,
            location_description="unknown",
            color="unknown",
            stories=1,
            structure_type="wood-frame residential",
            plan_type="unknown",
            roof_type="unknown",
            roofCovering=ElementAssessment(obs="assessment failed", ds=det["ds_id"]),
            windowDoor=ElementAssessment(obs="assessment failed", ds="DS0"),
            roofSheathing=ElementAssessment(obs="assessment failed", ds="DS0"),
            roofWall=ElementAssessment(obs="assessment failed", ds="DS0"),
            overall=det["ds_id"],
            confidence_pct=0,
            rationale="Automated assessment failed; using model detection as fallback.",
        )

    return {"building_assessments": [result]}


_DS_RANK = {"DS0": 0, "DS1": 1, "DS2": 2, "DS3": 3, "DS4": 4}
_ELEMENTS = ("roofCovering", "windowDoor", "roofSheathing", "roofWall")


def _controlling_element(a: BuildingAssessment) -> str:
    """Return the element name whose DS matches the overall DS (rightmost-column rule)."""
    overall_rank = _DS_RANK.get(a.overall, 0)
    for el in _ELEMENTS:
        elem = getattr(a, el, None)
        if elem and _DS_RANK.get(elem.ds, 0) == overall_rank:
            return el
    return _ELEMENTS[0]


def aggregate_node(state: AssessmentState) -> dict:
    """Recompute damage_distribution and compute statistical summary from assessments."""
    assessments = state.get("building_assessments", [])
    dist = {f"DS{i}": 0 for i in range(5)}
    for a in assessments:
        key = a.overall if isinstance(a, BuildingAssessment) else a.get("overall", "DS0")
        if key in dist:
            dist[key] += 1

    stats: dict = {}
    typed = [a for a in assessments if isinstance(a, BuildingAssessment)]
    if typed:
        ranks = [_DS_RANK.get(a.overall, 0) for a in typed]
        stats["mean_ds_numeric"]   = round(sum(ranks) / len(ranks), 2)
        stats["pct_ds3_plus"]      = round(sum(1 for r in ranks if r >= 3) / len(ranks), 4)
        stats["mean_confidence_pct"] = round(sum(a.confidence_pct for a in typed) / len(typed), 1)
        ctrl_counts = Counter(_controlling_element(a) for a in typed)
        ctrl_el, ctrl_n = ctrl_counts.most_common(1)[0]
        stats["controlling_element"]       = ctrl_el
        stats["controlling_element_count"] = ctrl_n
        stats["n_buildings"]               = len(typed)
        stats["ds_distribution"]           = dist

    return {"damage_distribution": dist, "summary_statistics": stats}


def generate_report_node(state: AssessmentState) -> dict:
    """Generate a NIST-style damage narrative from the aggregated assessments."""
    assessments = state.get("building_assessments", [])
    dist        = state.get("damage_distribution", {})
    stats       = state.get("summary_statistics", {})
    model_label = state.get("model_label", "TornadoNet")

    if not assessments:
        return {"report": "No buildings detected in this image."}

    lines = []
    for a in assessments:
        if isinstance(a, BuildingAssessment):
            ctrl = _controlling_element(a)
            lines.append(
                f"Building {a.building} ({a.structure_type}, {a.roof_type} roof): "
                f"Overall {a.overall} (conf {a.confidence_pct}%) — "
                f"controlling element: {ctrl} — {a.rationale}"
            )

    dist_str = ", ".join(f"{k}: {v}" for k, v in dist.items() if v > 0)

    stat_lines = []
    if stats:
        stat_lines.append(f"Mean DS (numeric): {stats.get('mean_ds_numeric', 'N/A')} / 4.0")
        stat_lines.append(f"Buildings requiring intervention (DS3+): {stats.get('pct_ds3_plus', 0):.0%}")
        stat_lines.append(
            f"Controlling element: {stats.get('controlling_element', 'unknown')} "
            f"({stats.get('controlling_element_count', '?')}/{stats.get('n_buildings', '?')} buildings)"
        )
        stat_lines.append(f"Mean assessment confidence: {stats.get('mean_confidence_pct', 'N/A'):.0f}%")

    prompt = (
        "You are a NIST structural engineer writing a post-tornado damage assessment narrative.\n"
        "Write a concise technical paragraph (4–6 sentences) suitable for a NIST/FEMA report.\n"
        "Reference IN-CORE damage states, name the controlling element for the highest DS buildings, "
        "and include a recommended action for any DS3–DS4 findings.\n\n"
        f"Detection model: {model_label}\n"
        f"Damage distribution: {dist_str}\n"
        + (("\nStatistical summary:\n" + "\n".join(f"  - {s}" for s in stat_lines) + "\n") if stat_lines else "")
        + f"\nPer-building assessments:\n" + "\n".join(lines)
    )

    llm = get_chat_model(state["provider"], api_key=state["api_key"], max_tokens=700)
    try:
        response = llm.invoke(prompt)
        report = response.text if hasattr(response, "text") else str(response)  # .text skips thinking blocks
    except Exception as exc:
        logger.warning(f"[generate_report] LLM call failed: {exc}")
        report = f"Damage summary: {dist_str}. {len(assessments)} buildings assessed."

    return {"report": report}


# ── Fan-out edge function (Send API) ──────────────────────────────────────────

def _fan_out(state: AssessmentState) -> list[Send]:
    """Conditional edge: dispatch one assess_building task per detection in parallel.
    Falls through to aggregate directly if no detections."""
    detections = state.get("detections", [])
    if not detections:
        return [Send("aggregate", state)]
    return [
        Send("assess_building", {
            "image_b64": state["image_b64"],
            "image_media_type": state["image_media_type"],
            "detection": det,
            "building_index": i + 1,
            "total_buildings": len(detections),
            "provider": state["provider"],
            "api_key": state["api_key"],
        })
        for i, det in enumerate(detections)
    ]


# ── Graph assembly ─────────────────────────────────────────────────────────────

def _build_graph() -> StateGraph:
    g = StateGraph(AssessmentState)
    g.add_node("detect", detect_node)
    g.add_node("assess_building", assess_building_node)
    g.add_node("aggregate", aggregate_node)
    g.add_node("generate_report", generate_report_node)

    g.add_edge(START, "detect")
    # _fan_out returns a list[Send] — LangGraph routes them to assess_building or aggregate
    g.add_conditional_edges("detect", _fan_out, ["assess_building", "aggregate"])
    g.add_edge("assess_building", "aggregate")
    g.add_edge("aggregate", "generate_report")
    g.add_edge("generate_report", END)
    return g


assessment_graph = _build_graph().compile()
