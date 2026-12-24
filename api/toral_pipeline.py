"""TORAL two-stage damage grading (arXiv:2603.11557), as in github.com/crumeike/TORAL.

Stage 1  RT-DETR-L (focal loss, paper detector) finds buildings and gives 5 sigmoid class scores per box.
         Box confidence uses the paper's "factor" rescoring: 1 - prod_c (1 - s_c).
Stage 2  Each box is cropped as a square window (1.1 x the longer side, resized to 224 px), embedded
         with frozen DINOv2 ViT-L/14 (CLS token + mean patch token, 2048-d), normalized with the
         grader's stored mean/std and graded by the TORAL head (softmax over DS0..DS4).
Fusion   Geometric mean of the detector's normalized scores and the grader distribution ("geo"),
         argmax decoding, confidence = box confidence x fused probability of the chosen state
         ("[product]"), i.e. the paper's chosen setting for argmax decoding.

Weights: crumeike/toral-checkpoints, folder toral/ (detectors/rtdetr-l_focal_seed42, graders/toral_argmax_seed0).
"""
from __future__ import annotations

import threading
import time

import cv2
import numpy as np
import torch
import torch.nn as nn
from PIL import Image

REPO = "crumeike/toral-checkpoints"
DETECTOR_FILE = "toral/detectors/rtdetr-l_focal_seed42/best.pt"
GRADER_FILE = "toral/graders/toral_argmax_seed0.pt"
BACKBONE = "facebook/dinov2-large"
IMGSZ = 896
NESTED_FRAC = 0.85   # drop a box when this share of it lies inside a more confident box
CONTEXT = 1.1
RANK_TO_MODEL = [4, 0, 1, 2, 3]   # model class index of DS0..DS4 (dataset order is DS1, DS2, DS3, DS4, DS0)
DS = [("DS0", "Undamaged", "#4a9e6b"), ("DS1", "Slight", "#e6b800"), ("DS2", "Moderate", "#e8883a"),
      ("DS3", "Extensive", "#d44e2a"), ("DS4", "Complete", "#8b1a1a")]


class Head(nn.Module):
    """TORAL grader head (tools/crop_ordinal.Head): LayerNorm -> Linear -> GELU -> Dropout -> Linear."""

    def __init__(self, d, out=5, hidden=512, p=0.2):
        super().__init__()
        self.net = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, hidden), nn.GELU(), nn.Dropout(p), nn.Linear(hidden, out))

    def forward(self, x):
        return self.net(x)


def _square_box(x1, y1, x2, y2):
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    half = max(CONTEXT * max(x2 - x1, y2 - y1), 16) / 2
    return cx - half, cy - half, cx + half, cy + half


def _crop(image: Image.Image, xyxy):
    # PIL pads outside the image with black, as in training.
    return image.crop(tuple(round(v) for v in _square_box(*xyxy))).resize((224, 224), Image.BICUBIC)


