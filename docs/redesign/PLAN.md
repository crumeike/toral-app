# TORAL frontend renovation plan (formerly TornadoNet)

Status: **approved 2026-12-22**, in progress

Decisions already made:
- **Users:** desk analysts *and* field responders. One app that adapts to the device, not two apps.
- **Code:** plain HTML/CSS/JS with no build step, split into files, served by FastAPI at `/app`.
- **Direction:** map-first, with Apple Maps as the main reference.
- **Execution:** done in this session in phases, with screenshot checks after each phase.
- **Name:** the product is now **TORAL**. All user-facing text says TORAL; checkpoint file names (`tornadonet-*`) and code identifiers stay as they are.
- **Sign-in gate:** removed. The app opens into a local workspace; sign-in lives in the account menu.
- **Map engine:** Leaflet for now, with restyled tiles. If the result is not good enough, switch to MapLibre GL (keep map code behind one module so the swap stays contained).
- **Logo:** refreshed as part of Phase 1 (new TORAL mark, favicon included).

---

## 1. Where we are (audit, 2026-12-22)

Screenshots of all 9 views plus the sign-in gate are in the session scratchpad. They will be regenerated in `docs/redesign/before/` when Phase 0 starts.

**Code**
- One `frontend/index.html`: 11,250 lines and 689 KB.
- About 1,460 lines of CSS, 518 inline `style=""` attributes, 209 inline `onclick` handlers, 308 global functions and 25 global state objects.
- Libraries: Leaflet + markercluster, Chart.js, marked and exifr, all loaded from CDNs.
- Basemap: Carto Voyager tiles. Esri imagery is also available.

**Visual problems**
- The look is generic: navy and gold, uppercase letter-spaced micro-labels on almost every card, pills and badges everywhere, cards nested inside cards, and gold text on navy buttons (poor contrast).
- There's no real hierarchy. Every card has the same weight, so nothing says "start here".
- Empty states are walls of `0`, `—` and `0%`. The Dashboard with no data is a page of dead tiles.
- Severity colors (DS0–DS4) compete with UI accent colors (gold, navy, green "connected" dots, purple and green research charts).
- The map, which is the most valuable surface for spatial work, sits behind an upload wizard in GeoSurvey and is absent from Assess.

**UX and functional problems**
- The sign-in gate comes first. Guest mode works fine, so the gate is just friction.
- The Report page highlights two sidebar items (Assess and Report) at once.
- The same Assess/GeoSurvey toggle is repeated in the header of 4 views. The idea of "which session am I looking at" is spread across the app.
- Settings is one long page mixing API keys, endpoint setup, deploy instructions, display preferences, account and About.
- Provider cards show retired models: "Claude claude-sonnet-4-20250514", "Gemini 1.5 Pro" and "Grok-2 Vision".
- Admin and Casework repeat "access is handled on the entry screen" text instead of offering actions.
- The status footer (session, VLM, TornadoNet mode, count) is tiny colored dots that are easy to miss.

**What works and must survive**
- the detection → VLM → report pipeline
- GeoSurvey replay and live modes
- voice control
- the research charts
- casework and audit
- auto-connect

## 2. Design principles

1. **The map is the canvas.** Spatial work happens on a full-bleed map. Everything else floats over it on panels, the way Apple Maps does it, and never sits beside it in a grid of cards.
2. **Color means severity.** The UI chrome is neutral (grays plus one interactive accent). Strong color is reserved for DS0–DS4, plus the system meanings: error, warning, live.
3. **One primary action per screen.** Each view has a single obvious next step ("Add imagery", "Analyze", "Generate report"). Secondary actions sit in toolbars and menus.
4. **Show data, not containers.** No labels on every card, no cards inside cards. Use typography, spacing and hairline dividers. Numbers use tabular figures.
5. **Empty states teach.** A view with no data shows one sentence and the action that fills it, never a grid of zeros.
6. **Same app at any distance.** Desktop is dense and keyboard-driven. Tablet and phone get bigger touch targets, a bottom sheet and a tab bar. "Field mode" adds high contrast for sunlight and larger type.
7. **Fast and calm.** Motion is short (150–250 ms) and only explains a change: a sheet sliding up, a pin dropping. Nothing animates for decoration. Respect `prefers-reduced-motion`.

### References (what we take from each)

| Reference | What we borrow |
|---|---|
| **Apple Maps** (macOS/iPadOS/iOS) | Full-bleed map; floating translucent sidebar and place cards; a bottom sheet with detents on mobile; restrained labels; map controls grouped in small floating blocks; a place card with a title, key facts and a row of action buttons. |
| **ChatGPT / Claude apps** | A centered reading column (~720 px); a composer pinned to the bottom that grows with text; plain assistant text without a bubble; user messages in a subtle bubble; streaming text; inline citations as small numbered chips; suggested prompts only in the empty state. |
| **Apple Mail / Notes** | Casework as list → detail, with a sidebar of filters (Drafts, In review, Approved, Flagged). |
| **Linear / Raycast** | A ⌘K command palette for navigation and actions; keyboard shortcuts shown in menus; compact inspectors. |
| **Apple HIG / Pages** | Report as a real document preview: page shape, print typography, an inspector for options. |

### Anti-patterns (explicitly banned)
- purple/blue gradients, "sparkle" AI icons, "AI-powered" badges, emoji in the UI
- glass blur on everything (blur only on surfaces floating over the map)
- uppercase, letter-spaced labels as the default heading style
- pills and chips for static information
- cards inside cards; colored left borders on callouts
- rounded-everything at 20 px radii; giant drop shadows

## 3. Information architecture

### Today → proposed

| Today (9 views + gate) | Proposed |
|---|---|
| Sign-in gate (blocking) | **Removed.** The app opens as a local workspace. Sign-in lives in the account menu, and signing in enables sync, casework and admin. |
| GeoSurvey + Dashboard | **Map** (home). The map canvas, a survey/session sheet, floating KPIs, the priority queue and the building card all in one place. |
| Assess | **Analyze**: a single-image/frame workspace with the image canvas, detections and VLM inspector. |
| AI Assistant | **Assistant**: a full view, *and* a slide-over panel from any view (⌘J), carrying the current context. |
| Report | **Report**: a document preview plus an inspector. |
| Casework | **Cases**: list → detail (Mail-style). |
| Research | **Models & Data**: benchmarks, dataset EDA and model cards. Reference material, so lower in the nav. |
| Admin | Moves into **Settings → Users** (visible to admins only). |
| Settings (one long page) | **Settings** as a sheet with a section list: General, AI Providers, Detection Endpoint, Account, Users, About. |

### The "session" idea
There is **one active session** (an incident). It holds Assess images, survey frames, detections, assessments, chat and report. The Assess/GeoSurvey toggle repeated in 4 headers is replaced by a **session switcher** in the top bar, like the document title in Pages: name, status and a sync indicator. Data from single images and from surveys sits together in the same session. The dashboard, report and assistant read from that session, with a "Source: All · Images · Survey" filter only where it matters.

