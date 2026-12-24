# TornadoNet-App

**Automated street-level building damage detection for post-tornado disaster assessment.**

TornadoNet-App is an AI-powered assessment tool combining fine-tuned object detection models with LLM-based structural analysis. It classifies building damage according to the [IN-CORE](https://incore.ncsa.illinois.edu/) DS0–DS4 framework for wood-frame residential archetypes (T1–T5), producing structured outputs suitable for post-event reporting workflows.

Built under CRADA CN-24-0590 in collaboration with Johns Hopkins University, the University of Alabama, the University of South Alabama, Colorado State University and NIST.
  6UG,HV -0--7\\/W
---

## Features

- **Three TornadoNet detection models**: RT-DETR-L with ordinal supervision (best severity grading), YOLO11x (best mAP), and YOLO11n (fastest, field-deployable)
- **IN-CORE DS0–DS4 classification**: five-level damage states for wood-frame buildings (archetypes T1–T5)
- **Bounding box detection preview**: color-coded boxes drawn on uploaded images; click any detection row to highlight its building
- **AI structural assessment**: Claude, GPT-4o, Gemini, or Grok analyze each detected building using the T1–T5 decision matrix (roof covering, window/door, roof sheathing, roof-to-wall connection) and return a final DS assignment per element
- **Report generation**: auto-generated damage narrative and response recommendations exportable as PDF
- **AI triage assistant**: conversational assistant grounded in session detections and the IN-CORE framework
- **Video frame extraction**: select keyframes from dashcam or 360° video for single-frame inference
- **Multi-provider LLM support**: Anthropic, OpenAI, Google, xAI
- **Ops and governance primitives**: incidents, session snapshots, audit logs, exports, and basic role-based access flows

---

## Models

All checkpoints are available on HuggingFace: [`crumeike/toral-checkpoints`](https://huggingface.co/crumeike/toral-checkpoints)

| Model | mAP@0.5 | Ordinal Acc | MAOE | FPS | Notes | Download* |
|---|---|---|---|---|---|---|
| RT-DETR-L + Ordinal (ψ=0.5, K=1) | 44.70% | 91.15% | 0.56 | 78 | Best severity grading |[📥](https://huggingface.co/crumeike/toral-checkpoints/tree/main/tornadonet-v1/tornadonet-rtdetr-l-ordinal-psi0.5-k1)|
| YOLO11x Baseline | 46.05% | 85.20% | 0.76 | 66 | Best detection mAP |[📥](https://huggingface.co/crumeike/toral-checkpoints/tree/main/tornadonet-v1/tornadonet-yolo11-x-baseline)| 
| YOLO11n Baseline | 41.14% | 84.79% | 0.77 | 239 | Fastest, field-deployable |[📥](https://huggingface.co/crumeike/toral-checkpoints/tree/main/tornadonet-v1/tornadonet-yolo11-n-baseline)| 

\* *Values represent mean ± std across 3 random seeds (paper). Downloaded checkpoints are from the best-performing seed.*

Evaluated on 3,333 street-view images (8,890 building instances) collected after the December 2021 Midwest tornado outbreak.

---

## Repository Structure

```
TornadoNet/
├── api/
│   └── main.py              # FastAPI backend — loads .pt checkpoints, exposes /predict
├── checkpoints/             # Place .pt files here (gitignored, download from HuggingFace)
│   └── .gitkeep
├── frontend/
│   └── index.html           # Standalone HTML demo (zero setup, paste API key and go)
├── requirements.txt
├── .env.example             # Copy to .env and fill in API keys
├── .gitignore
└── README.md
```

---

## Quick Start

### 1. Clone and install

```bash
git clone https://github.com/crumeike/TornadoNet-App
cd TornadoNet-App
pip install -r requirements.txt
```

### 2. Download checkpoints

Download the relevant `.pt` files from [HuggingFace](https://huggingface.co/crumeike/toral-checkpoints) and place them in `checkpoints/`:

```
checkpoints/
├── tornadonet-rtdetr-l-ordinal-psi0.5-k1.pt
├── tornadonet-yolo11-x-baseline.pt
└── tornadonet-yolo11-n-baseline.pt
```

Or set `HF_TOKEN` in your `.env` and the API will download them automatically on first request.


### 3. Configure environment

```bash
cp .env.example .env
# Edit .env and add your API keys
```

**Accounts.** Set `TORAL_ADMIN_PASSWORD` (and optionally `TORAL_REVIEWER_PASSWORD`, `TORAL_ANALYST_PASSWORD`, 8 characters or more) before the first start. If you leave it blank, the server creates an `admin` account with a random password and prints it once in its log. More users can be added in Settings > Users and roles.

**Sharing the server.** Your API keys never leave the server, but anyone who can reach it can make it spend them. If anyone else can reach the server (a hosted deployment or a tunnel such as ngrok), also set:

- `TORAL_SERVER_KEYS=off`, so the server never uses your provider keys: every user pastes their own key in Settings, and TORAL detection, the built-in report and Ollama models need none;
- `TORAL_REQUIRE_SIGNIN=1`, so saved sessions, Cases, chat history and AI requests that use the server's provider keys require an account (guests can still run TORAL, local Ollama models, or their own key);
- `TORAL_AI_LIMIT_PER_HOUR` (default 60) to cap each user's AI requests on the server's keys;
- `TORAL_CORS_ORIGINS` to the site(s) that serve the frontend, if it is not the app served by this server at `/app`;
- optionally a strong `APP_ADMIN_TOKEN` to protect the ops endpoints.

### 4. Start the backend

```bash
uvicorn api.main:app --reload --port 8000
```

The API will be available at `http://localhost:8000`. Visit `http://localhost:8000/docs` for the interactive Swagger UI.

### 5. Open the frontend

Go to `http://localhost:8000/app/`. The app connects to the server it is served from. (Opening `frontend/index.html` directly from disk also works; it connects to `http://localhost:8000`.) Provider keys can be set in `.env` or pasted per browser in Settings.

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Connection test, loaded model list |
| `GET` | `/models` | Model metadata and statistics |
| `POST` | `/predict` | Single image inference |
| `POST` | `/predict/batch` | Batch image inference (up to 50) |
| `POST` | `/predict/video-frame` | Extract a video frame and run inference |

### Example: single image inference

```bash
curl -X POST http://localhost:8000/predict \
  -F "file=@building.jpg" \
  -F "model_id=rtdetr-ord" \
  -F "conf=0.25"
```

### Response structure

```json
{
  "detections": [
    {
      "class_idx": 3,
      "ds_id": "DS3",
      "ds_name": "Extensive",
      "ds_color": "#d44e2a",
      "confidence": 0.8841,
      "bbox_xyxy": [120.5, 48.2, 380.1, 290.7],
      "bbox_xywh": [120.5, 48.2, 259.6, 242.5]
    }
  ],
  "detection_count": 1,
  "damage_distribution": {"DS0": 0, "DS1": 0, "DS2": 0, "DS3": 1, "DS4": 0},
  "annotated_image_b64": "<base64-encoded JPEG>",
  "inference_ms": 38.4,
  "model_id": "rtdetr-ord",
  "model_label": "RT-DETR-L + Ordinal Supervision (psi=0.5, K=1)"
}
```

---

## IN-CORE Damage States — T1–T5 Wood Frame Buildings

| State | Description | Roof Covering | Windows/Doors | Roof Sheathing | Roof-to-Wall |
|---|---|---|---|---|---|
| DS0 | Undamaged | No damage | No failures | No failure | Intact |
| DS1 | Slight | 2–15% damaged | 1 failure | No failure | Intact |
| DS2 | Moderate | 15–50% damaged | 2–3 failures | 1–3 sections | Intact |
| DS3 | Extensive | >50% damaged | >3 failures | >3 sections, <35% area | Intact |
| DS4 | Complete | >50% (typically) | >3 (typically) | >35% area | Failed |

---

## Citation

If you use TornadoNet in your research, please cite:

```bibtex
@misc{tornadonet2025,
  title   = {TornadoNet: Real-Time Building Damage Detection with Ordinal Supervision},
  year    = {2025},
  note    = {CRADA CN-24-0590. Johns Hopkins University, University of Alabama,
             University of South Alabama, Colorado State University, NIST.
             \url{https://github.com/crumeike/TornadoNet}}
}
```

---

## Acknowledgments

This work was supported by the Center for Risk-Based Community Resilience Planning, a NIST-funded Center of Excellence (Cooperative Agreement 70NANB15H044), and SciServer (NSF Award ACI-1261715) at Johns Hopkins University.

---

## Disclaimer

Certain equipment, instruments, software, or materials are identified in this repository and application in order to specify the procedure adequately. Such identification is not intended to imply recommendation or endorsement of any product or service by NIST, nor is it intended to imply that the materials or equipment identified are necessarily the best available for the purpose.

TORAL outputs are decision support. Verify damage states in the field before operational use.

## License

See ['LICENSE'](LICENSE) for terms. Model checkpoints and dataset are released for research use.
