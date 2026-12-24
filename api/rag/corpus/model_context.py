"""TORAL and TornadoNet: what the models are and how well they work. Every figure here comes from the
TORAL paper, the TornadoNet paper (both also in the knowledge base as PDFs) or this app's own evaluation."""

SOURCE_META = {
    "source": "TORAL and TornadoNet papers (model summary)",
    "url": "https://github.com/crumeike/TORAL",
    "doc_type": "model_documentation",
    "year": 2026,
}

TEXT = """
TORAL and TornadoNet: model reference

Names. TornadoNet is the earlier benchmark (TornadoNet paper): single-stage detectors (RT-DETR, YOLOv8,
YOLO11) trained to find buildings and label their IN-CORE damage state, with and without ordinal
supervision inside the detector. TORAL is the later method (TORAL paper): a two-stage pipeline that keeps
a detector to find buildings and adds a separate damage grader. In this app, "TORAL" is the default model;
RT-DETR-L + Ordinal, YOLO11x and YOLO11n are the TornadoNet v1 checkpoints. YOLO11n and YOLO11x are
TornadoNet models, not TORAL models.

How TORAL works (TORAL paper). Stage 1: a detector (RT-DETR-L or YOLOv8l) finds each building. Stage 2: each
detected building is cropped and graded by a lightweight softmax head on frozen DINOv2 features, trained
with truncated Gaussian ordinal targets, and the grader's probabilities are fused with the detector's own
damage scores. The detector does not need retraining. In this app TORAL uses an RT-DETR-L detector and a
DINOv2-large grader with equal-weight fusion and argmax decoding. A building's confidence is the
detector's box confidence multiplied by the fused probability of the chosen damage state.

Why a separate grader (TORAL paper). The detectors find buildings well, about 90% building-level
mAP@0.5, but reach only about 43% mAP@0.5 per damage state. Grading, not localization, limits accuracy.

TORAL results (TORAL paper, test split of 1,364 labelled buildings).
- Mean absolute ordinal error (MAOE, average number of damage states off; lower is better) falls from
  0.60 to 0.56 for RT-DETR-L and from 0.70 to 0.58 for YOLOv8l, up to 17% lower.
- Ordinal Top-1 (share of buildings within one damage state of the truth) rises by 1.9 points (RT-DETR-L)
  and 4.9 points (YOLOv8l).
- Exact accuracy rises by 5.1 points for YOLOv8l (significant) and 1.7 points for RT-DETR-L (not
  significant).
- TORAL matches more labelled buildings: 1,289 against 1,148 for RT-DETR-L.
- Leave-one-town-out: with argmax decoding, TORAL has lower MAOE than a cross-entropy grader in all seven
  held-out towns.
- Speed: 54 ms per image (18.5 frames per second) with RT-DETR-L and 37 ms (26.7 frames per second) with
  YOLOv8l on one NVIDIA A100 GPU. Grading adds about 21 ms per image.

This app's own check (TORAL as run in the app, same 501-image test split).
- Found 1,284 of 1,364 labelled buildings (94.1%), exact damage state 54.4%, mean error 0.56 states.
- For comparison, the TornadoNet RT-DETR-L ordinal model in the app found 1,088 (79.8%), exact 55.5%,
  mean error 0.55.
- TORAL draws more boxes (2,189 against 1,210); 58.7% of TORAL's boxes and 89.9% of TornadoNet's fall on
  a labelled building. Unmatched boxes are false detections or buildings the labels left out.

TornadoNet benchmark (TornadoNet paper, A100 GPU).
- RT-DETR-L with ordinal supervision (psi = 0.5, K = 1): mAP@0.5 44.70%, Ordinal Top-1 91.15%, MAOE 0.56.
- YOLO11x: mAP@0.5 46.05%, Ordinal Top-1 85.20%, MAOE 0.76.
- YOLO11n: mAP@0.5 41.14%, Ordinal Top-1 84.79%, MAOE 0.77, 239 frames per second.
- YOLO models gave the highest detection accuracy and speed; RT-DETR models the best ordinal consistency.
Note: Ordinal Top-1 counts a prediction as correct if it is within one damage state; it is not exact
accuracy.

Confidence values. Model confidence is a ranking score, not a calibrated probability; neither paper
reports calibration thresholds. Use it to decide which buildings to verify first (lowest confidence
first) and verify DS3 and DS4 buildings on site regardless of confidence.

Vision-language models (TORAL paper). General-purpose vision-language models used without task training
barely beat always guessing the most common state. Qwen2.5-VL-72B with few-shot examples reached MAOE 1.007
against 1.099 for the majority guess, and a tenfold increase in model size changed MAOE by less than 0.03.
They also under-call damage: the 72B model labelled 835 of 1,364 test buildings undamaged when only 288
were. The app's AI element assessment (vision models) is therefore advisory; TORAL's ratings are primary.

Dataset (TORAL and TornadoNet papers). 3,333 street-view images with 8,890 labelled buildings from the
December 10–11, 2021 tornado outbreak, captured by a vehicle-mounted 360-degree GoPro system about three
weeks after the event as part of the NIST-funded Center of Excellence for Risk-Based Community Resilience
Planning field study. Split 70/15/15: 6,184 training, 1,342 validation and 1,364 test buildings. In the
test set DS1 is the largest class (402) and DS3 the smallest (163). Towns (building crops): Mayfield (5,474),
Dawson Springs (1,090), Monette (900), Samburg (713), Leachville (294), Bremen (224), Hartford (186). Most
buildings are IN-CORE archetypes T1–T5, residential wood-frame structures.

Limitations (TORAL paper). The images come from one tornado outbreak and show mainly wood-frame houses
(T1–T5); performance on masonry and reinforced-concrete buildings, other hazards and other regions has not
been tested. Speed was measured on an A100 GPU, not on vehicle-mounted edge hardware.
"""