### Navigation
- **Desktop (≥1024 px):**
  - a slim left sidebar with icons and labels: Map, Analyze, Assistant, Report, Cases, then Models & Data and Settings at the bottom
  - it collapses to an icon rail
  - a top bar with the session switcher, the connection status (one clear chip: "Live · M1 Max GPU" or "Offline · simulated") and the account menu
- **Tablet:** the same layout, with the rail collapsed by default.
- **Phone (<640 px):** a bottom tab bar (Map, Analyze, Assistant, Report, More), and panels become bottom sheets with detents.
- **Everywhere:** ⌘K opens the command palette (go to a view, run analysis, switch model, new session, toggle field mode, toggle theme).

## 4. Design system

All values are defined once in `css/tokens.css` as CSS custom properties, with light and dark sets and a `[data-field]` modifier for field mode.

**Type**
- The system stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif`. Monospace: `ui-monospace, "SF Mono", Menlo`.
- Scale: 11 / 12 / 13 (body, desktop) / 15 (body, field and phone) / 17 / 22 / 28 / 34.
- Weights: 400, 510 and 600 only. Turn on `font-variant-numeric: tabular-nums` for all data.
- Headings are sentence case. Uppercase is allowed only for tiny section labels in inspectors, and sparingly.

**Color**
- **Neutrals:** a gray ramp with backgrounds and labels in four tiers (primary, secondary, tertiary, quaternary), in the spirit of Apple's semantic colors.
- **Accent:** one interactive blue (links, focus ring, primary buttons, selection). Navy and gold are retired from the chrome, including the logo.
- **Severity (DS0–DS4):** an ordered sequential scale from calm to alarming, checked for color-blind safety, with the same hues in light and dark and contrast-checked against both basemaps. Always paired with a label (DS2) or a shape, never color alone. This ramp is the only strong color in the product.
- **Status:** live (green), warning (amber) and error (red) are distinct from the severity hues, or always shown with an icon.
- **Charts:** follow the dataviz skill's method. Neutral grids, severity ramp for DS series, and a separate categorical palette for train/valid/test splits.

**Space, shape, depth**
- 4 pt grid. Radii: 6 (controls), 10 (panels), 14 (floating map panels and sheets).
- Hairline separators (`0.5px` on retina) instead of borders around everything.
- Elevation in 3 levels: flat, raised (popovers) and floating (map panels, with a soft wide shadow and a `backdrop-filter` material).

**Icons**
- One inline SVG sprite. Lucide, MIT-licensed, about 40 icons. 1.5 px stroke, 16 and 20 px sizes. Current icons are replaced one for one.

**Components** (built once in `css/components.css` and `js/ui/*`)
- **Buttons:** primary, secondary, plain and destructive, in sizes sm/md/lg (lg is the default in field mode).
- **Form controls:** segmented control, toggle, text field and search field (with clear button), select menu.
- **Overlays:** popover/menu, sheet (modal and bottom sheet with detents), toast, tooltip.
- **Lists and navigation:** list row (title, subtitle, accessory) and sidebar item.
- **Data display:**
  - stat (number + label + delta)
  - severity badge, severity bar (DS distribution), data table, skeleton loader
- **Map:** floating panel, the map control cluster, and a building card (place-card pattern).
- **Assistant:** chat message, composer, citation chip.
- **Command palette.**

## 5. View designs

### 5.1 Map (home): GeoSurvey + Dashboard merged
**Desktop**
- A full-bleed map with a Carto Voyager / Dark Matter basemap that follows the theme. Imagery is a basemap toggle.
- A **floating left panel**, like Apple Maps' sidebar, with three states:
  1. **No survey:** "Add survey imagery" with drop targets for images, a video plus a GPX/GeoJSON sidecar, or a folder, plus a short explanation and a "Try demo survey" link. The 4-step wizard header becomes a small progress line inside this panel while processing.
  2. **Processing:** per-file progress, a live frame preview thumbnail, a pause/cancel control and a running DS tally.
  3. **Results:**
     - a summary (structures, % DS3+, mean confidence, coverage)
     - a DS severity bar
     - the **priority queue** as a list (sorted by severity, filterable), where selecting a row flies the map to it
- **Building card** (place-card pattern) when a pin is selected:
  - the frame crop with the box, DS badge, confidence and model
  - VLM element breakdown when available
  - actions: Open in Analyze, Ask Assistant, Flag, Directions
- **Map controls**, top right: basemap, layers (pins, clusters, heatmap, track), locate and zoom.
- **Replay/live** sits as a segmented control in the panel header. The replay timeline is a scrubber docked at the bottom center of the map.
- Voice control is a mic button in the control cluster, with a transcript toast.

**Phone and tablet:** the panel becomes a bottom sheet with three detents: peek (summary), half (queue) and full.

The current Dashboard KPIs, response posture, GeoSurvey intelligence and priority queue fold into the panel's Results state. Anything that's only meaningful with data stays hidden until there is data.

### 5.2 Analyze (single image or frame)
- **Toolbar:** a file/frame picker (filmstrip for multi-image or video frames), a model selector menu showing the three models with mAP/FPS in the menu, and a confidence slider in a popover. The primary button is **Analyze**.
- **Center:** the image canvas with fit/zoom/pan, DS-colored boxes and hover to highlight. The empty state is a large drop zone plus "Try a demo image" thumbnails (the 3 demos), not a select menu.
- **Right inspector:**
  - the detections list (badge, confidence, element summary)
  - a building detail view when one is selected
  - the VLM section: provider, "Assess with AI" button and per-element results
- Model cards with full metrics move to Models & Data. The selector shows only what you need to choose.
- After analysis there's a clear next-step row: Generate report · Ask Assistant · Add to map (if GPS is present).

### 5.3 Assistant
- A ChatGPT/Claude-style layout: a centered 720 px column, plain assistant text rendered as markdown, citation chips that open the source, streaming responses, and a pinned composer (auto-growing; buttons for mic, read-aloud, "Knowledge base" and "Web" toggles; send).
- The empty state shows a short greeting and 4 suggested prompts. Suggestions disappear once the conversation starts.
- A context chip above the composer ("Using: Session ‘Mayfield survey’ · 37 structures") opens the context details in a popover. This replaces the permanent right column.
- The provider/model choice sits in the composer's menu and not in the page header.
- The same component opens as a **slide-over panel** on any view (⌘J), so you can ask about the building you're looking at.

### 5.4 Report
- A **document preview**: a paper-like page on a neutral backdrop with print typography. It's what you export, in true WYSIWYG.
- A **right inspector** with:
  - the source (session, filter), sections to include (the current toggles), narrative generation ("Write with AI" plus the provider) and the IN-CORE reference
  - "Ask about this report" prompts as quick actions
- **Toolbar:** Export PDF (primary), Export CSV and Print. The current print modal is replaced by `@media print` styles on the preview.

### 5.5 Cases
- Mail-style. **Sidebar filters:** All, Drafts, In review, Approved, Flagged. **List:** title, date, structure count, status, with search. **Detail:** summary, snapshot, chat history, audit trail, and actions (Open, Approve, Flag, Export package, Delete).
- **Signed out:** the list shows local sessions plus a single "Sign in to sync with your team" row, instead of explanatory boxes.

### 5.6 Models & Data (was Research)
- Same content: KPIs, split charts, DS distributions, geographic charts and benchmarks. Rebuilt on the new chart theme, in a calmer single-column layout with section anchors. Model cards (mAP, ordinal accuracy, MAOE, FPS, parameter count, checkpoint link) live here.

### 5.7 Settings (sheet)
- **General:** theme (System / Light / Dark), field mode, units, confidence display, cluster pins.
- **AI providers:** a provider list with the current model IDs, a status per provider ("Key valid" or "Invalid key" from a test call), the key field and an Ollama URL.
- **Detection endpoint:** the Local/Remote segmented control, the URL and live status. Deploy instructions sit in a collapsible "Run locally" section.
- **Account:** sign in or out and your role.
- **Users** (admins only): the current Admin view as a table.
- **About:** version, CRADA, partners, links.

### 5.8 Sign-in
- An Apple-style sheet over the app, opened from the account menu: one column with no hero panel.
- Demo role buttons stay, but only when the backend reports demo users present, labelled "Demo accounts".

## 6. Field mode and responsive rules
- **Field mode** (toggle in Settings and ⌘K; on by default on touch devices under 1024 px):
  - 44 px minimum targets, body text at 15–17 px, higher-contrast neutrals, and a high-contrast basemap
  - bigger DS badges on pins
  - fewer columns in tables
  - the primary action is always reachable with the thumb (bottom of the screen)
- **Breakpoints:** 640 / 1024 / 1440 px. Every view gets defined layouts at 390×844 (phone), 1024×1366 (iPad) and 1512×945 (laptop).
- **Offline tolerance:** an "Offline · simulated" state that's clear and calm. Queued actions are shown and sent when the connection returns. Auto-connect keeps retrying (already in place).

## 7. Accessibility
- WCAG 2.2 AA contrast for text and controls in both themes and field mode.
- Every interactive element is a real `<button>` or `<a>` with a focus ring. The current `div` + `onclick` patterns are replaced.
- Severity is never shown by color alone (badge text "DS3", plus shape or position).
- Full keyboard paths through Analyze, Map queue and Assistant. ARIA live region for chat streaming and analysis progress.
- `prefers-reduced-motion` and `prefers-contrast` are respected.

## 8. Code architecture

```
frontend/
  index.html            # shell only: <head>, app frame, <template>s, module entry
  css/
    tokens.css          # design tokens: light, dark, field
    base.css            # reset, type, layout primitives
    components.css      # buttons, fields, sheets, lists, badges, tables…
    views/*.css         # map, analyze, assistant, report, cases, models, settings
    print.css
  js/
    main.js             # boot: prefs, auto-connect, router, shortcuts
    state.js            # single store (session, prefs, auth, connection) + subscribe()
    api.js              # all fetch calls to the backend (one place for base URL, auth, errors)
    router.js           # hash routes (#/map, #/analyze, …) → deep links + back button
    ui/                 # sheet, menu, toast, palette, segmented, icon sprite loader
    views/              # map.js, analyze.js, assistant.js, report.js, cases.js, models.js, settings.js
    features/           # survey (replay/live), voice, vlm, export, charts theme
  assets/icons.svg
```

- **Native ES modules** (`<script type="module">`): no bundler and no npm. FastAPI keeps serving `/app`, and opening the file directly keeps working through the module entry.
- **Event delegation** with `data-action` attributes replaces the 209 inline `onclick` handlers.
- **One state store.** The 25 global objects (`S`, `SR`, `OPS`, `AUTH`, `LIVE`…) move into named slices. Views re-render from state rather than poking DOM ids directly.
- **CDN libraries stay** (Leaflet, Chart.js, marked, exifr), pinned with SRI hashes.
- **Hash routing** gives deep links (`#/map?case=…`) and a working back button.

## 9. Phases

Each phase ends with the **verification gate** in §10. Nothing moves to the next phase with a regression open.

| # | Phase | Scope | Done when |
|---|---|---|---|
| 0 | **Baseline and split** | Capture "before" screenshots (3 viewports × light/dark). Mechanically split `index.html` into CSS and JS files **with no visual or behavior change**. Add the screenshot and smoke-test harness. | Screenshots match the baseline; smoke tests pass. |
| 1 | **Foundation** | `tokens.css`, `base.css`, components, icon sprite, state store, `api.js`, router, ⌘K palette. New shell: sidebar or tab bar, top bar with session switcher, connection chip and account menu. Remove the blocking gate. Fix the double-active nav. | Every existing view renders inside the new shell with tokens applied. Light/dark/field all work. |
| 2 | **Map** | The merged GeoSurvey + Dashboard map home (§5.1), including the bottom sheet on phone, building card, queue, replay scrubber and voice button. | Demo survey video processes end to end; pins, queue, card and filters work; no data-tile walls. |
| 3 | **Analyze** | §5.2: canvas, filmstrip, model menu, inspector, VLM, next-step row. | All 3 models × 3 demo images analyze; VLM works with Claude; boxes and list stay in sync. |
| 4 | **Assistant** | §5.3, full view and ⌘J slide-over, streaming, citations, context chip, voice. | Grounded answer with citations in both modes; the slide-over keeps context from Map/Analyze. |
| 5 | **Report** | §5.4 document preview and inspector, PDF/CSV/print. | Generated report matches the session; exported PDF matches the preview. |
| 6 | **Cases, Models & Data, Settings, Sign-in** | §5.5–5.8, current provider model IDs, provider key checks, admin users table. | Save → list → restore → export works; admin CRUD works; settings persist. |
| 7 | **Field mode, accessibility, polish** | §6–7 audit across all views, empty and loading states, motion, print, performance pass (lazy-load charts and maps per view). | Accessibility checklist passes; phone/tablet screenshots reviewed; no console errors. |

Rough size: Phase 0 is mechanical. Phases 2, 3 and 4 are the big ones. Each phase is reviewable on its own, and you can stop after any of them with a working app.

## 10. Verification gate (every phase)
1. **Screenshots:** headless Chrome at 390×844, 1024×1366 and 1512×945, in light and dark (plus field mode from Phase 1), for every view in an empty state and a loaded state. Saved under `docs/redesign/after/phase-N/` and reviewed before moving on.
2. **Live smoke tests** against the running backend:
   - health/auto-connect
   - analyze each model on a demo image
   - VLM with Claude
   - pipeline assess
   - assistant chat with citations
   - survey video stream
   - report generation, PDF export
   - case save/restore/export, sign in/out
3. **Console:** no JavaScript errors or failed requests (captured from headless Chrome).
4. **Static checks:** every JS module parses, there are no dead `data-action`s, and no leftover references to removed DOM ids.

## 11. Out of scope and open questions
- **Basemap upgrade.** MapLibre GL with vector tiles (OpenFreeMap, no key) would get much closer to Apple Maps' look (smooth zoom, custom muted style, 3D buildings). It means replacing Leaflet and re-porting the survey layers. **Decided:** keep Leaflet with restyled Carto tiles in Phase 2. All map code goes through `js/features/map.js` so a later MapLibre swap touches one module.
- **Backend changes** stay minimal: streaming for `/pipeline/chat` (for the streaming UI), plus an endpoint that reports whether demo users exist. Both are small and additive.
- **Provider keys:** the OpenAI, Gemini and xAI keys in `.env` are invalid today, so the UI will show that honestly rather than hide those providers.
- **Branding:** decided. The name is TORAL, with a refreshed mark in Phase 1.

## 12. Progress log

**Phase 0 — done (2026-12-22).**
- Original single-file app kept untouched at `frontend/legacy/index.html` (served at `/app/legacy/`).
- `index.html` split into `css/legacy.css`, `js/theme-boot.js`, `js/app.js`; the shell now has a doctype (standards mode).
- Baseline: 60 screenshots in `docs/redesign/before/`. Split vs baseline: only 1–2 px standards-mode shifts and timestamps differ.
- Harness: `docs/redesign/tools/shoot.py` (narrow viewports render in an iframe because headless Chrome won't go below ~500 px; the baseline "phone" shots were really 500 px crops).

**Phase 1 — done (2026-12-23).**
- New files: `css/tokens.css`, `css/base.css`, `css/components.css`, `js/icons.js` (sprite + TORAL mark), `js/shell.js`, `assets/toral-mark.svg`.
- Shell: sidebar (desktop) → icon rail (701–1100 px or collapsed) → bottom tab bar (phone). Account menu (sign in/out, appearance, field mode), status popover, ⌘K palette, ⌘J / ⌘, / ⌘\ / g-then-key shortcuts, hash routes (`#/map`, `#/analyze`, …) with working back button.
- No sign-in wall: launch and sign-out both land in a local guest workspace; sign-in is a sheet.
- Product renamed to TORAL in all visible text and LLM prompts (URLs, storage keys and checkpoint names unchanged).
- Bugs fixed on the way: double-highlighted nav; dashboard Chart.js crash (charts built on canvases that no longer exist) that also broke navigation.
- Verification: `tools/smoke.py` → 51/51 shell checks and 7/7 analyze checks (live backend, RT-DETR + YOLO11n), 0 console errors; 56 screenshots in `after/phase-1/`.
- **Changed from plan:** the single state store and `api.js` are introduced view by view in Phases 2–6 rather than up front (lower risk with 7.8k lines of existing logic). The session switcher moves to Phase 2/3, where Map and Analyze are rebuilt. Field mode currently enlarges only the new components; old views pick it up as they are rebuilt.

**Phase 2 — done (2026-12-23).**
- Map is the home view (`#/map`). Full-bleed map; floating panel on desktop/iPad; bottom sheet with peek/half/full detents (tap or drag) on phone. All GeoSurvey ids, handlers and voice commands kept.
- Panel: Replay/Live, detection settings, voice; start list (frames / video / folder, or drop anywhere); summary from the old dashboard (frames, buildings, DS3–DS4, GPS coverage, DS distribution bar); **Needs attention** list (frames ranked by worst damage; tap flies to the frame); place card for the selected frame; AI assessment; Survey report / Ask Assistant / CSV / New survey.
- Map chrome: one grouped control column (style, locate · filter, boundary, nearby, directions · export, hide panel); zoom and scale bottom right; transport bar floats over the map; pins are severity dots with a halo for DS3+; framing pads for the panel/sheet so content lands in the visible area.
- **Basemap fixed:** CARTO tiles now require an API key (every tile was watermarked "API KEY REQUIRED", so the old app's map was broken too). Standard map is now OpenFreeMap vector tiles (no key) drawn through the MapLibre–Leaflet bridge; dark mode recolors the same style at load (charcoal land, gray roads, blue water). Esri raster fallback without WebGL; hybrid labels moved to Esri. MapLibre scripts load with `defer`.
- Logo: strokes and dot now share one center line. Assistant and Overview icons restored to the originals.
- Harness: `tools/cdp.py` drives Chrome over DevTools (real-time waits, true 390 px phone emulation, isolated contexts, fake camera/GPS permission). `fixtures/survey/` holds 8 geotagged frames (Mayfield, KY) and `tools/load_survey.js` loads them.
- Verification: smoke 81/81 (map 23, shell 51, analyze 7), 0 console errors; screenshots in `after/phase-2/`.
- **Still separate:** the Overview page keeps the detailed charts; the Map panel carries the summary. Overview is rebuilt or folded in during Phase 5/7.

**Phase 3 — done (2026-12-23).**
- Analyze (`#/analyze`): toolbar with a model menu (each model's key trait and metric, plus "Compare models…" to Models & Data), Reset, Ask Assistant and a primary **Analyze** button. Center image stage (neutral dark canvas, fit to space) whose empty state is a drop zone with the three demo images as thumbnails. Filmstrip under the stage for multiple files or video frames (hidden for a single file).
- Inspector: detections (severity swatch + DS, building, damage-state name, confidence), damage distribution, a **Next** row (Report · Ask Assistant) once there are results, and AI assessment (provider, "Assess this image/frame", per-building results).
- Click a box on the image to select its building; compact rounded box labels ("DS3 · 56%", dark text on DS1 yellow) drawn by one shared `drawDetBox()`.
- Model cards removed from Analyze (metrics live in the menu and in Models & Data).
- **Fixed:** hosted AI providers were blocked unless a key was typed into the browser, although the backend uses its `.env` key. `/ops/config` now reports `server_keys` (booleans only) and the five client-side guards use `providerMissingKey()`. Removed the server log line that printed the first 10 characters of the Anthropic key.
- Verification: smoke 88/88 (shell 51, map 23, analyze 14 incl. a real Claude assessment), 0 console errors; screenshots in `after/phase-3/`.

**Phase 4 — done (2026-12-23).**
- Assistant (`#/assistant`): centered 760 px conversation; user messages as right-aligned bubbles, replies as plain rendered markdown (tables, lists, code) with source chips and a copy action; empty state with a greeting and 4 suggestions; slim header with per-model thread tabs (only when >1), hands-free voice and New chat.
- Composer pinned at the bottom: auto-growing input, Knowledge and Web toggles, model picker, read-aloud, dictate, send. A context chip above it ("Using: Map survey · 8 images") opens a popover with the session details and the Analyze / Map survey switch (replaces the permanent right column).
- **Slide-over:** ⌘J (and "Ask Assistant" on Map and Analyze) opens the same chat over the current view, using that view's context; Esc closes; "Open full view" goes to the Assistant page. The chat DOM is moved, not duplicated.
- **Fixed (backend):** chat replies came back empty ("No response.") because the triage agent capped every model at 600 output tokens and Claude Opus 5.5 can spend them all on thinking and tool calls. Claude now gets 4,096 (prompt still asks for concise answers); an empty reply returns a clear message instead.
- Removed old Assistant-only rules from `legacy.css` (select, title colors).
- `.gitignore` now excludes the dataset, ops database, knowledge-base PDFs and test video; the 30-second `git add -A` from an editor extension no longer leaves temporary packs (0 since the change).
- Not done: true token streaming (needs a streaming `/pipeline/chat`); replies appear when complete, with the typing indicator meanwhile.
- Verification: smoke 102/102 (shell 52, map 23, analyze 14, assistant 13 incl. a real Claude + knowledge-base answer with citations), 0 console errors; screenshots in `after/phase-4/`.

**Assistant follow-ups (2026-12-23).**
- Hands-free voice mode (keeps listening, reads replies aloud, voice commands) now has its own waveform icon; the composer mic is one-shot dictation.
- **Personalize** sheet (header button in Assistant): name to be addressed by, role, response style (Brief / Balanced / Detailed), reply language, custom instructions. Stored per device (`toral.assistant.profile.v1`), sent as `personalization` with each message, and added to the triage agent's system prompt as user preferences that cannot override safety/accuracy rules. The greeting uses the name. Backend chat prompt renamed TornadoNet → TORAL.

**Phase 5 — done (2026-12-23).**
- Report (`#/report`): white paper preview on a neutral canvas (white in dark mode too) with document typography, sentence-case labels and severity swatches in the damage inventory; inspector with Source (Analyze / Map survey), Sections (toggles update the paper immediately and renumber headings), Writing (model + note on whose key is used), Ask about this report (opens the Assistant slide-over) and the IN-CORE reference. Toolbar: Write with AI · CSV · Export PDF.
- `css/print.css`: Export PDF prints only the paper (no sidebar, tab bar, menus or slide-over); letter page, sections kept together. PDF file name defaults to "TORAL damage assessment <date>".
- **Fixed:** report writing failed with a 404 because the frontend still sent the retired `claude-sonnet-4-20250514` (the backend gives the frontend's model id priority). Now `claude-opus-5-5`. `/chat` now gives Claude at least 4,096 output tokens (a 600-token request could end mid-sentence). Literal "\n" in AI report text is unescaped.
- Verification: smoke 120/120 (shell 52, map 23, analyze 14, assistant 13, personalize 8, report 10), 0 console errors; exported PDF checked (`after/phase-5/report-export.pdf`, 2 pages); screenshots in `after/phase-5/screens/`.
- Still to do (Phase 6): Gemini/Grok/GPT model ids and labels in the provider lists are stale (`gemini-1.5-pro`, `grok-2-latest`), and those keys in `.env` are invalid.

**Phase 6 — done (2026-12-23).**
- **Survey** is the new name of the first tab (was Map); `#/map`, `#/geosurvey` and other old routes are aliases. Voice "open map" still works.
- **Attach** in the Assistant composer: this page's contents (text of the current view, or the last view when on the Assistant page), a screenshot of the page (tab capture; the slide-over hides itself while capturing), the analyzed image with boxes, or an image file. Attachments ride with one message; bubbles show chips, not raw text.
- **Settings** rebuilt (System Settings style): Account, AI models (live provider status from the new `GET /ops/providers`, which checks each server key against that provider's model list and returns status only), Detection server, Voice, Appearance (theme, field mode), About. Provider labels no longer show retired model names.
- **Cases** rebuilt Mail-style: session list (search, sort, type and status filters, bulk select) beside the session detail (summary, assistant conversation, audit trail; Restore / Export).
- **Models & Data** and **Users and roles** polished: new titles, no decorative pills, sentence case, dark-mode fixes; split/model charts use blue/slate/cyan instead of purple/navy and the DS0 green.
- **Test hygiene:** test tools now stub session autosave (they had created ~350 sessions in the ops database earlier today) and the Phase 6 test deletes only sessions with its own name. Lesson recorded: the user may be using the same backend while tests run, so tests must never delete by "anything new".
- Verification: smoke 146/146 across 8 suites, 0 console errors; ops DB counts unchanged by the run; screenshots in `after/phase-6/`.
- Open: OpenAI, Gemini and xAI keys in `.env` are rejected by those providers (Settings shows this); current model ids for those providers were not verified.

**Feedback round + Phase 7 — done (2026-12-23).**
- **Models & Data removed.** The app runs the TornadoNet v1 detectors without the TORAL grading head, so the tab's numbers no longer matched the paper. Settings → About now has "Models in this app" (what actually runs) and "TORAL paper results" (labeled as the paper's: MAOE RT-DETR-L 0.60→0.56, YOLOv8l 0.70→0.58, +4.9 within-one, 7 held-out towns, 18–27 FPS) and links to github.com/crumeike/TORAL. `#/models` and the palette point there. Follow-up option: integrate the DINOv2 grading head in the backend.
- **Assistant voice:** the name from Personalize is used rarely and never to open a reply; a VOICE rule asks for colleague-like, answer-first replies with length matched to the question.
- **Attachment previews:** messages keep a ~1024 px preview of attached images (thumbnail in the bubble, click to view full size) and the attached page text (opens in a reader).
- **Chat across resets (bug):** the backend kept chat history per incident+provider in a LangGraph checkpointer, shared by Analyze and Survey and never cleared by New chat or resets. `/pipeline/chat` now accepts `history: "client"` and uses the visible conversation (last 30 turns) with a stateless graph; Analyze Reset clears its chat; New survey / live reset / new session re-render the chat. `smoke_chatflow.js` checks the whole scenario with real answers.
- **Analyze glitch:** the preview canvas was drawn at a default 500×375 and then resized to the image's aspect when boxes arrived, and the drop zone flashed in between. The preview is now sized like the result (`sizeCanvasForImage`), the empty state no longer flashes, and a "Detecting buildings…" pill shows while it runs. Measured: one on-screen size from click to boxes.
- **Survey processing steps:** quiet rings with colored icons instead of filled green discs.
- **Phase 7:** Overview empty state and calmer cards; field mode across every view (40–48 px targets, larger type); accessibility audit (`tools/a11y_audit.js`) clean on all pages (roles, names and keyboard for legacy switches/choices, labeled fields, alt text, skip link, `<main>` landmark); secondary/tertiary text raised to WCAG AA contrast in light and dark; phone map control column shortened.
- Verification: smoke 166/166 across 10 suites (incl. chat-across-resets with real answers), a11y 0 issues on 7 pages, 64 screenshots in `after/phase-7/`, ops DB unchanged by the test runs.

**Round 3 (2026-12-23).**
- **TORAL grading head in the backend** (`api/toral_pipeline.py`, model id `toral`, default in Analyze): paper RT-DETR-L detector (`toral/detectors/rtdetr-l_focal_seed42`) → square crops (1.1×, 224 px) → frozen DINOv2-large (CLS + mean patch) → TORAL head (`toral/graders/toral_argmax_seed0`) → geometric fusion with the detector's scores, argmax, [product] confidence; duplicate queries removed (IoU 0.5). Works for /predict, /predict/batch, /predict/video-frame and /predict/video-stream. Validated on the 501-image test split (`python -m api.tools.eval_toral <dataset>`): MAOE 0.677 → 0.569, exact 50.2% → 54.3%, within-one 88.0% → 91.7% (95% CI of the MAOE change −0.151 to −0.066), consistent with the paper. ~0.3 s per image warm on an M1 Max. Rows note when the grader changed the detector's call.
- **Chat correctness:** Analyze counts now describe the current image (the old running total caused "4 of 15" answers); the Analyze image goes with every message to vision-capable models (the model had "retracted" correct details when later turns lacked the image); earlier image attachments are noted in history; explicit "Ask Assistant" context wins over the page underneath; the session numbers are marked authoritative in the prompt. Ollama chat: thinking off (`reasoning=False`) and 2,048-token budget (qwen3.5 returned empty replies). `smoke_chat_rigor.js` (counts, follow-up, image on later turns, image switch, survey switch, new chat): Claude 9/9, Qwen 3.5 9B 9/9, Gemma 4 e4B 8/9 (counts buildings itself after an image switch).
- Model names without the provider in parentheses; providers show "Ready" or "Add a key" (no "Key rejected"); Settings shows one section at a time (`#/settings/<section>`); Analyze comes first and is the start page.
- **Field mode defined:** for outdoor phone/tablet use — 40–48 px targets and larger type, sunlight contrast (pure black on white), screen kept on while on Survey (Wake Lock), Survey first in the navigation and as the start page.
- Verification: 174/174 across 11 suites; TORAL test-split evaluation above.
- Pending the user's go-ahead: deleting 37 test sessions and 301 empty autosave sessions from today (34 with real content are kept).

### Round 4 (2026-12-23)
- Chat: short user messages wrapped mid-word ("Hel/lo"). Legacy `.cm.u{align-self:flex-end}` shrank the row so the 82% cap resolved against the text; now `align-self:stretch` + `width:fit-content`. Test: one-line check in smoke_personalize.
- Personalization: the name rule was so strict that the model skipped the name even on "Hello". It now answers greetings and thanks by name and leaves analytical answers unaddressed. Test: greeting reply must contain the name.
- Survey "New survey" squeezed the start panel into columns: `resetReplay` set `display:flex`; now clears to the CSS `block`. Test added to smoke_map.
- Shortcut labels follow the OS: ⌘K/⌘J/⌘,/⌘\ on Mac, Ctrl+… elsewhere (palette hints, `<kbd>`, titles). Handlers already took both. Test: smoke_keys.js, run with `SMOKE_PLATFORM=Win32` for Windows.
- TORAL boxes in Survey: `annotate()` drew 2 px lines and 0.5-scale text with no label background. It now matches the Ultralytics plotter (size-scaled lines, filled labels, dark text on DS1).
- TORAL nested-box suppression (`NESTED_FRAC = 0.85`): a box mostly inside a more confident one is dropped. Test split (501 images): predictions 2428 → 2189, precision 0.534 → 0.587, recall 0.951 → 0.941; TORAL MAOE 0.569 → 0.564 (paper comparison unchanged: −0.108). `TORAL_NESTED=0` turns it off in eval_toral.
- Assistant chat history: `GET /ops/chats` (previews from each session's latest snapshot) + a Chats sheet (top bar and side pane; grouped by day, searchable; opening one restores its session, context and model thread). The side pane gained History / Personalize / New chat; the Personalize sheet now lives at app level so it opens over any page. Test: smoke_history.js.

### Round 5 (2026-12-23)
- One box style for every model: `annotate_with_ds_colors` (TornadoNet / YOLO) now converts the Ultralytics result and calls TORAL's `annotate()`. Tags sit flush on the box edge (outside when there is room), white text on all states including DS1. The Analyze canvas (`drawDetBox`) matches: flush tag, square corners on the box side, white text.
- Survey preview: large frame viewer (`js/views/survey-viewer.js`). Click the preview, the expand button or press F: the frame takes the map area, the map becomes an inset docked in the viewer's corner (never over the frame), ←/→ step frames, Esc or clicking the inset returns. The frame element moves between panel and viewer, so replay, video and live frames all work. The panel edge drags wider (340 px to 55% of the window, remembered; double-click resets; arrow keys when focused). Long file names no longer push the panel sideways. Test: smoke_viewer.js (with load_survey.js).
- Videos: `api/tools/compare_video.py` (TornadoNet vs TORAL side by side: drive video, 8 seeded test images with ground-truth counts, whole-split totals) and `docs/redesign/tools/record_demo.py` + `demo_app.js` (screencast of Analyze → Assistant → Survey → Report with cursor and captions; backend waits sped up). Output in docs/demo/.
- Report recommendations split decimals into list items ("28.9" → "2" / "8.9"): `formatReportRecommendations` now splits only at list markers (`\s+(?=\d{1,2}\.\s)`).
- Whole test split, TornadoNet vs TORAL (docs/demo/toral_vs_tornadonet_stats.json): found 1088 vs 1284 of 1364 labelled buildings; boxes drawn 1210 vs 2189 (89.9% vs 58.7% on a labelled building); exact damage state on found buildings 55.5% vs 54.4%; mean error 0.55 vs 0.56.

### Round 6 (2026-12-23)
- No middle-dot separators in user-facing text (UI, report, videos, backend labels); rewritten as phrases. Old names in visible text: GeoSurvey → Survey, Assess → Analyze, "Map survey" → Survey.
- Report: "TORAL damage assessment" replaces the NIST header line; partners list adds Colorado State University; footer has the decision-support note and the paper's NIST disclaimer; body text justified with hyphenation; detection model shown by full name. LLM prompts no longer say "NIST engineer/report".
- Disclaimer also in Settings > About and README (new Disclaimer section). README adds CSU and drops "NIST-style".
- Analyze: a demo thumbnail only selects (ring, strip of demos on the preview, Analyze pulses); detection waits for Analyze.
- Survey: model chip under the title (opens the detection menu); TORAL is the default survey model.
- Assistant: Analyze sends per-building results with boxes; backend describes each building's position in the photo. IN-CORE thresholds (DS4 = roof-to-wall failure or >35% sheathing, no collapse needed), exact-threshold rule and "no aftershocks" added to the system prompt.
- Provider errors (out of credits, bad key, rate limit, overloaded) shown as one plain sentence in the Assistant and the report instead of raw JSON / "[object Object]".

### Round 7 (2026-12-23): report
- Header: centered TORAL logo, title, "Generated <date> at <time>". Removed the org line, the subtitle and the hidden source card.
- Event Summary: Event comes from an inspector field (saved per session, hidden when empty) with "Suggest from GPS" (backend `GET /geo/reverse` → Nominatim, server-side, generic user agent). Location (GPS centre, with place name once suggested) and Imagery captured (EXIF frame dates) appear only when known. Partners removed. "Classification" renamed Taxonomy.
- Damage Inventory: three key figures (buildings, DS3 or worse, mean damage state) and a horizontal bar chart in the IN-CORE colours, each bar labelled with count and share; prints in colour. The old "Damage Distribution Summary" card now appears only for vision-model statistics; the AI no longer writes the distribution summary.
- Footer: "Powered by TORAL" (faint) and the disclaimer. Skip link hidden in print.
- The report prompt receives Event, Location and Imagery captured and is told not to name any event, place or date not listed.

### Round 8 (2026-12-23): logic and UX pass
- Report inventory: key figures as one quiet row (no boxes); chart capped at 470 px, 10 px bars, values beside the track. Empty Event/Location/Captured rows now really hidden (`.rr[hidden]`).
- Survey: source files kept; changing the model or confidence shows "Results are from X. Re-run N frames with Y?" with a Re-run button (`SurveyRerun`). Test: smoke_rerun.js (with load_survey.js).
- Model provenance: `SR.resultsModel` / `S.resultsModel` record which model produced the results; report and Assistant name that model, not the current menu choice. Analyze says "Results are from X. Click Analyze to re-run with Y." after a model change.
- Analyze totals: results tagged per image (`addImageResults`); re-analyzing an image replaces its results instead of double counting. The Assistant describes the current image's results only.
- Cases: lists server sessions without sign-in (sign-in stays optional); Export/Restore disabled until a session is selected; plainer empty text. Automatic session names follow the session's mode.
- Overview: Frames/Images label by context; no "0 in the selected frame" when nothing is selected; charts resize when their view opens (phone chart was drawn at zero size); phone headers wrap instead of overlapping.
- Settings: section links work after load (#/settings/about); About updated (TORAL grading is in the app; Taxonomy row).
- Assistant: suggestions no longer name FEMA or compare RT-DETR-L vs YOLO11x; IN-CORE summary in the prompt no longer stops knowledge-base lookups (citations back).
- Report prompts: "emergency managers" instead of FEMA; "Compare with past tornadoes".
- Audit: 17 screenshots (desktop + phone, with data); a11y audit 0 issues on 7 views; all suites pass.

### Round 9 (2026-12-23)
- Role-based sessions: incidents gain `owner` and `device_id` (migrated in place). Visibility: admin all; reviewer all (delete only own); analyst own + unclaimed sessions from this browser; guest unclaimed sessions from this browser. Sessions saved before ownership existed: admins and reviewers only (an open legacy session is claimed by the browser at its next save). Enforced on list, detail, latest, export, delete, chat history and save (no overwriting others' sessions). Frontend sends `X-Toral-Device` (random per-browser id). Cases shows the owner to admins/reviewers. Verified with an API walk-through (self-test sessions deleted by id).
- Report inventory back to the two-column table (Total, DS0 to DS4 with count, share and a small bar, At DS3 or worse, Mean damage state); no figure captions.
- Survey model option: "TORAL, best grading".
- Assistant conversations: one per session and mode; switching model continues it; replies record their model; New chat clears it; old per-model threads stay openable from Chat history. Prompt: answer the latest message, don't revisit earlier replies unless asked or needed, current Session numbers win over older turns, only this session is visible. Test: smoke_thread.js.
- Ollama: report writing and image assessment now use Ollama's native chat API with thinking off (`_ollama_chat`); Qwen 3.5 had returned "No response." on both (answer hidden in its reasoning field) and image assessment fell from 209 s to 26 s. Ollama errors are passed through as messages. Llama 3.2 Vision removed from menus: Ollama 0.40.22 cannot load its 'mllama' architecture. Default Ollama model is now Qwen 3.5 9B (was Llama 3.2 Vision). Llama 3.1 8B added for the Assistant and reports (text only). The Assistant no longer claims an image is attached when the model can't read images.
- Local models: the current session numbers are repeated beside the latest question (Ollama only), since small models reused earlier turns' counts after an image switch. Multi-turn accuracy test: Claude 9/9, Qwen 3.5 9/9, Gemma 4 8/9 (it gives the right building count for a survey but leaves out the frame count).

### Round 10 (2026-12-24): OpenAI, Gemini and xAI ready for keys
- `api/providers/frontier.py`: one module for the three providers. With a key it reads the provider's model list (cached 1 h) and uses the newest flagship chat model unless one is chosen (Settings or OPENAI_MODEL / GEMINI_MODEL / XAI_MODEL). OpenAI and xAI get `max_completion_tokens` and no temperature (current reasoning models reject `max_tokens` and non-default temperature); Gemini gets `systemInstruction` and `inline_data` images. Errors come back as the provider's own message. Base URLs overridable.
- Report writing (`/chat`), image assessment (`/vlm`, previously "not yet supported" for these three) and the Assistant (LangChain) all use it; the Assistant gives these providers 4096 output tokens (reasoning counts against the limit).
- `GET /ops/models?provider=` (key in `X-Provider-Key` or the server .env) lists models and the default. Settings > AI models gains a model picker per provider (automatic by default; remembered per browser). Labels: OpenAI, Gemini, xAI Grok.
- Verified without real keys against a mock of the three APIs that enforces their request rules: model lists and defaults, report, image assessment and Assistant for each provider, bad-key messages, and the Settings picker driving the Assistant (smoke_frontier.js, run against a test backend with OPENAI_BASE_URL / XAI_BASE_URL / GEMINI_BASE_URL pointed at the mock and TORAL_OPS_DB at a scratch file).
- `TORAL_OPS_DB` sets the database file (tests and other deployments). Ollama fallback model is Qwen 3.5 everywhere.
- Llama 3.1 8B: multi-turn accuracy test 9/9.

### Round 11 (2026-12-24): local models and visible reasoning
- Menus: Llama 3.1 removed (text only). Added Qwen3-VL 8B Instruct (`qwen3-vl:8b-instruct`, vision + tools): image assessment 43 s, report 2 s, Assistant 19 s. The default `qwen3-vl:8b` tag thinks even when told not to and returned empty answers, so it was removed in favour of the instruct tag.
- Reasoning ("Thought for N s", collapsed above the answer, saved with the conversation): Claude returns a summarized trace (`thinking: adaptive, display: summarized`); local thinking models (Qwen 3.5) return their full reasoning. Personalize: "Show reasoning" (on) and "Let local models think" (off; about 7x slower: 143 s vs ~20 s). Reasoning is requested from an Ollama model only if `/api/show` lists a thinking capability (asking one without it is an error). OpenAI / Gemini / xAI: not shown yet. Test: smoke_thinking.js.
- Knowledge base (api/rag/corpus/standards.py, rapid_assessment.py) aligned with the app's IN-CORE matrix: DS3 had listed ">35% sheathing" and "roof-to-wall failure", which are DS4; DS1/DS2 sheathing wording also corrected. Found because the reasoning trace showed the assistant noticing the conflict. The index rebuilds automatically (fingerprinted cache).

### Round 12 (2026-12-24): a trustworthy, streaming Assistant
- Knowledge base: the eight hand-written notes in api/rag/corpus had invented specifics presented under official-sounding sources (fragility medians per archetype, repair-cost ratios, archetype eras and EF thresholds for T1–T19, state code-adoption dates, connector capacities, a "32 fatalities" Mayfield figure, confidence-calibration thresholds, "TORAL" YOLO11n). Rewritten to sourced content only: model_context from the TORAL and TornadoNet papers (TORAL vs TornadoNet naming, results, dataset, VLM finding, limitations, the app's own test-split check); standards = Table S2 exactly; archetypes/fragility/codes/reconnaissance reduced to what the sources support, pointing to the primary PDFs; reporting labelled as TORAL's own guidance; rapid_assessment consistent with the matrix and ATC-20 placard definitions without an invented DS mapping. The TORAL paper and supplement PDFs were added (docs/knowledge_base, git-ignored).
- Prompt: figures only from session data or retrieved documents; links only from retrieved sources; TORAL vs TornadoNet naming. Survey questions now get per-building detail (damage state, confidence, frame, GPS), sorted most severe first.
- Streaming: `stream: true` on /pipeline/chat returns NDJSON (thinking / status / text deltas, then a final "done" with the full reply and citations). The page shows reasoning live under "Thinking N s" (pulsing thought icon), collapses it to "Thought for N s" when the answer starts, and writes the answer as it arrives; text written before a tool call is folded into the reasoning.
- Reasoning UI: lightbulb "thought" icon, chevron, quieter text. "Think" chip in the composer (Claude on by default; local thinking models off by default; hidden where reasoning can't be shown). The Personalize switches were removed.
- Knowledge-base index: cached per document (data/rag_cache/units), so editing one note or adding one PDF embeds only that document; chats never wait for a rebuild (the Assistant says the knowledge base is loading instead).
- Asset cache-busting: every local CSS/JS link carries ?v=<version>; bump it on each release.
- Streaming fixes: the inner ReAct agent and plain LLM calls now receive the node's RunnableConfig, so their stream events reach the outer stream as they happen (before, the tool path arrived all at the end). After a tool call Claude's API itself sends the answer in one burst; the page reveals bursts at a capped rate (finishing within about 1.5 s). A late repaint no longer wipes the final reply's source chips. Answers given from knowledge-base passages placed in the prompt now cite them; PDF sources show the document name, never a local path.
- Multi-turn accuracy after these changes: Claude 9/9, Qwen 3.5 9/9, Qwen3-VL 8B Instruct 9/9.
- Think = reason, not "show reasoning". Claude Opus 5.5 always reasons, so Think sets its effort (on: high, off: low); its reasoning summary is always shown. Local thinking models (Qwen 3.5, Gemma 4) reason only when Think is on (off by default). Any reasoning a model produces is shown; the separate show setting is gone. Payload field `think` (old `show_thinking` still accepted).
- Composer chips (Knowledge, Web, Think) are icon-only with tooltips and aria-labels.
- Answer reveal is steady (about 480 characters a second, up to about 4 s for long answers), since Claude's API returns post-tool answers in one burst.
- Composer toggles: 32 px circles matching the other composer icon buttons; 18 px icons; off = plain secondary icon, on = accent icon on a soft accent circle; focus ring; extra space before the model picker. Legacy .rag-toggle sizing (38 px pill, 14 px icon at reduced opacity) no longer leaks in.

### Round 13 (2026-12-24)
- Streaming tidy-up: `tidyPartialMarkdown` hides formatting still being typed (trailing markers, an unpaired **, * or `, a half-written link) during the reveal; list bullets and underscores in file names are left alone. Unit-checked on 11 cases.
- Built-in report writing (no AI, works offline): "Built-in (no AI, works offline)" in the report's Writing menu. Narrative and recommendations come from TORAL's results (counts, per-building damage states and confidence, frames), the IN-CORE T1–T5 criteria (Table S2), and the event, location and capture date. It is also the automatic fallback when an AI model has no key or fails, so the report is never left empty. The narrative heading is now "Damage Narrative". Test: smoke_builtin.js (with load_survey.js).
- Archetypes: no open source with the T1–T19 table was found (Memari et al. 2018, J. Struct. Eng., doi 10.1061/(ASCE)ST.1943-541X.0002047, is paywalled; IN-CORE's Joplin example uses a different building-type numbering). The knowledge base now cites Memari et al. 2018 as the authoritative definition; add its table verbatim when the paper is available.

### Round 14 (2026-12-24): commit preparation and security

- Repository hygiene: `.gitattributes` keeps LF everywhere; CRLF working copies normalized (`LICENSE` was line endings only; a stray CR made git treat `api/main.py` as binary). The stray pip-output file `27.0` is removed. Demo videos, the test split images and labels, and the before/after screenshots are ignored.
- Accounts: built-in account passwords come from `.env` (`TORAL_ADMIN_PASSWORD` and the others). A fresh install with none set creates `admin` with a random password printed once in the server log; an existing account still on an old default is switched to the `.env` password, or a warning is logged. The demo-account buttons and their passwords are gone from the sign-in sheet.
- Passwords are stored as salted PBKDF2-SHA256 (600,000 iterations); old SHA-256 hashes upgrade at the next sign-in. New passwords need 8 characters.
- CORS: only this machine (localhost, any port) and the app opened from disk by default; `TORAL_CORS_ORIGINS` lists hosted sites.
- `TORAL_REQUIRE_SIGNIN=1` for shared servers: Cases, chat history and session saves need an account; the app says so instead of showing an error, and guests keep work in their browser.
- Tests: `sec_test` (25 checks on throwaway servers and databases); smoke shell 49, phase6 16, history 12, report 15, assistant 13, builtin 8 all pass. Sign-in tests read passwords from `.env` via `__fillLogin`.
- AI request guard (`api/guard.py`): with `TORAL_REQUIRE_SIGNIN=1`, `/vlm`, `/chat`, `/pipeline/chat` and `/pipeline/assess` refuse guests who would spend the server's provider keys (own key, Ollama and TORAL still work), and limit each signed-in user to `TORAL_AI_LIMIT_PER_HOUR` such requests (default 60; admins exempt). The app sends the sign-in token on AI requests to its own server only, and says "Sign in to use … on this server" instead of "needs an API key". Tests: `security_check.py` 33/33, `smoke_guard.js` 5/5.
- `TORAL_SERVER_KEYS=off`: the server ignores every provider key in `.env` (Anthropic, OpenAI, Gemini, xAI, Tavily) for everyone, via `guard.server_key()`; users bring their own key, and TORAL, the built-in report and Ollama need none. The LangChain clients are stopped from reading the key from the environment themselves. `security_check.py` 38/38.

### Round 15 (2026-12-24): auto-generated reports, license, acknowledgments
- Auto-generate report (Settings) now works: after an Analyze run, a survey folder or re-run, a video survey or a live survey, the built-in writer writes that session's report (instant, offline, no AI call). A toast offers "Open report" unless the report is already on screen. The setting is saved.
- Analyze and Survey keep their own report text (`reportDraft`), saved with the session and restored when the report's source switches; a report written before newer results is marked out of date. Fixes one session's narrative showing beside the other's numbers.
- Removed the "Show confidence scores" placeholder switch. Toasts can carry an action button.
- License: AGPL-3.0 (copyright Robinson Umeike). About panel: partner names removed; license, app source and research code links added.
- README: badges (paper arXiv 2603.11557, checkpoints, license), acknowledgment adapted from the paper, citation with the arXiv ID.
- Tests: `smoke_autoreport.js` 26/26 (run joined with load_survey.js); shell, report, phase6, history, map, viewer, rerun, builtin all pass. The Claude checks fail only because the server's Anthropic account is out of credits.