class ToralPipeline:
    _instance = None
    _lock = threading.Lock()

    @classmethod
    def get(cls, device: str):
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls(device)
            return cls._instance

    def __init__(self, device: str):
        from huggingface_hub import hf_hub_download
        from transformers import AutoImageProcessor, AutoModel
        from ultralytics import RTDETR
        from ultralytics.models.rtdetr.predict import RTDETRPredictor

        t0 = time.perf_counter()
        self.device = device
        self.detector = RTDETR(hf_hub_download(REPO, DETECTOR_FILE))

        raw_store = {}

        class RawPredictor(RTDETRPredictor):
            """Keeps the decoder's raw output (boxes + 5 sigmoid scores per query) for our own selection."""

            def postprocess(self, preds, img, orig_imgs, **kw):
                p = preds[0] if isinstance(preds, (list, tuple)) else preds
                raw_store["preds"] = p.detach().float().cpu()
                return super().postprocess(preds, img, orig_imgs, **kw)

        self._raw = raw_store
        self._predictor = RawPredictor

        ck = torch.load(hf_hub_download(REPO, GRADER_FILE), map_location="cpu", weights_only=False)
        if ck.get("loss") != "toral":
            raise RuntimeError(f"Unexpected grader loss {ck.get('loss')!r}")
        self.head = Head(ck["mean"].numel())
        self.head.load_state_dict(ck["state_dict"])
        self.head.eval().to(device)
        self.mean, self.std = ck["mean"].to(device), ck["std"].to(device)

        self.proc = AutoImageProcessor.from_pretrained(BACKBONE)
        self.backbone = AutoModel.from_pretrained(BACKBONE).eval().to(device)
        self.load_s = time.perf_counter() - t0

    @torch.no_grad()
    def _embed(self, crops):
        out = []
        for i in range(0, len(crops), 32):
            pix = self.proc(images=crops[i:i + 32], return_tensors="pt")["pixel_values"].to(self.device)
            h = self.backbone(pixel_values=pix).last_hidden_state.float()
            out.append(torch.cat([h[:, 0], h[:, 1:].mean(1)], 1))
        return torch.cat(out)

    @torch.no_grad()
    def predict(self, img_bgr: np.ndarray, conf_threshold: float = 0.25, suppress_nested: bool = True):
        H, W = img_bgr.shape[:2]
        t0 = time.perf_counter()
        self.detector.predict(img_bgr, imgsz=IMGSZ, conf=0.01, verbose=False, device=self.device,
                              predictor=self._predictor)
        t_det = time.perf_counter()
        p = self._raw["preds"][0]                                  # [queries, 4 + 5]
        boxes_n, scores = p[:, :4], p[:, 4:9]
        det_conf = 1 - (1 - scores).prod(1)                        # "factor" box confidence
        keep = det_conf >= conf_threshold
        boxes_n, scores, det_conf = boxes_n[keep], scores[keep], det_conf[keep]
        if len(det_conf) > 1:
            # RT-DETR can return near-identical queries for one building; keep the most confident
            # (class-agnostic NMS at IoU 0.5, as the app's other models use).
            from torchvision.ops import nms
            xy = torch.cat([boxes_n[:, :2] - boxes_n[:, 2:] / 2, boxes_n[:, :2] + boxes_n[:, 2:] / 2], 1)
            k = nms(xy, det_conf, 0.5)
            if suppress_nested and len(k) > 1:
                # A box lying almost entirely inside a more confident one is the same building
                # (e.g. one wing of a house); IoU misses these because the areas differ.
                b = xy[k]; area = ((b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])).clamp_min(1e-9)
                lt = torch.max(b[:, None, :2], b[None, :, :2]); rb = torch.min(b[:, None, 2:], b[None, :, 2:])
                inter = (rb - lt).clamp_min(0).prod(2)
                inside = inter / area[:, None]                       # share of box i covered by box j
                drop = torch.zeros(len(k), dtype=torch.bool)
                for i in range(1, len(k)):                           # k is sorted by confidence
                    drop[i] = bool(((inside[i, :i] >= NESTED_FRAC) & ~drop[:i]).any())
                k = k[~drop.to(k.device)]
            boxes_n, scores, det_conf = boxes_n[k], scores[k], det_conf[k]

        detections = []
        if len(det_conf):
            xyxy = torch.stack([boxes_n[:, 0] - boxes_n[:, 2] / 2, boxes_n[:, 1] - boxes_n[:, 3] / 2,
                                boxes_n[:, 0] + boxes_n[:, 2] / 2, boxes_n[:, 1] + boxes_n[:, 3] / 2], 1)
            xyxy[:, [0, 2]] = (xyxy[:, [0, 2]] * W).clamp(0, W)
            xyxy[:, [1, 3]] = (xyxy[:, [1, 3]] * H).clamp(0, H)

            image = Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB))
            emb = self._embed([_crop(image, b) for b in xyxy.tolist()])
            q_gr = self.head((emb - self.mean) / self.std).softmax(1).cpu()        # DS0..DS4
            q_det = scores[:, RANK_TO_MODEL]
            q_det = q_det / q_det.sum(1, keepdim=True).clamp_min(1e-9)
            q = (q_det * q_gr).clamp_min(1e-12).sqrt()
            q = q / q.sum(1, keepdim=True)
            rank = q.argmax(1)
            conf = det_conf * q.gather(1, rank[:, None]).squeeze(1)

            for i in range(len(rank)):
                r = int(rank[i]); x1, y1, x2, y2 = [round(float(v), 1) for v in xyxy[i]]
                ds_id, ds_name, color = DS[r]
                detections.append({
                    "class_idx": RANK_TO_MODEL[r],
                    "ds_rank": r,
                    "ds_id": ds_id, "ds_name": ds_name, "ds_color": color,
                    "confidence": round(float(conf[i]), 4),
                    "bbox_xyxy": [x1, y1, x2, y2],
                    "bbox_xywh": [x1, y1, round(x2 - x1, 1), round(y2 - y1, 1)],
                    "toral": {
                        "detector_ds": DS[int(q_det[i].argmax())][0],
                        "box_confidence": round(float(det_conf[i]), 4),
                        "grader_probs": [round(float(v), 4) for v in q_gr[i]],
                        "fused_probs": [round(float(v), 4) for v in q[i]],
                    },
                })
        t_end = time.perf_counter()
        detections.sort(key=lambda d: (-d["ds_rank"], -d["confidence"]))
        return detections, {"detect_ms": round((t_det - t0) * 1000, 1), "grade_ms": round((t_end - t_det) * 1000, 1)}


def annotate(img_bgr: np.ndarray, detections) -> np.ndarray:
    """Draw boxes the way the app's other models do (Ultralytics plotter): line width and label size
    scale with the image, and each label is a filled tag in the damage-state colour with white text."""
    out = img_bgr.copy()
    H, W = out.shape[:2]
    lw = max(round((H + W) / 2 * 0.003), 2)
    fs, ft = lw / 3, max(lw - 1, 1)
    for d in sorted(detections, key=lambda d: d["ds_rank"]):          # most severe drawn last, on top
        x1, y1, x2, y2 = map(int, d["bbox_xyxy"])
        c = d["ds_color"].lstrip("#"); r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
        col = (b, g, r)
        txt_col = (255, 255, 255)
        cv2.rectangle(out, (x1, y1), (x2, y2), col, lw, cv2.LINE_AA)
        label = f'{d["ds_id"]} {d["confidence"]:.0%}'
        (tw, th), base = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, fs, ft)
        pad, half = max(2, lw), lw // 2
        tag_h, tag_w = th + base + 2 * pad, tw + 2 * pad
        above = y1 - tag_h - half >= 0
        ty1 = y1 + half - tag_h if above else y1 - half            # flush on the box edge, outside when room
        tx1 = max(0, min(x1 - half, W - tag_w))
        cv2.rectangle(out, (tx1, ty1), (tx1 + tag_w, ty1 + tag_h), col, -1)
        cv2.putText(out, label, (tx1 + pad, ty1 + pad + th), cv2.FONT_HERSHEY_SIMPLEX, fs, txt_col, ft, cv2.LINE_AA)
    return out
