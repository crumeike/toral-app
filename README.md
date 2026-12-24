<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/toral-wordmark-dark.png">
    <img src="docs/assets/toral-wordmark-light.png" height="52" alt="TORAL">
  </picture>
</h1>

<p align="center">
  <b>Street-level building damage assessment after tornadoes.</b><br>
  <a href="https://arxiv.org/abs/2603.11557"><img src="https://img.shields.io/badge/paper-arXiv%202603.11557-b31b1b" alt="Paper: arXiv 2603.11557"></a>
  <a href="https://huggingface.co/crumeike/toral-checkpoints"><img src="https://img.shields.io/badge/checkpoints-Hugging%20Face-ffcc4d" alt="Checkpoints on Hugging Face"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-0a7bbb" alt="License: AGPL-3.0"></a>
</p>

<p align="center">
  <a href="docs/assets/toral-demo.mp4"><img src="docs/assets/toral-demo.webp" width="860" alt="TORAL demo: analyze a street-view photo, ask the assistant about the results, replay a geotagged survey on the map, and turn it into a report"></a>
  <br><sub><a href="docs/assets/toral-demo.mp4">Watch the full demo (1.5 min)</a></sub>
</p>

TORAL detects buildings in street-view photos and video, grades each one on the [IN-CORE](https://incore.ncsa.illinois.edu/) DS0–DS4 damage scale for wood-frame archetypes T1–T5, and turns the results into a map, a report and a grounded assistant you can question. It runs on a laptop, works offline for detection and reporting, and can use cloud or local AI models for written analysis.

TORAL is the application of the method in the paper [*TORAL: Transfer of ORdinal supervision Across reaL-time detectors for building damage assessment*](https://arxiv.org/abs/2603.11557).

---

## Features

- **Analyze**: drop in photos and get color-coded boxes with a damage state and confidence for every building. Four detection models, with TORAL as the default.
- **Survey**: load a drive-by video or a set of geotagged frames and see every building on a map, with a large frame viewer and per-frame results. Re-run a survey with another model.
- **Assistant**: ask questions about the current session. Answers are grounded in the session's detections and a knowledge base of IN-CORE criteria, fragility and reconnaissance guidance, with citations. Streams its answer, can show its reasoning (Think), keeps chat history, and can search the web.
- **Report**: a print-ready damage report (inventory table, damage narrative, response recommendations, archetype analysis). The narrative can be written by an AI model or by the built-in writer, which needs no model or internet connection.
- **Cases**: sessions are saved automatically and can be reopened, exported and restored. Visibility follows roles (admin, reviewer, analyst, guest).
- **AI models**: Anthropic Claude, OpenAI, Google Gemini and xAI Grok with your own API key, or local open-source vision models through [Ollama](https://ollama.com) (Qwen 3.5, Qwen3-VL, Gemma 4, LLaVA) with no key and no data leaving the machine.
- **Field mode**, light and dark themes, keyboard shortcuts for macOS and Windows.

---

## Models

All checkpoints are on Hugging Face: [`crumeike/toral-checkpoints`](https://huggingface.co/crumeike/toral-checkpoints). They download automatically the first time a model is used.

| Model | mAP@0.5 | Ordinal Top-1 | MAOE | FPS | Notes |
|---|---|---|---|---|---|
| **TORAL** (RT-DETR-L + DINOv2-large grader) | 42.5% | 91.7% | 0.56 | 18.5 | Default. Best severity grading; the detector finds buildings and the TORAL grader rates each one |
| RT-DETR-L + ordinal loss (ψ=0.5, K=1) | 44.70% | 91.15% | 0.56 | 78 | Detector only |
| YOLO11x | 46.05% | 85.20% | 0.76 | 66 | Detector only; best detection mAP |
| YOLO11n | 41.14% | 84.79% | 0.77 | 239 | Detector only; fastest, for low-power devices |

*Means across 3 random seeds, from the [TORAL paper](https://arxiv.org/abs/2603.11557); downloaded checkpoints are from one seed. FPS is measured on one NVIDIA A100 GPU at batch size 1, and for TORAL includes grading every building (54 ms per image). MAOE is the mean absolute ordinal error in damage states (lower is better). The detector-only figures are from the baseline study that preceded it.*

Evaluated on street-view images collected after the December 2021 Midwest tornado outbreak.

---

## Repository structure

```
toral-app/
├── api/
│   ├── main.py               # FastAPI server: inference, AI analysis, accounts, saved sessions; serves the app at /app
│   ├── toral_pipeline.py     # TORAL two-stage pipeline (detector + DINOv2 grader) and box drawing
│   ├── guard.py              # Who may use the server's provider keys, and how often
│   ├── graphs/               # LangGraph assistant and assessment pipelines
│   ├── providers/            # Claude, OpenAI, Gemini, xAI and Ollama clients
│   ├── rag/                  # Knowledge base and retrieval
│   ├── routers/              # /pipeline routes (assistant, full assessment)
│   └── tools/                # Evaluation and comparison-video scripts
├── frontend/
│   ├── index.html            # The app
│   ├── css/, js/
│   ├── assets/               # Logo and demo images
│   └── legacy/               # The original single-file app, kept for reference
├── docs/assets/              # README logo, demo preview and video
├── tests/                    # Browser tests, security checks and survey fixtures
├── checkpoints/              # Optional local .pt files (git-ignored)
├── .env.example              # Copy to .env
└── requirements.txt
```

---

## Quick start

### 1. Install

```bash
git clone https://github.com/crumeike/toral-app
cd toral-app
pip install -r requirements.txt
```

A GPU helps but is not required: the server uses CUDA, Apple Silicon (MPS) or the CPU, whichever is available.

### 2. Configure

```bash
cp .env.example .env
```

Everything in `.env` is optional for local use:

- **AI provider keys** (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`). Keys can also be pasted per browser in Settings.
- **Accounts.** Set `TORAL_ADMIN_PASSWORD` (and optionally `TORAL_REVIEWER_PASSWORD`, `TORAL_ANALYST_PASSWORD`; 8 characters or more) before the first start. If you leave it blank, the server creates an `admin` account with a random password and prints it once in its log. Add more users in Settings > Users and roles.
- **Local models.** Install [Ollama](https://ollama.com) and pull a vision model, e.g. `ollama pull qwen3.5:9b` or `ollama pull qwen3-vl:8b-instruct`.

Checkpoints download from Hugging Face automatically. To work fully offline, run each model once while online, or place the `.pt` files in `checkpoints/`.

### 3. Run

```bash
uvicorn api.main:app --port 8000
```

Open **http://localhost:8000/app/**. The API documentation is at http://localhost:8000/docs.

### Sharing the server with others

Your API keys never leave the server, but anyone who can reach it can make it spend them. If others can reach the server (a hosted deployment or a tunnel such as ngrok), set in `.env`:

| Setting | Effect |
|---|---|
| `TORAL_SERVER_KEYS=off` | The server never uses the provider keys in `.env`. Each user pastes their own key in Settings; TORAL detection, the built-in report and Ollama models need none. Recommended. |
| `TORAL_REQUIRE_SIGNIN=1` | Saved sessions, Cases, chat history, and any AI request on the server's keys need an account. |
| `TORAL_AI_LIMIT_PER_HOUR` | With sign-in required: AI requests per user per hour on the server's keys (default 60; admins exempt). |
| `TORAL_CORS_ORIGINS` | Other websites allowed to call the API, if the frontend is hosted somewhere other than this server's `/app`. By default only this machine is allowed. |
| `TORAL_ADMIN_PASSWORD` | Set it, and change any account that still has an old default password. |

---

## API

The full, interactive reference is at `/docs` on a running server. The main routes:

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Connection test, loaded models, compute device |
| `GET` | `/models` | Model metadata and metrics |
| `POST` | `/predict` | Detect and grade buildings in one image |
| `POST` | `/predict/batch` | Several images (up to 50) |
| `POST` | `/predict/video-frame` | Extract one video frame and run detection |
| `POST` | `/vlm` | Per-building assessment of an image by a vision model |
| `POST` | `/pipeline/chat` | Assistant (knowledge base, web search, citations; optional streaming) |
| `POST` | `/chat` | Plain model call, used for report writing |
| `POST` | `/auth/login` | Sign in |
| `GET` | `/ops/incidents` | Saved sessions visible to the caller |

### Example

```bash
curl -X POST "http://localhost:8000/predict?model_id=toral&conf=0.25" \
  -F "file=@building.jpg"
```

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
  "model_id": "toral"
}
```

---

## IN-CORE damage states, wood-frame archetypes T1–T5

A building takes the highest state for which any one criterion is met.

| State | Name | Roof covering | Windows/doors | Roof sheathing | Roof-to-wall connection |
|---|---|---|---|---|---|
| DS0 | None | < 2% | none | none | intact |
| DS1 | Slight | 2–15% | 1 | none | intact |
| DS2 | Moderate | 15–50% | 2–3 | 1–3 sections | intact |
| DS3 | Extensive | > 50% | > 3 | > 3 sections, under 35% | intact |
| DS4 | Complete | – | – | > 35% | any failure |

---

## Testing

Browser tests run the real app in headless Chrome (Google Chrome must be installed) against a running server:

```bash
python tests/smoke.py tests/smoke_shell.js tests/smoke_report.js   # or any tests/smoke_*.js
python tests/security_check.py   # accounts, CORS, sign-in and key rules, on throwaway servers
```

Checks that call a hosted AI model need that provider's key.

---

## Citation

If you use TORAL, please cite:

```bibtex
@misc{toral,
  title  = {TORAL: Transfer of ORdinal supervision Across reaL-time detectors for building damage assessment},
  author = {Umeike, Robinson and Pham, Cuong and Hausen, Ryan and Dao, Thang and Crawford, Shane and
            Brown-Giammanco, Tanya and Lemson, Gerard and van de Lindt, John and Johnston, Blythe and
            Mitschang, Arik and Do, Trung},
  year   = {2026},
  eprint = {2603.11557},
  archivePrefix = {arXiv},
  url    = {https://arxiv.org/abs/2603.11557}
}
```

---

## Acknowledgments

TORAL was developed under Cooperative Research and Development Agreement CN-24-0590, a research collaboration among the University of Alabama, Johns Hopkins University, the University of South Alabama and the National Institute of Standards and Technology. We acknowledge the Center for Risk-Based Community Resilience Planning, a NIST-funded Center of Excellence (Cooperative Agreement 70NANB15H044), for providing the street-view imagery dataset, and SciServer (sciserver.org), developed at Johns Hopkins University and funded by NSF Award ACI-1261715, for computational resources. Naming these institutions acknowledges the collaboration; it does not imply that they endorse this software.

---

## Disclaimer

Certain equipment, instruments, software, or materials are identified in this repository and application in order to specify the procedure adequately. Such identification is not intended to imply recommendation or endorsement of any product or service by NIST, nor is it intended to imply that the materials or equipment identified are necessarily the best available for the purpose.

TORAL outputs are decision support. Verify damage states in the field before operational use.

## License

Copyright (C) 2026 Robinson Umeike.

TORAL is free software, released under the [GNU Affero General Public License v3.0](LICENSE). You may use, modify and share it; if you distribute a modified version, or run one as a service that others use over a network, you must make its source code available under the same license.

The [model checkpoints](https://huggingface.co/crumeike/toral-checkpoints) and the [research code](https://github.com/crumeike/TORAL) are published separately, each with its own terms.
