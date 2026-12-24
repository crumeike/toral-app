const APP_SNAPSHOT_KEY='tornadonet.app.snapshot.v1';
const APP_PREFS_KEY='tornadonet.app.prefs.v1';
const APP_ACCESS_KEY='tornadonet.app.access.v1';
const REMOTE_ENDPOINT_URL='https://chatroom-passerby-caregiver.ngrok-free.dev';

// Patch global fetch to add ngrok-skip-browser-warning on all requests to the backend
(function(){
  const _fetch = window.fetch;
  window.fetch = function(input, init={}) {
    const url = typeof input === 'string' ? input : (input?.url || '');
    if (url.includes('ngrok')) {
      init = {...init, headers: {'ngrok-skip-browser-warning':'1', ...(init.headers||{})}};
    }
    // AI requests to the TORAL server carry the sign-in token: a shared server (TORAL_REQUIRE_SIGNIN)
    // lets only signed-in users spend its provider keys. Never sent to other hosts (Groq, Ollama).
    try {
      const api = (document.getElementById('api-url')?.value || '').trim().replace(/\/+$/, '');
      const tok = (typeof AUTH !== 'undefined' && AUTH.token) || sessionStorage.getItem('tornadonet.auth.token') || '';
      if (tok && api && url.startsWith(api + '/') && /^\/(vlm|chat|pipeline\/(chat|assess))(\?|$)/.test(url.slice(api.length))
          && !(init.headers && (init.headers.Authorization || init.headers.authorization))) {
        init = {...init, headers: {...(init.headers||{}), 'Authorization': `Bearer ${tok}`}};
      }
    } catch (_) {}
    return _fetch.call(this, input, init);
  };
})();
const OPS={incidentId:'',incidentTitle:'',reviewStatus:'draft',lastSavedAt:'',lastSyncAt:'',pendingSync:false,offlineMode:false,lastError:''};
const AUTH={token:'',user:null,expiresAt:'',users:[],managedUsers:[],selectedUser:'',selectedIncidentId:'',incidents:[],incidentDetail:null,selectedIncidents:new Set()};
const CASE_FILTER={q:'',ctx:'all',status:'all',sort:'updated_desc'};
const S={view:'assess',model:'toral',mLabel:'TORAL',provider:'claude',imgs:0,buildings:0,results:[],chat:[],keys:{},vlmOn:false,detBoxes:[],activeBox:-1,_img:null,videoUrl:null,videoFrames:[],videoFrameIdx:0,activeContext:'assess',_activeFileIdx:0,vlmAssessments:[]};
const SR={results:[],buildings:0,imgs:0,chat:[],detBoxes:[],activeBox:-1,_img:null,vlmHtml:'',vlmParsed:[],vlmAssessments:[],frameLabel:'No survey frame selected',reportTitle:'Survey',aggregateResults:[],totalBuildings:0,currentFrameResults:[],currentFrameBuildings:0,replay:null};
let sidebarCollapsed = false;
let svVlmOn = false;
const MOCK={
  rtdetr:[{ds:'DS0',conf:.94,c:'#4a9e6b',bg:'#e1f5ee',tc:'#085041'},{ds:'DS2',conf:.81,c:'#e8883a',bg:'#faece7',tc:'#4a1b0c'},{ds:'DS3',conf:.88,c:'#d44e2a',bg:'#fcebeb',tc:'#7a1f1f'},{ds:'DS1',conf:.76,c:'#f0c040',bg:'#faeeda',tc:'#633806'}],
  yolo11x:[{ds:'DS0',conf:.91,c:'#4a9e6b',bg:'#e1f5ee',tc:'#085041'},{ds:'DS3',conf:.84,c:'#d44e2a',bg:'#fcebeb',tc:'#7a1f1f'},{ds:'DS2',conf:.79,c:'#e8883a',bg:'#faece7',tc:'#4a1b0c'},{ds:'DS4',conf:.72,c:'#8b1a1a',bg:'#fcebeb',tc:'#faeeda'}],
  yolo11n:[{ds:'DS1',conf:.82,c:'#f0c040',bg:'#faeeda',tc:'#633806'},{ds:'DS0',conf:.89,c:'#4a9e6b',bg:'#e1f5ee',tc:'#085041'},{ds:'DS2',conf:.71,c:'#e8883a',bg:'#faece7',tc:'#4a1b0c'}]
};
const DSC={DS0:'#4a9e6b',DS1:'#e6b800',DS2:'#e8883a',DS3:'#d44e2a',DS4:'#8b1a1a'};
const PROVIDERS={
  claude:{label:'Claude', assistant:'Claude', status:'Claude ready', key:'claude', model:'claude-opus-5-5', requiresKey:true},
  gpt4o:{label:'OpenAI', assistant:'OpenAI', status:'OpenAI ready', key:'openai', model:'', requiresKey:true},
  gemini:{label:'Gemini', assistant:'Gemini', status:'Gemini ready', key:'gemini', model:'', requiresKey:true},
  grok:{label:'xAI Grok', assistant:'Grok', status:'Grok ready', key:'grok', model:'', requiresKey:true},
  ollama:{label:'Ollama', assistant:'Ollama', status:'Ollama ready', key:'', model:'qwen3.5:9b', requiresKey:false}
};
const OLLAMA_MODEL_DEFAULT='qwen3.5:9b';
function normalizeProvider(provider){
  const raw = (provider || '').trim();
  const clean = raw.toLowerCase();
  if (clean.startsWith('ollama:')) return 'ollama';
  return ({openai:'gpt4o',gpt:'gpt4o','gpt-4o':'gpt4o',llava:'ollama',llama:'ollama'}[clean] || raw || 'claude');
}
function providerMeta(provider){
  return PROVIDERS[normalizeProvider(provider)] || PROVIDERS.claude;
}
// OpenAI / Gemini / xAI: the model chosen in Settings, or '' to let the server pick the newest suitable one.
function chosenModel(provider){
  const p = normalizeProvider(provider);
  if (['gpt4o','gemini','grok'].includes(p)) return localStorage.getItem('toral.model.' + p) || '';
  return providerMeta(p).model;
}
function providerDisplayName(provider, field='label'){
  const meta = providerMeta(provider);
  return meta[field] || meta.label;
}
// Hosted providers can use a key typed in Settings or one configured on the server (.env).
let SERVER_KEYS = {};
// A hosted server can require an account for saved sessions (TORAL_REQUIRE_SIGNIN on the server).
let SERVER_SIGNIN = false;
function providerMissingKey(provider, key){
  const signedIn = !!(AUTH.token || sessionStorage.getItem('tornadonet.auth.token'));
  return providerRequiresKey(provider) && !key && !(SERVER_KEYS[normalizeProvider(provider)] && (!SERVER_SIGNIN || signedIn));
}
// True when the server has this provider's key but only lets signed-in users spend it.
function serverKeyNeedsSignIn(provider){
  return !!(SERVER_SIGNIN && SERVER_KEYS[normalizeProvider(provider)] && !(AUTH.token || sessionStorage.getItem('tornadonet.auth.token')));
}
async function refreshServerKeys(url){
  try {
    const r = await fetch(`${url}/ops/config`);
    if (r.ok) { const c = await r.json(); SERVER_KEYS = c.server_keys || {}; SERVER_SIGNIN = !!c.signin_required; }
  } catch (_) {}
}
function providerRequiresKey(provider){
  return providerMeta(provider).requiresKey;
}
function getProviderKey(provider){
  const keyField = providerMeta(provider).key;
  return keyField ? (S.keys[keyField] || document.getElementById(`k-${keyField}`)?.value.trim() || '') : '';
}
function setProviderSelects(provider){
  const normalized = normalizeProvider(provider);
  ['vlm-sel','sv-vlm-sel','asst-sel','rpt-model-sel'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const value = (id === 'asst-sel' || id === 'rpt-model-sel') && normalized === 'ollama' ? `ollama:${getOllamaModel('chat')}` : normalized;
    if (Array.from(el.options).some(opt => opt.value === value)) el.value = value;
  });
  syncOllamaModelVisibility();
  updateReportModelNote?.();
}
function getOllamaModel(scope='vlm'){
  if (scope === 'chat') {
    const assistantValue = document.getElementById('asst-sel')?.value || '';
    if (assistantValue.startsWith('ollama:')) return assistantValue.slice('ollama:'.length);
    return OLLAMA_MODEL_DEFAULT;
  }
  const id = scope === 'survey' ? 'sv-ollama-vlm-model' : 'ollama-vlm-model';
  return document.getElementById(id)?.value || OLLAMA_MODEL_DEFAULT;
}
function setSelectValue(id, value, fallback='claude'){
  const el = document.getElementById(id);
  if (!el) return;
  if (Array.from(el.options).some(opt => opt.value === value)) {
    el.value = value;
    return;
  }
  const normalized = normalizeProvider(value);
  const normalizedValue = normalized === 'ollama' ? `ollama:${getOllamaModel('chat')}` : normalized;
  el.value = Array.from(el.options).some(opt => opt.value === normalizedValue) ? normalizedValue : fallback;
}
function ollamaModelQuery(provider, scope='vlm'){
  const p = normalizeProvider(provider);
  if (p === 'ollama') return `&model=${encodeURIComponent(getOllamaModel(scope))}`;
  const m = chosenModel(p);                  // OpenAI / Gemini / xAI model from Settings ('' = automatic)
  return m && ['gpt4o','gemini','grok'].includes(p) ? `&model=${encodeURIComponent(m)}` : '';
}
function syncOllamaModelVisibility(){
  const pairs = [
    ['vlm-sel','ollama-vlm-model'],
    ['sv-vlm-sel','sv-ollama-vlm-model'],
  ];
  pairs.forEach(([providerId, modelId]) => {
    const providerEl = document.getElementById(providerId);
    const modelEl = document.getElementById(modelId);
    if (providerEl && modelEl) modelEl.style.display = normalizeProvider(providerEl.value) === 'ollama' ? '' : 'none';
  });
}
function setEndpointMode(mode='local', opts={}){
  const endpointMode = mode === 'remote' ? 'remote' : 'local';
  document.getElementById('endpoint-mode-local')?.classList.toggle('active', endpointMode === 'local');
  document.getElementById('endpoint-mode-remote')?.classList.toggle('active', endpointMode === 'remote');
  document.getElementById('endpoint-local-panel')?.classList.toggle('active', endpointMode === 'local');
  document.getElementById('endpoint-remote-panel')?.classList.toggle('active', endpointMode === 'remote');
  const apiInput = document.getElementById('api-url');
  if (apiInput && opts.updateUrl !== false) {
    apiInput.value = endpointMode === 'remote' ? REMOTE_ENDPOINT_URL : 'http://localhost:8000';
  }
  if (opts.save !== false) saveUiPrefs?.();
  if (opts.updateUrl !== false && typeof autoConnect === 'function') autoConnect();
}

function getSurveyModelKey(){
  const val = document.getElementById('sv-model')?.value || 'yolo11n';
  return {'rtdetr-ord':'rtdetr', yolo11x:'yolo11x', yolo11n:'yolo11n', toral:'toral'}[val] || 'yolo11n';
}
function getActiveData(){
  return S.activeContext === 'survey' ? SR : S;
}
function getSurveyAggregateResults(){
  return Array.isArray(SR.aggregateResults) && SR.aggregateResults.length ? SR.aggregateResults : (Array.isArray(SR.results) ? SR.results : []);
}
function getSurveyAggregateBuildings(){
  return Number.isFinite(SR.totalBuildings) && SR.totalBuildings > 0 ? SR.totalBuildings : getSurveyAggregateResults().length;
}
function getSurveyCurrentFrameResults(){
  return Array.isArray(SR.currentFrameResults) && SR.currentFrameResults.length ? SR.currentFrameResults : (Array.isArray(SR.results) ? SR.results : []);
}
function getSurveyCurrentFrameBuildings(){
  return Number.isFinite(SR.currentFrameBuildings) ? SR.currentFrameBuildings : getSurveyCurrentFrameResults().length;
}
function getContextResults(ctx = getActiveData(), scope = 'default'){
  if (ctx === SR) return scope === 'frame' ? getSurveyCurrentFrameResults() : getSurveyAggregateResults();
  return Array.isArray(ctx?.results) ? ctx.results : [];
}
function getContextBuildings(ctx = getActiveData(), scope = 'default'){
  if (ctx === SR) return scope === 'frame' ? getSurveyCurrentFrameBuildings() : getSurveyAggregateBuildings();
  return Number.isFinite(ctx?.buildings) ? ctx.buildings : 0;
}
function getActiveContextLabel(){
  return S.activeContext === 'survey' ? 'Survey' : 'Analyze';
}
function getActiveModelLabel(){
  return S.activeContext === 'survey'
    ? ({ toral: 'TORAL', 'rtdetr-ord': 'RT-DETR-L + Ordinal', yolo11x: 'YOLO11x', yolo11n: 'YOLO11n' }[SR.resultsModel || document.getElementById('sv-model')?.value] || 'TORAL')
    : ({ toral: 'TORAL', rtdetr: 'RT-DETR-L + Ordinal', yolo11x: 'YOLO11x', yolo11n: 'YOLO11n' }[S.resultsModel] || S.mLabel);
}
function makeIncidentId(){
  return `inc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;
}
function getAccessMode(){
  return sessionStorage.getItem(APP_ACCESS_KEY) || '';
}
function setAccessMode(mode){
  if (mode) sessionStorage.setItem(APP_ACCESS_KEY, mode);
  else sessionStorage.removeItem(APP_ACCESS_KEY);
}
function hasAppAccess(){
  return !!AUTH.token || getAccessMode() === 'guest';
}
function openAccessGate(){
  clearAccessInputs();
  document.getElementById('access-gate')?.classList.remove('hidden');
  document.querySelector('.app')?.classList.add('auth-locked');
}
function closeAccessGate(){
  document.getElementById('access-gate')?.classList.add('hidden');
  document.querySelector('.app')?.classList.remove('auth-locked');
}
function clearAccessInputs(){
  ['gate-auth-username','gate-auth-password'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  _loginShowError('gate', null);
}
function syncAccessInputs(){
  clearAccessInputs();
}
function updateAssessAssistantButtonState(){
  const btn = document.getElementById('assess-asst-btn');
  if (!btn) return;
  btn.style.display = S.vlmOn ? 'inline-flex' : 'none';
}
function formatSessionStamp(d = new Date()){
  return d.toLocaleString([], { month:'short', day:'numeric', year:'numeric', hour:'2-digit', minute:'2-digit', hour12: false });
}
function getSessionContextLabel(){
  return S.activeContext === 'survey' ? 'Field survey' : 'Damage assessment';
}
function ensureIncidentMeta(){
  if (!OPS.incidentId) OPS.incidentId = makeIncidentId();
  if (!OPS.incidentTitle) {
    OPS.incidentTitle = `${getSessionContextLabel()} (${formatSessionStamp()})`;
    return;
  }
  // An automatic name follows the session's mode (a session started on Analyze that becomes a survey
  // is listed as a survey). Names the user typed are never changed.
  const auto = /^(Damage assessment|Field survey) \((.+)\)$/.exec(OPS.incidentTitle);
  if (auto && auto[1] !== getSessionContextLabel()) OPS.incidentTitle = `${getSessionContextLabel()} (${auto[2]})`;
}
function getOpsSummary(){
  ensureIncidentMeta();
  return {
    incidentId: OPS.incidentId,
    incidentTitle: OPS.incidentTitle,
    reviewStatus: OPS.reviewStatus || 'draft',
    lastSavedAt: OPS.lastSavedAt || '',
    lastSyncAt: OPS.lastSyncAt || '',
    offlineMode: !!OPS.offlineMode,
  };
}
function buildPersistedReplayFrames(){
  if (!Array.isArray(RP?.frames) || !RP.frames.length) return [];
  return RP.frames.map((frame, idx) => ({
    name: frame.name || `Frame ${idx + 1}`,
    lat: Number.isFinite(frame.lat) ? frame.lat : null,
    lon: Number.isFinite(frame.lon) ? frame.lon : null,
    hasGps: !!frame.hasGps,
    ts: Number.isFinite(frame.ts) ? frame.ts : (Number.isFinite(frame.timestampSec) ? frame.timestampSec : null),
    detections: Array.isArray(frame.detections) ? frame.detections.map(det => ({
      ds: det.ds,
      conf: Number.isFinite(det.conf) ? det.conf : 0,
      c: det.c || DSC[det.ds] || '#888',
    })) : [],
    annotatedB64: idx === RP.currentIdx ? (frame.annotatedB64 || null) : null,
    originalB64: idx === RP.currentIdx ? (frame.originalB64 || null) : null,
  }));
}
function getSurveyReplaySnapshot(){
  const frames = buildPersistedReplayFrames();
  if (!frames.length) return null;
  return {
    frames,
    currentIdx: Number.isInteger(RP.currentIdx) && RP.currentIdx >= 0 ? RP.currentIdx : 0,
    activeTile: RP.activeTile || 'street',
    dsHidden: Array.from(RP.dsHidden || []),
    gpsTrack: Array.isArray(RP.gpsTrack) ? RP.gpsTrack.map(pt => ({
      lat: Number.isFinite(pt.lat) ? pt.lat : null,
      lon: Number.isFinite(pt.lon) ? pt.lon : null,
      ts: Number.isFinite(pt.ts) ? pt.ts : null,
      relSec: Number.isFinite(pt.relSec) ? pt.relSec : null,
    })).filter(pt => Number.isFinite(pt.lat) && Number.isFinite(pt.lon)) : [],
    isVideoMode: !!RP.isVideoMode,
    mapCenter: RP.map ? (c => c ? { lat: c.lat, lng: c.lng } : null)(RP.map.getCenter()) : null,
    mapZoom: RP.map && Number.isFinite(RP.map.getZoom()) ? RP.map.getZoom() : null,
  };
}
function buildPersistableContext(ctx){
  if (ctx === SR) {
    return {
      imgs: SR.imgs || 0,
      buildings: SR.buildings || 0,
      chat: Array.isArray(SR.chat) ? SR.chat.slice(-30) : [],
      chatThreads: pruneChatThreads(SR.chatThreads),
      frameLabel: SR.frameLabel || 'No survey frame selected',
      reportTitle: SR.reportTitle || 'Survey',
      results: Array.isArray(SR.results) ? SR.results : [],
      aggregateResults: Array.isArray(SR.aggregateResults) ? SR.aggregateResults : [],
      totalBuildings: SR.totalBuildings || 0,
      currentFrameResults: Array.isArray(SR.currentFrameResults) ? SR.currentFrameResults : [],
      currentFrameBuildings: SR.currentFrameBuildings || 0,
      vlmHtml: SR.vlmHtml || '',
      vlmParsed: Array.isArray(SR.vlmParsed) ? SR.vlmParsed : [],
      vlmAssessments: Array.isArray(SR.vlmAssessments) ? SR.vlmAssessments : [],
      replay: getSurveyReplaySnapshot(),
      reportEvent: SR.reportEvent || '',
      activeThreadKey: SR.activeThreadKey || '',
      resultsModel: SR.resultsModel || '',
      reportPlace: SR.reportPlace || '',
      reportDraft: SR.reportDraft || null,
    };
  }
  return {
    imgs: S.imgs || 0,
    buildings: S.buildings || 0,
    chat: Array.isArray(S.chat) ? S.chat.slice(-30) : [],
    chatThreads: pruneChatThreads(S.chatThreads),
    results: Array.isArray(S.results) ? S.results : [],
    vlmAssessments: Array.isArray(S.vlmAssessments) ? S.vlmAssessments : [],
    reportEvent: S.reportEvent || '',
    activeThreadKey: S.activeThreadKey || '',
    resultsModel: S.resultsModel || '',
    reportDraft: S.reportDraft || null,
  };
}
function serializeAppState(){
  ensureIncidentMeta();
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    ops: getOpsSummary(),
    ui: {
      view: S.view,
      activeContext: S.activeContext,
      model: S.model,
      modelLabel: S.mLabel,
      provider: document.getElementById('asst-sel')?.value || 'claude',
      surveyModel: document.getElementById('sv-model')?.value || 'yolo11n',
    },
    assess: buildPersistableContext(S),
    survey: buildPersistableContext(SR),
  };
}
function applyPersistedContext(target, data){
  if (!data || typeof data !== 'object') return;
  const keys = Object.keys(data);
  keys.forEach(key => { target[key] = data[key]; });
}
function applyAppState(snapshot){
  if (!snapshot || typeof snapshot !== 'object') return;
  if (snapshot.ops) {
    OPS.incidentId = snapshot.ops.incidentId || OPS.incidentId;
    OPS.incidentTitle = snapshot.ops.incidentTitle || OPS.incidentTitle;
    OPS.reviewStatus = snapshot.ops.reviewStatus || OPS.reviewStatus;
    OPS.lastSavedAt = snapshot.ops.lastSavedAt || OPS.lastSavedAt;
    OPS.lastSyncAt = snapshot.ops.lastSyncAt || OPS.lastSyncAt;
    OPS.offlineMode = !!snapshot.ops.offlineMode;
  }
  if (snapshot.ui) {
    S.view = snapshot.ui.view || S.view;
    S.activeContext = snapshot.ui.activeContext || S.activeContext;
    S.model = snapshot.ui.model || S.model;
    S.mLabel = snapshot.ui.modelLabel || S.mLabel;
    S.provider = snapshot.ui.provider || S.provider;
  }
  applyPersistedContext(S, snapshot.assess || {});
  applyPersistedContext(SR, snapshot.survey || {});
  document.getElementById('vlm-tog')?.classList.toggle('on', !!S.vlmOn);
  document.getElementById('vlm-config')?.classList.toggle('hidden', !S.vlmOn);
  updateAssessAssistantButtonState();
  updateStatusBarCount();
}
function restoreSurveyReplayFromSnapshot(snapshot = null){
  const replay = snapshot?.survey?.replay || SR.replay || null;
  if (!replay || !Array.isArray(replay.frames) || !replay.frames.length) return false;
  initReplayMap();
  SR.replay = replay;
  RP.isVideoMode = !!replay.isVideoMode;
  RP.gpsTrack = Array.isArray(replay.gpsTrack) ? replay.gpsTrack.map(pt => ({ ...pt })) : [];
  RP.frames = replay.frames.map((frame, idx) => ({
    file: null,
    name: frame.name || `Frame ${idx + 1}`,
    detections: Array.isArray(frame.detections) ? frame.detections.map(det => ({ ...det })) : [],
    annotatedB64: frame.annotatedB64 || null,
    originalB64: frame.originalB64 || null,
    lat: Number.isFinite(frame.lat) ? frame.lat : null,
    lon: Number.isFinite(frame.lon) ? frame.lon : null,
    hasGps: !!frame.hasGps,
    ts: Number.isFinite(frame.ts) ? frame.ts : null,
  }));
  RV.storedFrames = RP.frames.map(frame => ({
    annotatedB64: frame.annotatedB64 || null,
    originalB64: frame.originalB64 || null,
    detections: Array.isArray(frame.detections) ? frame.detections.map(det => ({ ...det })) : [],
    lat: frame.lat,
    lon: frame.lon,
    hasGps: !!frame.hasGps,
    timestampSec: Number.isFinite(frame.ts) ? frame.ts : 0,
  }));
  RP.currentIdx = Number.isInteger(replay.currentIdx) ? Math.max(0, Math.min(replay.currentIdx, RP.frames.length - 1)) : 0;
  RP.dsHidden = new Set(Array.isArray(replay.dsHidden) ? replay.dsHidden : []);
  document.getElementById('rp-upload-zone').style.display = 'none';
  document.getElementById('rp-survey-page').style.display = 'block';
  document.getElementById('live-survey-bar').style.display = 'none';
  document.getElementById('sv-mode-replay')?.classList.add('active');
  document.getElementById('sv-mode-live')?.classList.remove('active');
  document.getElementById('rp-prog-detail').style.display = 'none';
  document.getElementById('rp-prog-bar-wrap').style.display = 'none';
  document.getElementById('rp-stats-row').style.display = 'grid';
  document.getElementById('rp-split').style.display = 'grid';
  document.getElementById('rp-playbar').style.display = 'flex';
  document.getElementById('rp-reset-btn').style.display = 'inline-flex';
  document.getElementById('rp-upload-btn').style.display = 'none';
  document.getElementById('rp-speed').style.display = '';
  document.getElementById('rp-video-badge').style.display = replay.isVideoMode ? 'inline-flex' : 'none';
  rpSetStage('ready');
  rpSetResetEnabled(true);
  const total = RP.frames.length;
  const totalBuildings = RP.frames.reduce((sum, frame) => sum + (frame.detections?.length || 0), 0);
  const criticalCount = RP.frames.reduce((sum, frame) => sum + (frame.detections || []).filter(det => det.ds === 'DS3' || det.ds === 'DS4').length, 0);
  const gpsCount = RP.frames.filter(frame => frame.hasGps).length;
  SR.imgs = total;
  SR.aggregateResults = RP.frames.flatMap(frame => (frame.detections || []).map(det => ({ ...det })));
  SR.totalBuildings = totalBuildings;
  document.getElementById('rps-frames').textContent = String(total);
  document.getElementById('rps-bldg').textContent = String(totalBuildings);
  document.getElementById('rps-crit').textContent = String(criticalCount);
  document.getElementById('rps-gps').textContent = total ? `${Math.round((gpsCount / total) * 100)}%` : '0%';
  document.getElementById('rps-bldg-lbl').textContent = 'Buildings';
  document.getElementById('rps-crit-lbl').textContent = 'DS3-DS4';
  document.getElementById('rp-gps-warn').style.display = gpsCount === 0 && !RP.gpsTrack.length ? 'block' : 'none';
  document.getElementById('rp-scrubber').max = Math.max(total - 1, 0);
  document.getElementById('rp-scrubber').value = Math.max(RP.currentIdx, 0);
  rpFillScrubber(document.getElementById('rp-scrubber'));
  const frameInput = document.getElementById('rp-frame-input');
  if (frameInput) { frameInput.max = total; frameInput.value = Math.max(RP.currentIdx + 1, 1); }
  document.getElementById('rp-counter').textContent = `/ ${total}`;
  if (SR.vlmHtml) {
    document.getElementById('rp-vlm-output').innerHTML = SR.vlmHtml;
    if (svVlmOn) document.getElementById('rp-vlm-card').classList.remove('hidden');
  } else {
    document.getElementById('rp-vlm-output').innerHTML = '<div class="sv-output-empty"><svg viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg>Click "Analyze Current Frame" to run T1–T5 structural assessment</div>';
    document.getElementById('rp-vlm-card').classList.add('hidden');
  }
  rpBuildMapOverlays();
  if (replay.activeTile) rpSetTileLayer(replay.activeTile);
  ['DS0','DS1','DS2','DS3','DS4'].forEach(ds => {
    const chk = document.getElementById(`rp-dsf-${ds}`);
    if (chk) chk.classList.toggle('on', !RP.dsHidden.has(ds));
  });
  rpApplyDSFilter();
  rpShowFrame(RP.currentIdx);
  // Restore exact viewport last — overrides fitBounds + panTo from the calls above
  if (replay.mapCenter && Number.isFinite(replay.mapZoom) && RP.map) {
    RP.map.setView([replay.mapCenter.lat, replay.mapCenter.lng], replay.mapZoom, { animate: false });
  }
  return true;
}
function saveLocalSnapshot(){
  try {
    const snapshot = serializeAppState();
    OPS.lastSavedAt = snapshot.savedAt;
    localStorage.setItem(APP_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch (e) {
    console.warn('Local snapshot save failed:', e);
  }
}
function restoreLocalSnapshot(){
  try {
    const raw = localStorage.getItem(APP_SNAPSHOT_KEY);
    if (!raw) return;
    applyAppState(JSON.parse(raw));
  } catch (e) {
    console.warn('Local snapshot restore failed:', e);
  }
}
// A random id for this browser, so guests see the sessions they made here (and only those).
function getDeviceId(){
  let id = localStorage.getItem('toral.device.id');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
    localStorage.setItem('toral.device.id', id);
  }
  return id;
}
function buildOpsHeaders(contentType = true){
  const headers = { 'X-Toral-Device': getDeviceId() };
  if (contentType) headers['Content-Type'] = 'application/json';
  const adminToken = sessionStorage.getItem('tornadonet.ops.token') || '';
  const authToken = AUTH.token || sessionStorage.getItem('tornadonet.auth.token') || '';
  if (adminToken) headers['X-App-Token'] = adminToken;
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  return headers;
}
async function saveRemoteSnapshot(reason = 'autosave'){
  const apiUrl = document.getElementById('api-url')?.value.trim();
  if (!apiUrl) return;
  ensureIncidentMeta();
  // Guests on a sign-in server keep their work in this browser only.
  if (SERVER_SIGNIN && !(AUTH.token || sessionStorage.getItem('tornadonet.auth.token'))) return;
  const payload = {
    incident: {
      id: OPS.incidentId,
      title: OPS.incidentTitle,
      context: S.activeContext,
      status: OPS.reviewStatus,
      priority: 'normal',
      metadata: { view: S.view, provider: document.getElementById('asst-sel')?.value || 'claude' }
    },
    context: S.activeContext,
    reason,
    snapshot: serializeAppState(),
  };
  try {
    const resp = await fetch(`${apiUrl}/ops/sessions`, {
      method: 'POST',
      headers: buildOpsHeaders(),
      body: JSON.stringify(payload),
    });
    if (!resp.ok) throw new Error(`ops session save failed (${resp.status})`);
    const data = await resp.json();
    OPS.pendingSync = false;
    OPS.offlineMode = false;
    OPS.lastError = '';
    OPS.lastSyncAt = data.saved_at || new Date().toISOString();
    updateAuthUI();
  } catch (e) {
    OPS.pendingSync = true;
    OPS.offlineMode = true;
    OPS.lastError = String(e?.message || e);
    updateAuthUI();
  }
}
let _persistTimer = 0;
let _syncTimer = 0;
let themeMode = 'system';
function queuePersistence(reason = 'autosave'){
  saveLocalSnapshot();
  clearTimeout(_persistTimer);
  clearTimeout(_syncTimer);
  _persistTimer = setTimeout(saveLocalSnapshot, 250);
  _syncTimer = setTimeout(() => { void saveRemoteSnapshot(reason); }, 1200);
}
function resolveTheme(mode = themeMode){
  return mode === 'system'
    ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : (mode === 'dark' ? 'dark' : 'light');
}
function applyTheme(mode = themeMode){
  themeMode = ['light','dark','system'].includes(mode) ? mode : 'system';
  document.documentElement.dataset.themeMode = themeMode;
  document.documentElement.dataset.theme = resolveTheme(themeMode);
  const sel = document.getElementById('theme-mode');
  if (sel) sel.value = themeMode;
}
function setThemeMode(mode){
  applyTheme(mode);
  saveUiPrefs();
  queuePersistence('theme-change');
}
const _themeMedia = window.matchMedia?.('(prefers-color-scheme: dark)');
_themeMedia?.addEventListener?.('change', () => {
  if (themeMode === 'system') applyTheme('system');
});
async function restoreRemoteSnapshotIfAvailable(){
  const apiUrl = document.getElementById('api-url')?.value.trim();
  if (!apiUrl || !OPS.incidentId) return;
  try {
    const resp = await fetch(`${apiUrl}/ops/sessions/latest?incident_id=${encodeURIComponent(OPS.incidentId)}`, {
      headers: buildOpsHeaders(false),
    });
    if (!resp.ok) return;
    const data = await resp.json();
    applyAppState(data.snapshot || {});
    OPS.lastSyncAt = data.saved_at || OPS.lastSyncAt;
    OPS.offlineMode = false;
  } catch (_) {
    OPS.offlineMode = true;
  }
}
function saveUiPrefs(){
  try {
    localStorage.setItem(APP_PREFS_KEY, JSON.stringify({
      apiUrl: document.getElementById('api-url')?.value.trim() || '',
      endpointMode: document.getElementById('endpoint-mode-remote')?.classList.contains('active') ? 'remote' : 'local',
      assistantProvider: document.getElementById('asst-sel')?.value || 'claude',
      reportProvider: document.getElementById('rpt-model-sel')?.value || document.getElementById('asst-sel')?.value || 'claude',
      vlmProvider: document.getElementById('vlm-sel')?.value || 'claude',
      surveyVlmProvider: document.getElementById('sv-vlm-sel')?.value || 'claude',
      ollamaVlmModel: document.getElementById('ollama-vlm-model')?.value || OLLAMA_MODEL_DEFAULT,
      ollamaSurveyVlmModel: document.getElementById('sv-ollama-vlm-model')?.value || OLLAMA_MODEL_DEFAULT,
      ollamaChatModel: getOllamaModel('chat'),
      surveyModel: document.getElementById('sv-model')?.value || 'yolo11n',
      voiceLang: document.getElementById('voice-lang')?.value || 'en-US',
      voiceMic: document.getElementById('voice-mic')?.value || '',
      ttsEngine: document.getElementById('tts-engine')?.value || 'browser',
      themeMode,
      authUser: AUTH.user?.username || '',
      sidebarCollapsed,
      fieldMode: document.documentElement.hasAttribute('data-field'),
      autoReport: AUTO_REPORT,
    }));
  } catch (_) {}
}
function applySidebarCollapseState(){
  const app = document.querySelector('.app');
  const toggleBtn = document.getElementById('sb-toggle-btn');
  if (app) app.classList.toggle('sidebar-collapsed', !!sidebarCollapsed);
  if (toggleBtn) {
    const collapsed = !!sidebarCollapsed;
    toggleBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    toggleBtn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
}
function toggleSidebarCollapse(force){
  sidebarCollapsed = typeof force === 'boolean' ? force : !sidebarCollapsed;
  applySidebarCollapseState();
  saveUiPrefs();
}
function restoreUiPrefs(){
  try {
    const prefs = JSON.parse(localStorage.getItem(APP_PREFS_KEY) || '{}');
    sidebarCollapsed = !!prefs.sidebarCollapsed;
    setAutoReport(!!prefs.autoReport);
    applyTheme(prefs.themeMode || themeMode || 'system');
    const apiUrlEl = document.getElementById('api-url');
    if (apiUrlEl) {
      const isRemoteHost = /^https?:$/.test(window.location.protocol) && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1';  // file:// is local
      const savedIsLocal = !prefs.apiUrl || prefs.apiUrl.includes('localhost') || prefs.apiUrl.includes('127.0.0.1');
      if (isRemoteHost && savedIsLocal) {
        apiUrlEl.value = window.location.origin;
      } else if (prefs.apiUrl) {
        apiUrlEl.value = prefs.apiUrl;
      }
    }
    setEndpointMode(prefs.endpointMode || (prefs.apiUrl === REMOTE_ENDPOINT_URL ? 'remote' : 'local'), {updateUrl:false, save:false});
    if (prefs.assistantProvider && document.getElementById('asst-sel')) {
      const assistantValue = normalizeProvider(prefs.assistantProvider) === 'ollama' && !String(prefs.assistantProvider).startsWith('ollama:')
        ? `ollama:${prefs.ollamaChatModel || OLLAMA_MODEL_DEFAULT}`
        : prefs.assistantProvider;
      setSelectValue('asst-sel', assistantValue);
    }
    if (document.getElementById('rpt-model-sel')) {
      const reportPref = prefs.reportProvider || prefs.assistantProvider || 'claude';
      const reportValue = normalizeProvider(reportPref) === 'ollama' && !String(reportPref).startsWith('ollama:')
        ? `ollama:${prefs.ollamaChatModel || OLLAMA_MODEL_DEFAULT}`
        : reportPref;
      setSelectValue('rpt-model-sel', reportValue);
    }
    if (prefs.vlmProvider && document.getElementById('vlm-sel')) document.getElementById('vlm-sel').value = normalizeProvider(prefs.vlmProvider);
    if (prefs.surveyVlmProvider && document.getElementById('sv-vlm-sel')) document.getElementById('sv-vlm-sel').value = normalizeProvider(prefs.surveyVlmProvider);
    if (prefs.ollamaVlmModel && document.getElementById('ollama-vlm-model')) document.getElementById('ollama-vlm-model').value = prefs.ollamaVlmModel;
    if (prefs.ollamaSurveyVlmModel && document.getElementById('sv-ollama-vlm-model')) document.getElementById('sv-ollama-vlm-model').value = prefs.ollamaSurveyVlmModel;
    if (prefs.surveyModel && document.getElementById('sv-model')) document.getElementById('sv-model').value = prefs.surveyModel;
    if (prefs.voiceLang && document.getElementById('voice-lang')) document.getElementById('voice-lang').value = prefs.voiceLang;
    if (prefs.ttsEngine && document.getElementById('tts-engine')) {
      document.getElementById('tts-engine').value = prefs.ttsEngine;
      document.getElementById('tts-openai-opts').style.display = prefs.ttsEngine === 'openai' ? 'flex' : 'none';
    }
    AUTH.token = sessionStorage.getItem('tornadonet.auth.token') || '';
    AUTH.expiresAt = sessionStorage.getItem('tornadonet.auth.expires') || '';
  } catch (_) {}
  applySidebarCollapseState();
  syncOllamaModelVisibility();
  updateReportModelNote?.();
}
async function bootOpsPersistence(){
  // Always start with a clean slate — discard any snapshot from a previous session
  localStorage.removeItem(APP_SNAPSHOT_KEY);
  restoreUiPrefs();           // only restores theme, model, provider, API keys
  initAutoConnect();          // connect to the backend immediately, retry until it's up
  await hydrateCurrentUser(); // re-authenticates but does not load analysis data
  refreshContextUI();
  syncCtxSwitchers();
  updateAssessAssistantButtonState();
  updateAuthUI();
  // No sign-in wall: without a session the app opens as a local guest workspace.
  if (!hasAppAccess()) { setAccessMode('guest'); updateAuthUI(); }
  closeAccessGate();
}
function getReviewStatusClass(status = OPS.reviewStatus){
  return ['draft','in_review','approved','flagged'].includes(status) ? status : 'draft';
}
function getReviewStatusLabel(status = OPS.reviewStatus){
  return ({draft:'Draft',in_review:'In review',approved:'Approved',flagged:'Flagged'}[status] || 'Draft') + (OPS.offlineMode ? ' (local only)' : '');
}
function updateReviewStatusChip(){
  const el = document.getElementById('ctx-review');
  if (!el) return;
  const cls = `status-flag ${getReviewStatusClass()}${OPS.offlineMode ? ' local' : ''}`;
  el.className = `asst-context-value ${cls}`;
  el.textContent = getReviewStatusLabel();
}
function escapeHtml(value){
  return String(value ?? '')
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}
function updateAuthUI(){
  const user = AUTH.user;
  const signedIn = !!user;
  const guestMode = !signedIn && getAccessMode() === 'guest';
  const isAdmin = signedIn && user.role === 'admin';
  const initials = signedIn ? (user.display_name || user.username || 'U').split(' ').map(p => p[0]).join('').slice(0,2).toUpperCase() : 'GU';
  const roleClass = signedIn ? (user.role || 'analyst') : 'guest';
  const roleLabel = signedIn ? user.role.replace('_',' ') : 'Guest';
  const name = signedIn ? (user.display_name || user.username) : 'Guest access';
  const roleLine = signedIn ? roleLabel.replace(/^./, c => c.toUpperCase()) : 'Local workspace';
  const btn = document.getElementById('sb-auth-btn');
  const signoutBtn = document.getElementById('sb-auth-signout-btn');
  const avatarEl = document.getElementById('sb-auth-avatar');
  if (avatarEl) {
    avatarEl.className = `avatar${signedIn ? ' signed-in' : ''}`;
    avatarEl.innerHTML = signedIn ? escapeHtml(initials) : `<svg class="i" viewBox="0 0 24 24"><use href="#i-user"/></svg>`;
  }
  const acctName = document.getElementById('acct-menu-name');
  if (acctName) acctName.textContent = signedIn ? name : 'Guest';
  document.getElementById('sb-auth-name').textContent = name;
  const metaEl = document.getElementById('sb-auth-meta');
  if (metaEl) {
    metaEl.textContent = roleLine;
    metaEl.style.display = roleLine ? '' : 'none';
  }
  // Auth section footer: signed-in state indicator
  const statusText = signedIn ? 'Signed in and synced' : 'Local workspace';
  document.getElementById('sb-auth-sync').textContent = statusText;
  const statusDot = document.getElementById('sb-status-dot');
  if (statusDot) statusDot.className = `sb-status-dot${signedIn ? '' : guestMode ? ' guest' : ' idle'}`;
  // Sync details in bottom footer
  const footSyncEl = document.getElementById('sb-foot-sync');
  if (footSyncEl) footSyncEl.textContent = OPS.offlineMode ? 'Session: local only' : OPS.lastSyncAt ? `Synced ${new Date(OPS.lastSyncAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}` : 'Session: local autosave';
  const footDot = document.getElementById('sb-foot-sync-dot');
  if (footDot) footDot.className = `dot ${OPS.offlineMode ? 'dr' : OPS.lastSyncAt ? 'dg' : 'dy'}`;
  const roleEl = document.getElementById('sb-auth-role');
  if (roleEl) { roleEl.textContent = signedIn ? roleLabel : 'Guest'; roleEl.className = `menu-role ${roleClass}`; }
  if (btn) btn.classList.toggle('hidden', signedIn);
  if (signoutBtn) signoutBtn.classList.toggle('hidden', !signedIn);
  document.getElementById('settings-auth-guest')?.classList.toggle('hidden', signedIn);
  document.getElementById('settings-auth-user')?.classList.toggle('hidden', !signedIn);
  document.getElementById('cases-auth-guest')?.classList.toggle('hidden', signedIn);
  document.getElementById('cases-auth-user')?.classList.toggle('hidden', !signedIn);
  document.getElementById('nav-admin-btn')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('admin-guard')?.classList.toggle('hidden', isAdmin);
  if (signedIn) {
    document.getElementById('settings-user-name').textContent = name;
    document.getElementById('settings-user-role').textContent = roleLabel;
    document.getElementById('settings-user-session').textContent = AUTH.expiresAt ? `Valid until ${new Date(AUTH.expiresAt).toLocaleString()}` : 'Active';
    const sync = OPS.offlineMode ? 'Local only mode' : (OPS.lastSyncAt ? `Synced ${new Date(OPS.lastSyncAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}` : 'Local autosave active');
    document.getElementById('settings-user-sync').textContent = sync;
    document.getElementById('cases-user-name').textContent = name;
    document.getElementById('cases-user-role').textContent = roleLabel;
    document.getElementById('cases-current-incident').textContent = OPS.incidentTitle || 'No current session';
    document.getElementById('cases-sync-state').textContent = sync;
  }
  if (!isAdmin && S.view === 'admin') nav('cases');
}
const _EYE_OPEN  = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const _EYE_SLASH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
function togglePwVisibility(inputId, btn) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  btn.innerHTML = show ? _EYE_SLASH : _EYE_OPEN;
}
function _loginSetLoading(source, loading) {
  if (source !== 'gate') return;
  const btn = document.getElementById('gate-signin-btn');
  const lbl = document.getElementById('gate-signin-lbl');
  const sp  = document.getElementById('gate-signin-sp');
  if (!btn) return;
  btn.disabled = loading;
  if (lbl) lbl.textContent = loading ? 'Signing in…' : 'Sign in';
  sp?.classList.toggle('hidden', !loading);
}
function _loginShowError(source, msg) {
  if (source !== 'gate') { if (msg) alert(msg); return; }
  const el = document.getElementById('gate-auth-error');
  if (!el) return;
  if (msg) { el.textContent = msg; el.style.display = ''; }
  else { el.style.display = 'none'; el.textContent = ''; }
}
function showForgotPassword(show = true) {
  const panel = document.getElementById('forgot-panel');
  if (!panel) return;
  panel.classList.toggle('active', !!show);
  document.querySelectorAll('.gate-login-view').forEach(el => el.classList.toggle('hidden', !!show));
  _forgotShowMessage('', '');
  if (show) {
    const gateUsername = document.getElementById('gate-auth-username')?.value.trim() || '';
    const forgotUsername = document.getElementById('forgot-username');
    if (forgotUsername && !forgotUsername.value) forgotUsername.value = gateUsername;
    setTimeout(() => (forgotUsername || document.getElementById('forgot-code'))?.focus(), 40);
  }
}
function _forgotShowMessage(message, type = 'error') {
  const el = document.getElementById('forgot-msg');
  if (!el) return;
  el.textContent = message || '';
  el.className = `access-reset-msg${message ? ` ${type}` : ''}`;
}
function _forgotSetLoading(loading) {
  const btn = document.getElementById('forgot-reset-btn');
  if (!btn) return;
  btn.disabled = !!loading;
  btn.textContent = loading ? 'Resetting…' : 'Reset password';
}
async function resetForgotPassword() {
  const username = document.getElementById('forgot-username')?.value.trim().toLowerCase() || '';
  const recoveryCode = document.getElementById('forgot-code')?.value || '';
  const password = document.getElementById('forgot-password')?.value || '';
  const confirm = document.getElementById('forgot-password-confirm')?.value || '';
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  if (!username || !recoveryCode || !password || !confirm) {
    _forgotShowMessage('Please complete all reset fields.');
    return;
  }
  if (password.length < 8) {
    _forgotShowMessage('Password must be at least 8 characters.');
    return;
  }
  if (password !== confirm) {
    _forgotShowMessage('Passwords do not match.');
    return;
  }
  _forgotSetLoading(true);
  _forgotShowMessage('', '');
  try {
    const req = await fetch(`${apiUrl}/auth/forgot-password`, {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({username, recovery_code: recoveryCode})
    });
    const reset = await req.json();
    if (!req.ok) throw new Error(reset.detail || 'Unable to start password reset.');
    const resp = await fetch(`${apiUrl}/auth/reset-password`, {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({token: reset.reset_token, password})
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Unable to reset password.');
    document.getElementById('gate-auth-username').value = username;
    document.getElementById('gate-auth-password').value = '';
    ['forgot-code','forgot-password','forgot-password-confirm'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    _forgotShowMessage('Password reset complete. Sign in with your new password.', 'ok');
  } catch (e) {
    _forgotShowMessage(e?.message || 'Password reset failed.');
  } finally {
    _forgotSetLoading(false);
  }
}
async function loginUser(source = 'gate'){
  if (getAccessMode() === 'guest') {
    const ok = confirm('Signing in will end your current guest session.\n\nGuest data is not backed up and will be permanently erased. Continue?');
    if (!ok) return;
    localStorage.removeItem(APP_SNAPSHOT_KEY);
    resetAssessForBlankSession();
    resetReportForBlankSession();
    resetAssistantForBlankSession();
    SR.imgs=0; SR.buildings=0; SR.chat=[]; SR.results=[]; SR.replay=null;
    OPS.incidentId=''; OPS.incidentTitle=''; OPS.reviewStatus=''; OPS.lastSavedAt=''; OPS.lastSyncAt='';
    updateStatusBarCount();
  }
  const inputMap = {
    gate: ['gate-auth-username','gate-auth-password'],
    settings: ['settings-auth-username','settings-auth-password'],
    cases: ['auth-username','auth-password'],
  };
  const [userId, passId] = inputMap[source] || inputMap.gate;
  const userInput = document.getElementById(userId);
  const passInput = document.getElementById(passId);
  const username = userInput?.value.trim().toLowerCase();
  const password = passInput?.value || '';
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  if (!username || !password) {
    _loginShowError(source, 'Please enter your username and password.');
    return;
  }
  _loginShowError(source, null);
  _loginSetLoading(source, true);
  try {
    const resp = await fetch(`${apiUrl}/auth/login`, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username,password})
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Login failed.');
    AUTH.token = data.token;
    AUTH.user = data.user;
    AUTH.expiresAt = data.expires_at || '';
    setAccessMode('auth');
    sessionStorage.setItem('tornadonet.auth.token', AUTH.token);
    sessionStorage.setItem('tornadonet.auth.expires', AUTH.expiresAt);
    saveUiPrefs();
    await testConn();
    updateAuthUI();
    closeAccessGate();
    // Always start with a clean slate after sign-in
    localStorage.removeItem(APP_SNAPSHOT_KEY);
    resetAssessForBlankSession();
    resetReportForBlankSession();
    resetAssistantForBlankSession();
    SR.imgs=0; SR.buildings=0; SR.chat=[]; SR.chatThreads={}; SR.results=[];
    SR.aggregateResults=[]; SR.totalBuildings=0; SR.currentFrameResults=[];
    SR.currentFrameBuildings=0; SR.vlmHtml=''; SR.vlmParsed=[]; SR.vlmAssessments=undefined; SR.replay=null;
    OPS.incidentId=''; OPS.incidentTitle=''; OPS.reviewStatus='draft'; OPS.lastSavedAt=''; OPS.lastSyncAt='';
    updateStatusBarCount();
    await refreshCasework();
  } catch (e) {
    _loginShowError(source, e?.message || 'Sign-in failed. Check your credentials and try again.');
  } finally {
    _loginSetLoading(source, false);
  }
}
async function continueAsGuest(){
  AUTH.token = '';
  AUTH.user = null;
  AUTH.expiresAt = '';
  setAccessMode('guest');
  sessionStorage.removeItem('tornadonet.auth.token');
  sessionStorage.removeItem('tornadonet.auth.expires');
  localStorage.removeItem(APP_SNAPSHOT_KEY);
  resetAssessForBlankSession();
  resetReportForBlankSession();
  resetAssistantForBlankSession();
  SR.imgs=0; SR.buildings=0; SR.chat=[]; SR.chatThreads={}; SR.results=[];
  SR.aggregateResults=[]; SR.totalBuildings=0; SR.currentFrameResults=[];
  SR.currentFrameBuildings=0; SR.vlmHtml=''; SR.vlmParsed=[]; SR.vlmAssessments=undefined; SR.replay=null;
  OPS.incidentId=''; OPS.incidentTitle=''; OPS.reviewStatus='draft'; OPS.lastSavedAt=''; OPS.lastSyncAt='';
  updateStatusBarCount();
  await testConn();
  updateAuthUI();
  renderCaseList();
  renderIncidentDetail();
  closeAccessGate();
}
async function logoutUser(){
  const ok = confirm('Sign out?\n\nThe current session will be cleared.');
  if (!ok) return;
  // Erase local snapshot — next session always starts clean
  localStorage.removeItem(APP_SNAPSHOT_KEY);
  // Reset in-memory working state so nothing leaks to the next login
  resetAssessForBlankSession();
  resetReportForBlankSession();
  resetAssistantForBlankSession();
  SR.imgs = 0; SR.buildings = 0; SR.chat = []; SR.chatThreads = {}; SR.results = [];
  SR.aggregateResults = []; SR.totalBuildings = 0; SR.currentFrameResults = [];
  SR.currentFrameBuildings = 0; SR.vlmHtml = ''; SR.vlmParsed = []; SR.replay = null;
  OPS.incidentId = ''; OPS.incidentTitle = ''; OPS.reviewStatus = '';
  OPS.lastSavedAt = ''; OPS.lastSyncAt = ''; OPS.pendingSync = false; OPS.lastError = '';
  updateStatusBarCount();
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try { await fetch(`${apiUrl}/auth/logout`, {method:'POST', headers: buildOpsHeaders(false)}); } catch (_) {}
  AUTH.token=''; AUTH.user=null; AUTH.expiresAt=''; AUTH.incidents=[]; AUTH.incidentDetail=null; AUTH.selectedIncidentId=''; AUTH.managedUsers=[]; AUTH.selectedUser=''; AUTH.selectedIncidents.clear();
  setAccessMode('guest');  // back to a local workspace; no sign-in wall
  sessionStorage.removeItem('tornadonet.auth.token');
  sessionStorage.removeItem('tornadonet.auth.expires');
  updateAuthUI();
  renderCaseList();
  renderIncidentDetail();
  renderAdminUsers();
  window.Shell?.toast?.('Signed out. You are working locally.');
}
async function hydrateCurrentUser(){
  if (!AUTH.token) { updateAuthUI(); return; }
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    const resp = await fetch(`${apiUrl}/auth/me`, {headers: buildOpsHeaders(false)});
    if (!resp.ok) throw new Error('Session expired');
    const data = await resp.json();
    AUTH.user = data.user;
    AUTH.expiresAt = data.expires_at || AUTH.expiresAt;
  } catch (_) {
    AUTH.token=''; AUTH.user=null; AUTH.expiresAt='';
    setAccessMode('');
    sessionStorage.removeItem('tornadonet.auth.token');
    sessionStorage.removeItem('tornadonet.auth.expires');
  }
  updateAuthUI();
}
function relativeTime(iso){
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString([], { month:'short', day:'numeric', year:'numeric' });
}
function contextDisplayLabel(ctx){
  return ctx === 'survey' ? 'Field survey' : 'Damage assessment';
}
function setCaseFilter(key, value){
  CASE_FILTER[key] = value;
  renderCaseList();
}
function clearCaseFilters(){
  CASE_FILTER.q = ''; CASE_FILTER.ctx = 'all'; CASE_FILTER.status = 'all'; CASE_FILTER.sort = 'updated_desc';
  const si = document.getElementById('cases-search-input'); if (si) si.value = '';
  const ss = document.getElementById('cases-sort-select'); if (ss) ss.value = 'updated_desc';
  const sts = document.getElementById('cases-status-select'); if (sts) sts.value = 'all';
  renderCaseList();
}
function getFilteredSortedIncidents(){
  const STATUS_ORDER = { draft:0, in_review:1, approved:2, flagged:3 };
  let items = AUTH.incidents.slice();
  if (CASE_FILTER.q) {
    const q = CASE_FILTER.q.toLowerCase();
    items = items.filter(i => (i.title || '').toLowerCase().includes(q));
  }
  if (CASE_FILTER.ctx !== 'all') items = items.filter(i => i.context === CASE_FILTER.ctx);
  if (CASE_FILTER.status !== 'all') items = items.filter(i => (i.status || 'draft') === CASE_FILTER.status);
  items.sort((a, b) => {
    switch (CASE_FILTER.sort) {
      case 'updated_asc':  return new Date(a.updated_at) - new Date(b.updated_at);
      case 'title_asc':    return (a.title||'').localeCompare(b.title||'');
      case 'title_desc':   return (b.title||'').localeCompare(a.title||'');
      case 'status':       return (STATUS_ORDER[a.status??'draft']??0) - (STATUS_ORDER[b.status??'draft']??0);
      default:             return new Date(b.updated_at) - new Date(a.updated_at);
    }
  });
  return items;
}
function syncCaseFilterUI(){
  const ss = document.getElementById('cases-sort-select'); if (ss) ss.value = CASE_FILTER.sort;
  const sts = document.getElementById('cases-status-select'); if (sts) sts.value = CASE_FILTER.status;
  const ctxPills = document.querySelectorAll('#cases-ctx-pills .cases-filter-pill');
  const ctxValues = ['all','assess','survey'];
  ctxPills.forEach((btn, i) => btn.classList.toggle('active', ctxValues[i] === CASE_FILTER.ctx));
}
function renderCaseList(){
  const host = document.getElementById('cases-list');
  const pill = document.getElementById('cases-count-pill');
  const filterBar = document.getElementById('cases-filter-bar');
  if (!host || !pill) return;
  const sel = AUTH.selectedIncidents.size;
  if (filterBar) filterBar.style.display = AUTH.incidents.length ? '' : 'none';
  if (!AUTH.incidents.length) {
    pill.className = 'status-flag draft';
    pill.textContent = '0 sessions';
    host.innerHTML = AUTH.signinNeeded
      ? '<div class="cases-empty">This server keeps saved sessions for signed-in users. Sign in to see and save cases.</div>'
      : '<div class="cases-empty">No saved sessions yet. Save the current session to create the first case record.</div>';
    updateSessionBulkBar();
    return;
  }
  const filtered = getFilteredSortedIncidents();
  const isFiltered = filtered.length !== AUTH.incidents.length;
  pill.className = 'status-flag draft';
  if (sel > 0) { pill.className = 'status-flag in_review'; pill.textContent = `${sel} selected`; }
  else if (isFiltered) pill.textContent = `${filtered.length} of ${AUTH.incidents.length}`;
  else pill.textContent = `${AUTH.incidents.length} session${AUTH.incidents.length===1?'':'s'}`;
  syncCaseFilterUI();
  const allSelected = filtered.length > 0 && filtered.every(i => AUTH.selectedIncidents.has(i.id));
  const flagSvg = (cls) => `<svg class="cases-item-ctx-flag ${cls}" viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15" stroke-width="2"/></svg>`;
  const toolbar = `<div class="cases-list-toolbar">
    <input type="checkbox" class="cases-list-toolbar-chk" id="cases-chk-all" ${allSelected?'checked':''} onchange="toggleSelectAll()" title="Select all visible sessions">
    <label for="cases-chk-all" class="cases-list-toolbar-label">${isFiltered?`${filtered.length} result${filtered.length===1?'':'s'}`:'Select all'}</label>
    <div class="cases-ctx-legend">
      <span class="cases-ctx-legend-entry">${flagSvg('assess')}Analyze</span>
      <span class="cases-ctx-legend-entry">${flagSvg('survey')}Survey</span>
    </div>
  </div>`;
  if (!filtered.length) {
    host.innerHTML = toolbar + `<div class="cases-empty">No sessions match your filters. <button class="cases-filter-clear" onclick="clearCaseFilters()">Clear filters</button></div>`;
    updateSessionBulkBar();
    return;
  }
  const items = filtered.map(item => {
    const isActive = AUTH.selectedIncidentId === item.id;
    const isSelected = AUTH.selectedIncidents.has(item.id);
    const ctxKey = item.context === 'survey' ? 'survey' : 'assess';
    const esc = v => escapeHtml(v);
    return `<div class="cases-item${isActive?' active':''}${isSelected?' selected':''}" onclick="selectIncident('${esc(item.id)}')">
      <input type="checkbox" class="cases-item-chk" ${isSelected?'checked':''} onclick="event.stopPropagation();toggleIncidentSelect('${esc(item.id)}')" title="Select session">
      <div class="cases-item-body">
        <div class="cases-item-row">
          <div class="cases-item-title">${esc(item.title)}</div>
          <button class="cases-item-del" onclick="event.stopPropagation();deleteIncident('${esc(item.id)}')" title="Delete session" aria-label="Delete session">
            <svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>
          </button>
        </div>
        <div class="cases-item-meta">
          <span class="cases-item-ctx" title="${contextDisplayLabel(item.context)}">${flagSvg(ctxKey)}</span>
          <span class="cases-item-sep" aria-hidden="true"></span>
          <span class="status-flag ${getReviewStatusClass(item.status)}" style="font-size:10px;padding:2px 7px;">${getReviewStatusLabel(item.status).replace(' (local only)','')}</span>
          <span class="cases-item-sep" aria-hidden="true"></span>
          <span title="${esc(new Date(item.updated_at).toLocaleString())}">${relativeTime(item.updated_at)}</span>${(AUTH.user && ['admin','reviewer'].includes(AUTH.user.role)) ? `<span class="cases-item-sep" aria-hidden="true"></span><span class="cases-item-owner">${item.owner ? esc(item.owner) : 'guest'}</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
  host.innerHTML = toolbar + items;
  updateSessionBulkBar();
}
function updateSessionBulkBar(){
  const bar = document.getElementById('cases-bulk-bar');
  const pill = document.getElementById('cases-count-pill');
  if (!bar) return;
  const n = AUTH.selectedIncidents.size;
  if (n > 0) {
    bar.classList.add('active');
    const countEl = bar.querySelector('.cases-bulk-count');
    if (countEl) countEl.textContent = `${n} session${n===1?'':'s'} selected`;
    if (pill) { pill.className = 'status-flag in_review'; pill.textContent = `${n} selected`; }
  } else {
    bar.classList.remove('active');
    if (pill) {
      pill.className = 'status-flag draft';
      pill.textContent = `${AUTH.incidents.length} session${AUTH.incidents.length===1?'':'s'}`;
    }
  }
}
function toggleIncidentSelect(id){
  if (AUTH.selectedIncidents.has(id)) AUTH.selectedIncidents.delete(id);
  else AUTH.selectedIncidents.add(id);
  renderCaseList();
}
function toggleSelectAll(){
  const visible = getFilteredSortedIncidents();
  const allSelected = visible.length > 0 && visible.every(i => AUTH.selectedIncidents.has(i.id));
  if (allSelected) visible.forEach(i => AUTH.selectedIncidents.delete(i.id));
  else visible.forEach(i => AUTH.selectedIncidents.add(i.id));
  renderCaseList();
}
async function deleteIncident(id){
  const item = AUTH.incidents.find(i => i.id === id);
  const title = item?.title || id;
  if (!confirm(`Delete session "${title}"?\n\nAll snapshots and audit history will be permanently removed.`)) return;
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    const resp = await fetch(`${apiUrl}/ops/incidents/${encodeURIComponent(id)}`, { method:'DELETE', headers: buildOpsHeaders(false) });
    if (!resp.ok) throw new Error((await resp.json()).detail || 'Delete failed');
    AUTH.incidents = AUTH.incidents.filter(i => i.id !== id);
    AUTH.selectedIncidents.delete(id);
    if (AUTH.selectedIncidentId === id) { AUTH.selectedIncidentId = ''; AUTH.incidentDetail = null; }
    renderCaseList();
    renderIncidentDetail();
  } catch (e) {
    alert(`Could not delete session: ${e?.message || e}`);
  }
}
async function deleteSelectedIncidents(){
  const ids = Array.from(AUTH.selectedIncidents);
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} session${ids.length===1?'':'s'}?\n\nAll snapshots and audit history will be permanently removed.`)) return;
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  const failed = [];
  for (const id of ids) {
    try {
      const resp = await fetch(`${apiUrl}/ops/incidents/${encodeURIComponent(id)}`, { method:'DELETE', headers: buildOpsHeaders(false) });
      if (!resp.ok) throw new Error('');
      AUTH.incidents = AUTH.incidents.filter(i => i.id !== id);
      AUTH.selectedIncidents.delete(id);
      if (AUTH.selectedIncidentId === id) { AUTH.selectedIncidentId = ''; AUTH.incidentDetail = null; }
    } catch (_) { failed.push(id); }
  }
  renderCaseList();
  renderIncidentDetail();
  if (failed.length) alert(`${failed.length} session(s) could not be deleted.`);
}
function renderIncidentDetail(){
  document.querySelectorAll('#case-export-btn, #case-restore-btn').forEach(b => { b.disabled = !AUTH.incidentDetail; });
  const empty = document.getElementById('cases-detail-empty');
  const detail = document.getElementById('cases-detail');
  if (!empty || !detail) return;
  const data = AUTH.incidentDetail;
  if (!data) {
    empty.classList.remove('hidden');
    detail.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  detail.classList.remove('hidden');
  const incident = data.incident || {};
  document.getElementById('case-detail-title').textContent = incident.title || '—';
  document.getElementById('case-detail-status').innerHTML = `<span class="status-flag ${getReviewStatusClass(incident.status)}">${getReviewStatusLabel(incident.status).replace(' (local only)','')}</span>`;
  document.getElementById('case-detail-context').textContent = incident.context || '—';
  document.getElementById('case-detail-updated').textContent = incident.updated_at ? new Date(incident.updated_at).toLocaleString() : '—';
  const snapshots = data.snapshots || [];
  const latest = snapshots[0]?.snapshot || {};
  const chat = latest[(incident.context === 'survey' ? 'survey' : 'assess')]?.chat || latest.assess?.chat || latest.survey?.chat || [];
  document.getElementById('cases-chat-log').innerHTML = chat.length
    ? chat.slice(-12).map(msg => `<div class="cases-chat-item"><div class="cases-chat-role">${escapeHtml(msg.role || 'entry')}</div><div class="cases-chat-text">${escapeHtml(msg.content || '')}</div></div>`).join('')
    : '<div class="cases-empty">No assistant history stored in this snapshot yet.</div>';
  document.getElementById('cases-audit-log').innerHTML = (data.audit_logs || []).length
    ? data.audit_logs.map(item => `<div class="cases-audit-item"><div class="cases-audit-text">${escapeHtml(item.event_type.replace(/_/g,' '))}</div><div class="cases-audit-meta">${escapeHtml(item.actor || 'system')}, ${item.created_at ? new Date(item.created_at).toLocaleString() : '—'}</div></div>`).join('')
    : '<div class="cases-empty">No audit events recorded for this session yet.</div>';
}
function selectManagedUser(username){
  AUTH.selectedUser = username || '';
  const user = AUTH.managedUsers.find(item => item.username === AUTH.selectedUser);
  const usernameInput = document.getElementById('admin-form-username');
  const displayInput = document.getElementById('admin-form-display');
  const roleInput = document.getElementById('admin-form-role');
  const passInput = document.getElementById('admin-form-password');
  const selectedUser = document.getElementById('admin-selected-user');
  const selectedCreated = document.getElementById('admin-selected-created');
  const selectedRole = document.getElementById('admin-selected-role');
  const note = document.getElementById('admin-form-note');
  if (!usernameInput || !displayInput || !roleInput || !passInput || !selectedUser || !selectedCreated || !selectedRole || !note) return;
  if (!user) {
    usernameInput.value = '';
    usernameInput.disabled = false;
    displayInput.value = '';
    roleInput.value = 'analyst';
    passInput.value = '';
    selectedUser.textContent = 'New user draft';
    selectedCreated.textContent = 'Will be created on save';
    selectedRole.textContent = 'Analyst';
    selectedRole.className = 'admin-role-badge analyst';
    note.textContent = 'Creating a new user requires a username, display name, role, and password with at least 8 characters.';
    renderAdminUsers();
    return;
  }
  usernameInput.value = user.username || '';
  usernameInput.disabled = true;
  displayInput.value = user.display_name || '';
  roleInput.value = user.role || 'analyst';
  passInput.value = '';
  selectedUser.textContent = user.display_name ? `${user.display_name} (${user.username})` : user.username;
  selectedCreated.textContent = user.created_at ? new Date(user.created_at).toLocaleString() : '—';
  selectedRole.textContent = (user.role || 'analyst').replace('_',' ');
  selectedRole.className = `admin-role-badge ${(user.role || 'analyst')}`;
  note.textContent = 'Editing an existing user leaves the password unchanged unless you enter a new one.';
  renderAdminUsers();
}
function createManagedUser(){
  selectManagedUser('');
}
function renderAdminUsers(){
  const host = document.getElementById('admin-users');
  const pill = document.getElementById('admin-user-count');
  if (!host || !pill) return;
  pill.textContent = `${AUTH.managedUsers.length} user${AUTH.managedUsers.length === 1 ? '' : 's'}`;
  if (!AUTH.user || AUTH.user.role !== 'admin') {
    pill.className = 'status-flag flagged';
    host.innerHTML = '';
    return;
  }
  pill.className = 'status-flag in_review';
  if (!AUTH.managedUsers.length) {
    host.innerHTML = '<div class="cases-empty">No users found yet. Create the first managed account from the workspace on the right.</div>';
    return;
  }
  host.innerHTML = AUTH.managedUsers.map(user => {
    const safeUsername = String(user.username || '').replace(/\\/g,'\\\\').replace(/'/g,"\\'");
    return `
    <div class="admin-user${AUTH.selectedUser===user.username?' active':''}" onclick="selectManagedUser('${safeUsername}')">
      <div class="admin-user-top">
        <div>
          <div class="admin-user-name">${escapeHtml(user.display_name || user.username)}</div>
          <div class="admin-user-meta">${escapeHtml(user.username)}, created ${user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}</div>
        </div>
        <span class="admin-role-badge ${escapeHtml(user.role || 'analyst')}">${escapeHtml((user.role || 'analyst').replace('_',' '))}</span>
      </div>
    </div>
  `;
  }).join('');
}
async function refreshAdminSurface(){
  updateAuthUI();
  if (!AUTH.user || AUTH.user.role !== 'admin') { AUTH.managedUsers = []; AUTH.selectedUser = ''; renderAdminUsers(); createManagedUser(); return; }
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    const resp = await fetch(`${apiUrl}/auth/users`, {headers: buildOpsHeaders(false)});
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Could not load users.');
    AUTH.managedUsers = data.items || [];
    if (AUTH.selectedUser && !AUTH.managedUsers.some(user => user.username === AUTH.selectedUser)) AUTH.selectedUser = '';
    renderAdminUsers();
    if (AUTH.selectedUser) selectManagedUser(AUTH.selectedUser);
    else createManagedUser();
  } catch (e) {
    console.warn('Admin refresh failed:', e);
    alert(`Could not load admin users: ${e?.message || e}`);
  }
}
async function saveManagedUser(){
  if (!AUTH.user || AUTH.user.role !== 'admin') { alert('Admin access is required.'); return; }
  const usernameInput = document.getElementById('admin-form-username');
  const displayInput = document.getElementById('admin-form-display');
  const roleInput = document.getElementById('admin-form-role');
  const passInput = document.getElementById('admin-form-password');
  const username = usernameInput?.value.trim().toLowerCase() || '';
  const display_name = displayInput?.value.trim() || '';
  const role = roleInput?.value || 'analyst';
  const password = passInput?.value || '';
  const editingExisting = !!AUTH.selectedUser;
  if (!username) { alert('Username is required.'); return; }
  if (!display_name) { alert('Display name is required.'); return; }
  if (!editingExisting && password.length < 8) { alert('New users need a password with at least 8 characters.'); return; }
  const payload = {display_name, role};
  if (password) payload.password = password;
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    let resp;
    if (editingExisting) {
      resp = await fetch(`${apiUrl}/auth/users/${encodeURIComponent(AUTH.selectedUser)}`, {
        method:'PATCH',
        headers: buildOpsHeaders(),
        body: JSON.stringify(payload)
      });
    } else {
      resp = await fetch(`${apiUrl}/auth/users`, {
        method:'POST',
        headers: buildOpsHeaders(),
        body: JSON.stringify({...payload, username, password})
      });
    }
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'User save failed.');
    AUTH.selectedUser = editingExisting ? AUTH.selectedUser : username;
    await refreshAdminSurface();
    alert(editingExisting ? 'User updated.' : 'User created.');
  } catch (e) {
    alert(`Could not save user: ${e?.message || e}`);
  }
}
async function deleteManagedUser(){
  if (!AUTH.user || AUTH.user.role !== 'admin') { alert('Admin access is required.'); return; }
  if (!AUTH.selectedUser) { alert('Select a user first.'); return; }
  if (!confirm(`Delete user "${AUTH.selectedUser}"? This will also revoke their active sessions.`)) return;
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    const resp = await fetch(`${apiUrl}/auth/users/${encodeURIComponent(AUTH.selectedUser)}`, {
      method:'DELETE',
      headers: buildOpsHeaders(false)
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Delete failed.');
    AUTH.selectedUser = '';
    await refreshAdminSurface();
    alert(`Deleted ${data.username}.`);
  } catch (e) {
    alert(`Could not delete user: ${e?.message || e}`);
  }
}
async function refreshCasework(){
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  updateAuthUI();
  // Sessions save automatically for everyone, so the list is available without signing in.
  try {
    const resp = await fetch(`${apiUrl}/ops/incidents?limit=100`, {headers: buildOpsHeaders(false)});
    AUTH.signinNeeded = resp.status === 401;
    const data = resp.ok ? await resp.json() : {};
    AUTH.incidents = data.items || [];
    AUTH.selectedIncidents.clear();
    renderCaseList();
    if (AUTH.selectedIncidentId) await selectIncident(AUTH.selectedIncidentId, false);
  } catch (e) {
    console.warn('Case refresh failed:', e);
  }
}
async function selectIncident(id, renderList = true){
  AUTH.selectedIncidentId = id;
  if (renderList) renderCaseList();
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    const resp = await fetch(`${apiUrl}/ops/incidents/${encodeURIComponent(id)}`, {headers: buildOpsHeaders(false)});
    if (!resp.ok) throw new Error('Could not load incident detail');
    AUTH.incidentDetail = await resp.json();
  } catch (e) {
    AUTH.incidentDetail = null;
    console.warn('Incident detail failed:', e);
  }
  renderIncidentDetail();
}
async function restoreSelectedCase(){
  const detail = AUTH.incidentDetail;
  const latest = detail?.snapshots?.[0];
  if (!latest?.snapshot) { alert('No saved snapshot is available for this session yet.'); return; }
  applyAppState(latest.snapshot);
  OPS.incidentId = detail.incident.id;
  OPS.incidentTitle = detail.incident.title;
  OPS.reviewStatus = detail.incident.status || OPS.reviewStatus;
  const targetView = detail.incident.context === 'survey' ? 'replay' : 'assistant';
  nav(targetView);
  if (detail.incident.context === 'survey') restoreSurveyReplayFromSnapshot(latest.snapshot);
  refreshContextUI();
  updateAuthUI();
  saveLocalSnapshot();
  void saveRemoteSnapshot('case-restore');
}
async function downloadSelectedCase(){
  if (!AUTH.selectedIncidentId) { alert('Select a session first.'); return; }
  const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
  try {
    const resp = await fetch(`${apiUrl}/ops/export/${encodeURIComponent(AUTH.selectedIncidentId)}`, {headers: buildOpsHeaders(false)});
    if (!resp.ok) throw new Error('Export package failed');
    const data = await resp.json();
    const a = document.createElement('a');
    a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data, null, 2));
    a.download = `${AUTH.selectedIncidentId}_package.json`;
    a.click();
  } catch (e) {
    alert(`Export failed: ${e?.message || e}`);
  }
}
async function persistCurrentIncident(reason = 'manual-save'){
  saveLocalSnapshot();
  await saveRemoteSnapshot(reason);
  await refreshCasework();
  if (AUTH.user && OPS.incidentId) {
    AUTH.selectedIncidentId = OPS.incidentId;
    await selectIncident(OPS.incidentId);
  }
}
function promptIncidentTitle(defaultTitle){
  const proposed = prompt('Session name', defaultTitle || `${getSessionContextLabel()} (${formatSessionStamp()})`);
  if (proposed === null) return null;
  return proposed.trim() || defaultTitle || `${getSessionContextLabel()} (${formatSessionStamp()})`;
}
function resetAssessForBlankSession(){
  document.getElementById('preview-placeholder').classList.remove('hidden');
  document.getElementById('preview-wrap').classList.add('hidden');
  document.getElementById('prev-note').classList.add('hidden');
  document.getElementById('prev-status').textContent = 'Awaiting analysis';
  document.getElementById('no-det').classList.remove('hidden');
  document.getElementById('det-list').classList.add('hidden');
  document.getElementById('det-dist').classList.add('hidden');
  document.getElementById('det-cnt').textContent = 'No analysis run';
  document.getElementById('vlm-card').classList.add('hidden');
  document.getElementById('vlm-output').innerHTML = '';
  document.getElementById('fi').value = '';
  document.getElementById('file-list').style.display = 'none';
  document.getElementById('frame-panel').classList.add('hidden');
  S.imgs = 0;
  S.buildings = 0;
  S.results = [];
  S.chat = [];
  S.chatThreads = {};
  S.detBoxes = [];
  S.activeBox = -1;
  S._img = null;
  S.vlmAssessments = [];
  resetAssessVideoState();
  document.getElementById('clear-btn').style.display = 'none';
}
function resetReportForBlankSession(){
  S.reportEvent = ''; SR.reportEvent = ''; SR.reportPlace = '';
  S.reportDraft = null; SR.reportDraft = null;
  document.getElementById('rpt-date').textContent = `Generated ${new Date().toLocaleString('en-US',{year:'numeric',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'})}`;
  document.getElementById('rpt-tot').textContent = '—';
  document.getElementById('rpt-model').textContent = '—';
  ['ds0','ds1','ds2','ds3','ds4'].forEach(id => {
    const el = document.getElementById(`rpt-${id}`);
    if (el) el.textContent = '0 (0%)';
    const bar = document.getElementById(`rpt-bar-${id}`); if (bar) bar.style.width = '0';
  });
  ['rpt-severe','rpt-mean'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = '—'; });
  document.getElementById('rpt-narr').textContent = 'Analyze an image or run a survey before generating a report.';
  document.getElementById('rpt-recs').innerHTML = '';
  document.getElementById('rpt-vlm').innerHTML = '';
  document.getElementById('rpt-summary').innerHTML = '';
  document.getElementById('rpt-archetype').innerHTML = '';
}
function resetAssistantForBlankSession(){
  S.chat = [];
  S.chatThreads = {};
  SR.chat = [];
  SR.chatThreads = {};
  renderChatThread();
  const inputEl = document.getElementById('chat-in');
  if (inputEl) {
    inputEl.value = '';
    if (typeof autoResizeChatInput === 'function') autoResizeChatInput();
  }
}
async function startBlankSession(){
  const ok = confirm('Start a new blank session?\n\nThis will clear the current working Analyze, Survey, report and Assistant state and open a fresh session.\n\nMake sure to save your current session to Casework before proceeding if you want to keep a record of it.');
  if (!ok) return;
  const title = promptIncidentTitle('');
  if (title === null) return;
  resetAssessForBlankSession();
  resetReplay();
  resetReportForBlankSession();
  resetAssistantForBlankSession();
  S.activeContext = 'assess';
  S.view = 'assess';
  SR.chat = [];
  SR.chatThreads = {};
  OPS.incidentId = makeIncidentId();
  OPS.incidentTitle = title;
  OPS.reviewStatus = 'draft';
  OPS.lastSavedAt = '';
  OPS.lastSyncAt = '';
  OPS.pendingSync = false;
  OPS.lastError = '';
  AUTH.selectedIncidentId = '';
  AUTH.incidentDetail = null;
  refreshContextUI();
  updateAuthUI();
  fillReport();
  initCharts();
  nav('assess');
  saveLocalSnapshot();
  if (AUTH.user) await refreshCasework();
}
async function saveCurrentAsCase(){
  ensureIncidentMeta();
  if (AUTH.user && ['reviewer','admin'].includes(AUTH.user.role)) OPS.reviewStatus = OPS.reviewStatus === 'approved' ? 'approved' : 'in_review';
  await persistCurrentIncident('manual-save');
  alert('Current session updated.');
}
async function saveAsNewIncident(){
  const title = promptIncidentTitle(OPS.incidentTitle ? `${OPS.incidentTitle} copy` : '');
  if (title === null) return;
  OPS.incidentId = makeIncidentId();
  OPS.incidentTitle = title;
  OPS.reviewStatus = 'draft';
  AUTH.selectedIncidentId = '';
  AUTH.incidentDetail = null;
  refreshContextUI();
  updateAuthUI();
  await persistCurrentIncident('manual-save-new');
  alert(`Saved a new session: ${title}`);
}
function markReviewState(status){
  OPS.reviewStatus = status;
  refreshContextUI();
  updateAuthUI();
  queuePersistence('review-state');
  if (AUTH.selectedIncidentId) refreshCasework();
}
function setActiveContext(context){
  S.activeContext = context === 'survey' ? 'survey' : 'assess';
  refreshContextUI();
  syncCtxSwitchers();
  queuePersistence('context-switch');
}
function syncCtxSwitchers(){
  const isSurvey = S.activeContext === 'survey';
  ['dash','rpt','asst'].forEach(prefix => {
    const a = document.getElementById(`${prefix}-ctx-assess`);
    const s = document.getElementById(`${prefix}-ctx-survey`);
    if (a) a.classList.toggle('active', !isSurvey);
    if (s) s.classList.toggle('active', isSurvey);
  });
}
function ctxSwitch(context, page){
  setActiveContext(context);
  if (page === 'report') fillReport();
  else if (page === 'dash') { initCharts(); }
  else refreshContextUI();
}
function updateStatusBarCount(){
  const imgs = getActiveData().imgs || 0;
  const el = document.getElementById('sb-cnt');
  if (!el) return;
  el.innerHTML = imgs > 0
    ? `<div class="dot dg"></div>${imgs} image${imgs !== 1 ? 's' : ''} analyzed`
    : `<div class="dot dy"></div>0 images analyzed`;
}
function refreshContextUI(){
  const ctx = getActiveData();
  const label = getActiveContextLabel();
  const isSurvey = S.activeContext === 'survey';
  const totalBuildings = getContextBuildings(ctx);
  const frameBuildings = isSurvey ? getContextBuildings(ctx, 'frame') : totalBuildings;
  const sourceDetail = isSurvey
    ? `${SR.frameLabel || 'Geotagged frame session'}`
    : 'Single-image or video-frame detection session';
  const reportMethod = isSurvey
    ? (typeof RP !== 'undefined' && RP.isVideoMode ? 'Geotagged street-view video' : `Geotagged street-view imagery, ${SR.imgs || 0} frame${(SR.imgs || 0) === 1 ? '' : 's'}`)
    : 'Single street-view image';
  ensureIncidentMeta();

  document.getElementById('ctx-source').textContent = label;
  document.getElementById('ctx-incident').textContent = OPS.incidentTitle || 'Not assigned';
  updateReviewStatusChip();
  document.getElementById('ctx-i').textContent = ctx.imgs || 0;
  document.getElementById('ctx-m').textContent = getActiveModelLabel();
  document.getElementById('ctx-frame').textContent = isSurvey ? `${SR.frameLabel || 'No survey frame selected'} (${frameBuildings} building${frameBuildings !== 1 ? 's' : ''})` : 'Not applicable';
  document.getElementById('asst-context-sub').textContent = `Grounded in TORAL detections from ${label}`;
  document.getElementById('rpt-context-sub').textContent = `Source: ${label}, IN-CORE damage states`;
  document.getElementById('rpt-method').textContent = reportMethod;
  // (report header shows the generation date and time; see fillReport)
  updateReportModelNote?.();
  updateStatusBarCount();
  if (document.getElementById('chat-msgs')) {
    renderChatThread();
  }
}

document.addEventListener('click',()=>{document.getElementById('mpill-dd').classList.add('hidden');document.getElementById('sv-dd')?.classList.add('hidden');});
function svToggleDD(pill) {
  const dd = document.getElementById('sv-dd');
  const isHidden = dd.classList.contains('hidden');
  dd.classList.toggle('hidden');
  if (isHidden) {
    // Position dropdown below the pill using fixed coords
    const r = pill.getBoundingClientRect();
    dd.style.top = (r.bottom + 4) + 'px';
    dd.style.right = (window.innerWidth - r.right) + 'px';
    dd.style.left = 'auto';
  }
}
function svToggleVLM() {
  const tog = document.getElementById('sv-vlm-tog');
  tog.classList.toggle('on');
  svVlmOn = tog.classList.contains('on');
  document.getElementById('sv-vlm-config').classList.toggle('hidden', !svVlmOn);
  if (!svVlmOn) {
    // Hide output when assessment is turned off
    document.getElementById('rp-vlm-card').classList.add('hidden');
  } else {
    // If there is already output from a previous run, reveal it
    const out = document.getElementById('rp-vlm-output');
    const hasContent = out && !out.querySelector('.sv-output-empty') && out.innerHTML.trim() !== '';
    if (hasContent) document.getElementById('rp-vlm-card').classList.remove('hidden');
  }
  GeoVoice?.refreshHelpState?.();
}
function toggleDD(e){e.stopPropagation();document.getElementById('mpill-dd').classList.toggle('hidden');}
function selFromPill(id,lbl,optId){
  selM(id,lbl,document.getElementById('mc-'+{rtdetr:'rt',yolo11x:'y11x',yolo11n:'y11n'}[id]));
  ['mopt-toral','mopt-rtdetr','mopt-yolo11x','mopt-yolo11n'].forEach(o=>{
    const el=document.getElementById(o);if(!el)return;
    el.classList.toggle('active-opt',o===optId);
    el.querySelector('.mpill-check').classList.toggle('hidden',o!==optId);
  });
  document.getElementById('mpill-dd').classList.add('hidden');
}
function nav(v){
  document.querySelectorAll('[id^="v-"]').forEach(e=>e.classList.add('hidden'));
  document.getElementById('v-'+v).classList.remove('hidden');
  document.querySelectorAll('.nb').forEach(e=>e.classList.remove('active'));
  const navBtnMap={assess:'nav-assess-btn',replay:'nav-replay-btn',dashboard:'nav-dashboard-btn',report:'nav-report-btn',research:'nav-research-btn',assistant:'nav-assistant-btn',cases:'nav-cases-btn',admin:'nav-admin-btn',settings:'nav-settings-btn'};
  document.getElementById(navBtnMap[v])?.classList.add('active');
  if(v==='assess') setActiveContext('assess');
  if(v==='replay') setActiveContext('survey');
  S.view=v;if(v==='dashboard'){initCharts();syncCtxSwitchers();}if(v==='report'){fillReport();syncCtxSwitchers();}if(v==='research'){initResearchPage();}if(v==='assistant'){refreshContextUI();syncCtxSwitchers();}if(v==='cases'){refreshCasework();updateAuthUI();}if(v==='admin'){refreshAdminSurface();updateAuthUI();}if(v==='replay'){initReplayMap();if(!RP.frames.length) restoreSurveyReplayFromSnapshot({survey:SR});}queuePersistence('nav');
}
function selM(id,lbl,el){
  ['mc-rt','mc-y11x','mc-y11n'].forEach(c=>document.getElementById(c)?.classList.remove('sel'));
  el?.classList.add('sel');S.model=id;S.mLabel=lbl;
  document.getElementById('mpill-lbl').textContent=lbl;
  document.getElementById('rpt-model').textContent=(id==='toral'?'TORAL two-stage: RT-DETR-L detector + DINOv2 ordinal grader':id==='rtdetr'?'RT-DETR-L + Ordinal Supervision (psi=0.5, K=1)':id==='yolo11x'?'YOLO11x Baseline':'YOLO11n Baseline');
  refreshContextUI();
  queuePersistence('model-change');
}
function selProv(el,p){document.querySelectorAll('.pc').forEach(c=>c.classList.remove('sel'));el.classList.add('sel');const prov=normalizeProvider(p);S.provider=prov;setProviderSelects(prov);document.getElementById('sb-prov').textContent=providerMeta(prov).status;updAsst?.();}
function toggleVLM(){const tog=document.getElementById('vlm-tog');tog.classList.toggle('on');S.vlmOn=tog.classList.contains('on');document.getElementById('vlm-config').classList.toggle('hidden',!S.vlmOn);updateAssessAssistantButtonState();if(!S.vlmOn){document.getElementById('vlm-card').classList.add('hidden');document.getElementById('vlm-output').innerHTML='';}const vlmFrameBtn=document.getElementById('vlm-frame-btn');if(vlmFrameBtn)vlmFrameBtn.classList.toggle('hidden',!(S.vlmOn&&S.videoFrames.length>0));syncVlmImageBtn();}
async function onFiles(files){
  if (!files?.[0] || !S.demoSelected || !String(S.demoSelected).endsWith('/' + files[0].name)) { S.demoSelected = null; document.querySelectorAll('.az-demo').forEach(b => b.classList.remove('selected')); }
  const list=document.getElementById('file-list');list.innerHTML='';list.style.display='block';
  S._img=null;S._activeFileIdx=0;resetAssessVideoState();
  let isVid=false;
  const allFiles=Array.from(files);
  allFiles.forEach((f,i)=>{
    if(f.type?.startsWith('video/'))isVid=true;
    const d=document.createElement('div');
    d.id=`fl-item-${i}`;
    d.style.cssText='display:flex;align-items:center;gap:8px;padding:6px 8px;font-size:12px;cursor:pointer;transition:background .12s;border-bottom:0.5px solid var(--color-border-tertiary);';
    if(i===0)d.style.background='var(--color-background-tertiary)';
    d.innerHTML=`<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" opacity=".5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${f.name}</span><span style="color:var(--color-text-secondary);flex-shrink:0;">${(f.size/1024).toFixed(0)} KB</span>`;
    d.onmouseenter=()=>{if(i!==S._activeFileIdx)d.style.background='var(--color-background-secondary)';};
    d.onmouseleave=()=>{if(i!==S._activeFileIdx)d.style.background='';};
    d.onclick=()=>selectAssessFile(i);
    list.appendChild(d);
  });
  document.getElementById('frame-panel').classList.toggle('hidden',!isVid);
  const videoF=allFiles.find(f=>f.type?.startsWith('video/'));
  if(videoF) await buildFrameStrip(videoF);
  const imgF=allFiles.find(f=>f.type?.startsWith('image/'));
  if(imgF)loadImgPreview(imgF);
  else{ // no image: back to the empty state (an image keeps its preview, so nothing flashes)
    document.getElementById('preview-placeholder').classList.remove('hidden');
    document.getElementById('preview-wrap').classList.add('hidden');
  }
  document.getElementById('prev-note').classList.add('hidden');
  document.getElementById('prev-status').textContent='Awaiting analysis';
  document.getElementById('no-det').classList.remove('hidden');
  document.getElementById('det-list').classList.add('hidden');
  document.getElementById('det-dist').classList.add('hidden');
  document.getElementById('det-cnt').textContent='No analysis run';
  document.getElementById('vlm-card').classList.add('hidden');
  syncVlmImageBtn();
}

function selectAssessFile(idx){
  const fi=document.getElementById('fi');
  const allFiles=Array.from(fi.files||[]);
  if(!allFiles[idx])return;
  // Deselect old, select new
  const old=document.getElementById(`fl-item-${S._activeFileIdx}`);
  if(old)old.style.background='';
  S._activeFileIdx=idx;
  const el=document.getElementById(`fl-item-${idx}`);
  if(el)el.style.background='var(--color-background-tertiary)';
  const f=allFiles[idx];
  if(f.type?.startsWith('image/'))loadImgPreview(f);
  document.getElementById('vlm-card').classList.add('hidden');
  document.getElementById('prev-status').textContent='Image selected — run analysis';
  syncVlmImageBtn();
}

function syncVlmImageBtn(){
  const fi=document.getElementById('fi');
  const hasImages=Array.from(fi?.files||[]).some(f=>f.type?.startsWith('image/'));
  const btn=document.getElementById('vlm-image-btn');
  if(btn)btn.classList.toggle('hidden',!(S.vlmOn&&hasImages));
}
function resetAssessVideoState(){
  if(S.videoUrl) URL.revokeObjectURL(S.videoUrl);
  S.videoUrl=null;
  S.videoFrames=[];
  S.videoFrameIdx=0;
}
function onDrop(e) {
    e.preventDefault();
    document.getElementById('dz').classList.remove('over');
    const dt = new DataTransfer();
    Array.from(e.dataTransfer.files).forEach(f => dt.items.add(f));
    document.getElementById('fi').files = dt.files;  // ← populate file input
    onFiles(e.dataTransfer.files);
}
// Size the preview canvas exactly like the detection result (fit to 480 px high) so the image
// does not change size or shape when the boxes are drawn.
function sizeCanvasForImage(img){const c=document.getElementById('det-canvas');const sc=Math.min(1,480/img.height);c.width=Math.round(img.width*sc);c.height=Math.round(img.height*sc);S._canvasScale=sc;}
function loadImgPreview(file){const r=new FileReader();r.onload=ev=>{const img=new Image();img.onload=()=>{S._img=img;sizeCanvasForImage(img);drawCanvas([],- 1);document.getElementById('preview-placeholder').classList.add('hidden');document.getElementById('preview-wrap').classList.remove('hidden');document.getElementById('prev-status').textContent='Ready. Click Analyze to detect buildings.';window.syncDemoStrip?.();};img.src=ev.target.result;};r.readAsDataURL(file);}
async function buildFrameStrip(videoFile){
  const strip=document.getElementById('frame-strip');
  strip.innerHTML='<div style="font-size:11px;color:var(--color-text-secondary);padding:6px 0;">Loading preview frames…</div>';
  S.videoUrl=URL.createObjectURL(videoFile);

  const video=document.createElement('video');
  video.preload='metadata';
  video.muted=true;
  video.playsInline=true;
  video.src=S.videoUrl;

  const waitFor=(event)=>new Promise((resolve,reject)=>{
    const onOk=()=>{cleanup();resolve();};
    const onErr=()=>{cleanup();reject(new Error(`Video ${event} failed`));};
    const cleanup=()=>{video.removeEventListener(event,onOk);video.removeEventListener('error',onErr);};
    video.addEventListener(event,onOk,{once:true});
    video.addEventListener('error',onErr,{once:true});
  });

  try{
    await waitFor('loadedmetadata');
    const duration=Math.max(video.duration||0,1);
    const frameCount=Math.min(6,Math.max(3,Math.floor(duration)));
    const times=Array.from({length:frameCount},(_,i)=>Number((((i+1)/(frameCount+1))*duration).toFixed(2)));
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    canvas.width=160;
    canvas.height=90;
    S.videoFrames=[];
    strip.innerHTML='';

    for(let i=0;i<times.length;i++){
      await new Promise((resolve,reject)=>{
        const onSeeked=()=>{
          video.removeEventListener('seeked',onSeeked);
          resolve();
        };
        const onErr=()=>{
          video.removeEventListener('seeked',onSeeked);
          reject(new Error('Frame seek failed'));
        };
        video.addEventListener('seeked',onSeeked,{once:true});
        video.addEventListener('error',onErr,{once:true});
        video.currentTime=times[i];
      });
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      S.videoFrames.push({
        time: times[i],
        label: formatVideoTimestamp(times[i]),
        thumb: canvas.toDataURL('image/jpeg',0.7),
      });
    }

    S.videoFrameIdx=0;
    renderFrameStrip();
    document.getElementById('prev-status').textContent='Video loaded — choose a frame and run analysis';
  }catch(_){
    S.videoFrames=[{time:0,label:'0:00',thumb:''}];
    S.videoFrameIdx=0;
    renderFrameStrip();
    document.getElementById('prev-status').textContent='Video loaded — defaulting to first frame';
  }
}
function renderFrameStrip(){
  const strip=document.getElementById('frame-strip');
  strip.innerHTML='';
  S.videoFrames.forEach((frame,i)=>{
    const d=document.createElement('div');
    d.className='frame-item'+(i===S.videoFrameIdx?' sel':'');
    d.onclick=()=>{
      S.videoFrameIdx=i;
      renderFrameStrip();
    };
    d.innerHTML=`<div class="frame-thumb">${frame.thumb?`<img src="${frame.thumb}" alt="Video frame ${i+1}" style="width:100%;height:100%;object-fit:cover;display:block;">`:`frame ${i+1}`}</div><div class="frame-lbl">${frame.label}</div>`;
    strip.appendChild(d);
  });
  // Show "Analyze Frame with VLM" button only when VLM is enabled and frames exist
  const vlmFrameBtn = document.getElementById('vlm-frame-btn');
  if (vlmFrameBtn) vlmFrameBtn.classList.toggle('hidden', !(S.vlmOn && S.videoFrames.length > 0));
}
async function runVLMOnSelectedImage(){
  setActiveContext('assess');
  const fi=document.getElementById('fi');
  const file=(fi?.files||[])[S._activeFileIdx||0];
  if(!file||!file.type?.startsWith('image/')){alert('No image selected.');return;}
  if(!S.vlmOn){alert('Enable VLM assessment first.');return;}
  const card=document.getElementById('vlm-card');
  const think=document.getElementById('vlm-thinking');
  const output=document.getElementById('vlm-output');
  const prov=normalizeProvider(document.getElementById('vlm-sel').value);
  document.getElementById('vlm-prov-lbl').textContent=providerDisplayName(prov);
  card.classList.remove('hidden');output.innerHTML='';think.classList.remove('hidden');
  const apiUrl=(document.getElementById('api-url').value||'').trim()||'http://localhost:8000';
  const key=getProviderKey(prov);
  try{
    const formData=new FormData();
    formData.append('file',file);
    if(key)formData.append('api_key',key);
    const resp=await fetch(`${apiUrl}/vlm?provider=${prov}${ollamaModelQuery(prov,'vlm')}`,{method:'POST',body:formData});
    if(!resp.ok)throw new Error(`HTTP ${resp.status}`);
    const data=await resp.json();
    const txt=data.content?.[0]?.text||'[]';
    const parsed=parseVlmAssessment(txt);
    const structured=parsed.filter(b=>/^DS[0-4]$/.test(b.overall||''));
    if(structured.length)S.vlmAssessments=(S.vlmAssessments||[]).concat(structured);
    queuePersistence('vlm-complete');
    if(structured.length)initCharts();
    think.classList.add('hidden');
    output.innerHTML=buildCollapsibles(parsed);
  }catch(e){
    think.classList.add('hidden');
    output.innerHTML=`<div style="padding:10px;color:var(--color-error,#c0392b);font-size:12px;">VLM failed: ${e.message}</div>`;
  }
}
async function runVLMOnAssessFrame(){
  setActiveContext('assess');
  if(!S.vlmOn){alert('Enable VLM assessment first (toggle the switch in the Multimodal AI Assessment card).');return;}
  const frame=S.videoFrames[S.videoFrameIdx];
  if(!frame||!frame.thumb){alert('No frame selected. Extract frames from a video first.');return;}
  const card=document.getElementById('vlm-card');
  const think=document.getElementById('vlm-thinking');
  const output=document.getElementById('vlm-output');
  const prov=normalizeProvider(document.getElementById('vlm-sel').value);
  document.getElementById('vlm-prov-lbl').textContent=providerDisplayName(prov);
  card.classList.remove('hidden');
  output.innerHTML='';
  think.classList.remove('hidden');
  const apiUrl=(document.getElementById('api-url').value||'').trim()||'http://localhost:8000';
  const key=getProviderKey(prov);
  try{
    // Convert frame data URL → Blob → File
    const fetchRes=await fetch(frame.thumb);
    const blob=await fetchRes.blob();
    const file=new File([blob],'frame.jpg',{type:'image/jpeg'});
    const formData=new FormData();
    formData.append('file',file);
    if(key)formData.append('api_key',key);
    const resp=await fetch(`${apiUrl}/vlm?provider=${prov}${ollamaModelQuery(prov,'vlm')}`,{method:'POST',body:formData});
    if(!resp.ok)throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    const data=await resp.json();
    const txt=data.content?.[0]?.text||'[]';
    const parsed=parseVlmAssessment(txt);
    const structured=parsed.filter(b=>/^DS[0-4]$/.test(b.overall||''));
    if(structured.length)S.vlmAssessments=(S.vlmAssessments||[]).concat(structured);
    queuePersistence('vlm-complete');
    if(structured.length)initCharts();
    think.classList.add('hidden');
    output.innerHTML=buildCollapsibles(parsed);
  }catch(e){
    think.classList.add('hidden');
    output.innerHTML=`<div style="padding:10px;color:var(--color-error,#c0392b);font-size:12px;">VLM frame assessment failed: ${e.message}</div>`;
  }
}
function formatVideoTimestamp(seconds){
  const mins=Math.floor(seconds/60);
  const secs=Math.floor(seconds%60);
  return `${mins}:${secs.toString().padStart(2,'0')}`;
}
// Session totals keep one result set per image: analyzing the same image again (for example with
// another model) replaces its earlier results instead of counting its buildings twice.
function addImageResults(key, res){
  const had = (S.results || []).some(r => r.img === key);
  const tagged = res.map(r => ({ ...r, img: key }));
  if (had) {
    S.results = S.results.filter(r => r.img !== key).concat(tagged);
  } else {
    S.results = [...(S.results || []), ...tagged];
    S.imgs++;
  }
  S.buildings = S.results.length;
  S.resultsModel = S.model;
  S.lastImgKey = key;
}
async function runAnalysis() {
  document.getElementById('az-demo-strip')?.setAttribute('hidden', '');
  const lbl = document.getElementById('run-lbl'), sp = document.getElementById('run-sp');
  lbl.textContent = 'Analyzing...'; sp.classList.remove('hidden');
  document.getElementById('clear-btn').style.display = 'inline-flex';
  const apiUrl = document.getElementById('api-url').value.trim();
  // const apiUrl = 'http://localhost:8000'; // hardcoded for easier testing - change as needed
  const fileInput = document.getElementById('fi');

  // If no backend URL or no file uploaded, fall back to simulation
  if (!apiUrl || !fileInput.files.length) {
    await runSimulation();
    lbl.textContent = 'Analyze'; sp.classList.add('hidden');
    return;
  }

  try {
    const activeFile = fileInput.files[S._activeFileIdx||0];
    const formData = new FormData();
    formData.append('file', activeFile);
    const modelIdMap = {
      'toral': 'toral',
      'rtdetr': 'rtdetr-ord',
      'yolo11x': 'yolo11x',
      'yolo11n': 'yolo11n'
    };
    console.log('Sending model_id:', S.model);
    formData.append('conf', '0.25');
    const modelId = modelIdMap[S.model];  // e.g. 'yolo11x', 
    if (activeFile.type?.startsWith('video/')) {
      const videoResp = await analyzeAssessVideo(apiUrl, activeFile, modelId);
      if (!videoResp.ok) throw new Error(`Server error: ${videoResp.status}`);
      const videoData = await videoResp.json();
      await renderAssessVideoResult(videoData);

      const videoRes = videoData.detections.map(d => ({
        ds: d.ds_id, conf: d.confidence,
        c: d.ds_color, bg: d.ds_color + '22', tc: d.ds_color,
        bbox: d.bbox_xyxy
      }));

      addImageResults(`${activeFile.name}|${activeFile.size}|${activeFile.lastModified}|${videoData.timestamp_sec ?? 0}`, videoRes);
      document.getElementById('sb-cnt').innerHTML = `<div class="dot dg"></div>${S.imgs} image${S.imgs>1?'s':''} analyzed`;
      refreshContextUI();
      autoWriteReport(S);
      if (S.vlmOn) document.getElementById('vlm-card').classList.add('hidden');
      document.getElementById('sb-sim-status').textContent = 'TORAL: live mode';
      document.getElementById('sb-sim-status').previousElementSibling.className = 'dot dg';
      const el = document.getElementById('endpoint-status');
      el.textContent = 'Live mode';
      el.style.color = '#4a9e6b';
      lbl.textContent = 'Analyze'; sp.classList.add('hidden');
      return;
    }
    const resp = await fetch(`${apiUrl}/predict?model_id=${modelId}&conf=0.25`, {
        method: 'POST',
        body: formData   // only the file in formData now
    });
    if (!resp.ok) throw new Error(`Server error: ${resp.status}`);
    const data = await resp.json();
    S._lastDetections = data.detections || [];

    // Draw on canvas ourselves using bbox coordinates
    const canvas = document.getElementById('det-canvas');
    const wrap = document.getElementById('preview-wrap');
    document.getElementById('preview-placeholder').classList.add('hidden');
    wrap.classList.remove('hidden');

    // First draw the original image, then overlay boxes
    const bgImg = new Image();
    bgImg.onload = () => {
      // Scale canvas to fit within MAX_H — prevents portrait images from elongating the pane
      const MAX_H = 480;
      const sc = Math.min(1, MAX_H / bgImg.height);
      canvas.width  = Math.round(bgImg.width  * sc);
      canvas.height = Math.round(bgImg.height * sc);
      S._canvasScale = sc;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height);

      const dsMaplong = {'DS0':'DS0-Undamaged','DS1':'DS1-Slight','DS2':'DS2-Moderate','DS3':'DS3-Extensive','DS4':'DS4-Complete'};
      data.detections.forEach((det, i) => {
        const color = det.ds_color;
        const [x1, y1, x2, y2] = det.bbox_xyxy.map(v => Math.round(v * sc));
        const w = x2 - x1, h = y2 - y1;
        drawDetBox(ctx, x1, y1, w, h, det.ds_id, det.confidence, color, i === S.activeBox, canvas.width);
      });

      // Store boxes in SCALED coordinates so drawCanvas (which uses canvas pixels) is accurate
      S.detBoxes = data.detections.map(d => ({
        ds: d.ds_id, conf: d.confidence, toral: d.toral || null,
        c: d.ds_color, bg: d.ds_color + '22', tc: d.ds_color,
        x: Math.round(d.bbox_xyxy[0] * sc), y: Math.round(d.bbox_xyxy[1] * sc),
        w: Math.round((d.bbox_xyxy[2] - d.bbox_xyxy[0]) * sc),
        h: Math.round((d.bbox_xyxy[3] - d.bbox_xyxy[1]) * sc)
      }));
      S._img = bgImg;
    };
    // Use the raw uploaded image as background
    bgImg.src = URL.createObjectURL(fileInput.files[S._activeFileIdx||0]);

    document.getElementById('preview-placeholder').classList.add('hidden');
    wrap.classList.remove('hidden');
    document.getElementById('prev-note').classList.remove('hidden');
    document.getElementById('prev-status').textContent = `${data.detection_count} buildings detected in ${data.inference_ms} ms`;

    // Populate detection list from real results
    const res = data.detections.map(d => ({
      ds: d.ds_id, conf: d.confidence,
      c: d.ds_color, bg: d.ds_color + '22', tc: d.ds_color,
      bbox: d.bbox_xyxy
    }));
    
    document.getElementById('no-det').classList.add('hidden');
    document.getElementById('det-list').classList.remove('hidden');
    document.getElementById('det-dist').classList.remove('hidden');
    document.getElementById('det-cnt').textContent = `${data.detection_count} detections`;

    const list = document.getElementById('det-list'); list.innerHTML = '';
    const dsMapshort = {'DS0':'DS0', 'DS1':'DS1', 'DS2':'DS2', 'DS3':'DS3', 'DS4':'DS4'};
    res.forEach((r, i) => {
      const d = document.createElement('div'); d.className = 'det-row';
      d.innerHTML = `<div class="det-th" style="background:${r.bg};color:${r.c};">${dsMapshort[r.ds]}</div>
      <div class="det-inf"><div class="det-n">Building ${String(i+1).padStart(3,'0')}</div>
      <div class="det-m">IN-CORE ${dsMapshort[r.ds]}, ${S.mLabel}</div></div>
      <div class="cw"><div class="cv">${Math.round(r.conf*100)}%</div>
      <div class="cb2"><div class="cf" style="width:${Math.round(r.conf*100)}%;background:${r.c};"></div></div></div>`;
      d.onclick = () => hilightBox(i);
      list.appendChild(d);
    });

    // Damage distribution bars
    const bars = document.getElementById('dist-bars'); bars.innerHTML = '';
    const dc = {DS0:'#4a9e6b',DS1:'#f0c040',DS2:'#e8883a',DS3:'#d44e2a',DS4:'#8b1a1a'};
    Object.entries(data.damage_distribution).forEach(([k, v]) => {
      if (!v) return;
      const pct = Math.round((v / data.detection_count) * 100);
      bars.innerHTML += `<div class="sev-r"><div class="sev-l">${k}</div><div class="sev-bw"><div class="sev-b" style="width:${pct}%;background:${dc[k]};"></div></div><div class="sev-c">${v}</div></div>`;
    });

    addImageResults(`${activeFile.name}|${activeFile.size}|${activeFile.lastModified}`, res);
    document.getElementById('sb-cnt').innerHTML = `<div class="dot dg"></div>${S.imgs} image${S.imgs>1?'s':''} analyzed`;
    refreshContextUI();
    autoWriteReport(S);

    if (S.vlmOn && fileInput.files.length > 0) await runVLM(res);
    // Update status to live mode after successful backend response
    document.getElementById('sb-sim-status').textContent = 'TORAL: live mode';
    document.getElementById('sb-sim-status').previousElementSibling.className = 'dot dg';
    const el = document.getElementById('endpoint-status');
    el.textContent = 'Live mode';
    el.style.color = '#4a9e6b';

  } catch (e) {
    console.error(e);
    // Fall back to simulation if backend call fails
    document.getElementById('sb-sim-status').textContent = 'TORAL: simulation mode';
    document.getElementById('sb-sim-status').previousElementSibling.className = 'dot dy';
    await runSimulation();
  }

  lbl.textContent = 'Analyze'; sp.classList.add('hidden');
}
async function analyzeAssessVideo(apiUrl, file, modelId){
  const formData = new FormData();
  formData.append('file', file);
  const selected = S.videoFrames[S.videoFrameIdx];
  const ts = selected ? selected.time : 0;
  return fetch(`${apiUrl}/predict/video-frame?model_id=${modelId}&conf=0.25&timestamp_sec=${encodeURIComponent(ts)}`, {
    method: 'POST',
    body: formData
  });
}
async function renderAssessVideoResult(data){
  const canvas = document.getElementById('det-canvas');
  const wrap = document.getElementById('preview-wrap');
  document.getElementById('preview-placeholder').classList.add('hidden');
  wrap.classList.remove('hidden');

  const bgImg = new Image();
  await new Promise((resolve,reject)=>{
    bgImg.onload = resolve;
    bgImg.onerror = reject;
    bgImg.src = `data:image/jpeg;base64,${data.extracted_frame_b64}`;
  });

  const sc2 = Math.min(1, 480 / bgImg.height);
  canvas.width  = Math.round(bgImg.width  * sc2);
  canvas.height = Math.round(bgImg.height * sc2);
  S._canvasScale = sc2;

  S.detBoxes = data.detections.map(d => ({
    ds: d.ds_id, conf: d.confidence,
    c: d.ds_color, bg: d.ds_color + '22', tc: d.ds_color,
    x: Math.round(d.bbox_xyxy[0] * sc2), y: Math.round(d.bbox_xyxy[1] * sc2),
    w: Math.round((d.bbox_xyxy[2] - d.bbox_xyxy[0]) * sc2),
    h: Math.round((d.bbox_xyxy[3] - d.bbox_xyxy[1]) * sc2)
  }));
  S._img = bgImg;
  if (data.annotated_image_b64) {
    const annotatedImg = new Image();
    await new Promise((resolve,reject)=>{
      annotatedImg.onload = resolve;
      annotatedImg.onerror = reject;
      annotatedImg.src = `data:image/jpeg;base64,${data.annotated_image_b64}`;
    });
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(annotatedImg, 0, 0, canvas.width, canvas.height);
  } else {
    drawCanvas(S.detBoxes, -1);
  }

  document.getElementById('prev-note').classList.remove('hidden');
  document.getElementById('prev-status').textContent = `${data.detection_count} buildings detected in ${data.inference_ms} ms at ${formatVideoTimestamp(data.timestamp_sec || 0)}`;

  const res = data.detections.map(d => ({
    ds: d.ds_id, conf: d.confidence,
    c: d.ds_color, bg: d.ds_color + '22', tc: d.ds_color,
    bbox: d.bbox_xyxy
  }));

  document.getElementById('no-det').classList.add('hidden');
  document.getElementById('det-list').classList.remove('hidden');
  document.getElementById('det-dist').classList.remove('hidden');
  document.getElementById('det-cnt').textContent = `${data.detection_count} detections`;

  const list = document.getElementById('det-list'); list.innerHTML = '';
  const dsMapshort = {'DS0':'DS0', 'DS1':'DS1', 'DS2':'DS2', 'DS3':'DS3', 'DS4':'DS4'};
  res.forEach((r, i) => {
    const d = document.createElement('div'); d.className = 'det-row';
    d.innerHTML = `<div class="det-th" style="background:${r.bg};color:${r.c};">${dsMapshort[r.ds]}</div>
    <div class="det-inf"><div class="det-n">Building ${String(i+1).padStart(3,'0')}</div>
    <div class="det-m">IN-CORE ${dsMapshort[r.ds]}, ${S.mLabel}</div></div>
    <div class="cw"><div class="cv">${Math.round(r.conf*100)}%</div>
    <div class="cb2"><div class="cf" style="width:${Math.round(r.conf*100)}%;background:${r.c};"></div></div></div>`;
    d.onclick = () => hilightBox(i);
    list.appendChild(d);
  });

  const bars = document.getElementById('dist-bars'); bars.innerHTML = '';
  const dc = {DS0:'#4a9e6b',DS1:'#f0c040',DS2:'#e8883a',DS3:'#d44e2a',DS4:'#8b1a1a'};
  Object.entries(data.damage_distribution).forEach(([k, v]) => {
    if (!v) return;
    const pct = Math.round((v / Math.max(data.detection_count,1)) * 100);
    bars.innerHTML += `<div class="sev-r"><div class="sev-l">${k}</div><div class="sev-bw"><div class="sev-b" style="width:${pct}%;background:${dc[k]};"></div></div><div class="sev-c">${v}</div></div>`;
  });
}
async function runSimulation(){
  const el = document.getElementById('endpoint-status');
  el.textContent = 'Simulation mode';
  el.style.color = '#ba7517';
  document.getElementById('sb-sim-status').textContent = 'TORAL: simulation mode';
  document.getElementById('sb-sim-status').previousElementSibling.className = 'dot dy';
  const lbl=document.getElementById('run-lbl'),sp=document.getElementById('run-sp');lbl.textContent='Analyzing...';sp.classList.remove('hidden');await sleep(1400);
  const res=MOCK[S.model]||MOCK.rtdetr;
  const canvas = document.getElementById('det-canvas');
  const W = canvas.width || 500;
  const H = canvas.height || 375;
  const sb = [
      {x: W*0.07, y: H*0.15, w: W*0.22, h: H*0.35},
      {x: W*0.33, y: H*0.13, w: W*0.20, h: H*0.32},
      {x: W*0.56, y: H*0.18, w: W*0.23, h: H*0.30},
      {x: W*0.78, y: H*0.14, w: W*0.20, h: H*0.33},
  ];
  S.detBoxes=res.map((r,i)=>({...r,...sb[i%sb.length]}));S.activeBox=-1;
  drawCanvas(S.detBoxes,-1);
  document.getElementById('preview-placeholder').classList.add('hidden');document.getElementById('preview-wrap').classList.remove('hidden');document.getElementById('prev-note').classList.remove('hidden');document.getElementById('prev-status').textContent=res.length+' buildings detected';
  document.getElementById('no-det').classList.add('hidden');document.getElementById('det-list').classList.remove('hidden');document.getElementById('det-dist').classList.remove('hidden');document.getElementById('det-cnt').textContent=res.length+' detections';
  const list=document.getElementById('det-list');list.innerHTML='';
  res.forEach((r,i)=>{const d=document.createElement('div');d.className='det-row';d.innerHTML=`<div class="det-th" style="background:${r.bg};color:${r.tc};">${r.ds}</div><div class="det-inf"><div class="det-n">Building ${String(i+1).padStart(3,'0')}</div><div class="det-m">IN-CORE ${r.ds}, ${S.mLabel}</div></div><div class="cw"><div class="cv">${Math.round(r.conf*100)}%</div><div class="cb2"><div class="cf" style="width:${Math.round(r.conf*100)}%;background:${r.c};"></div></div></div>`;d.onclick=()=>hilightBox(i);list.appendChild(d);});
  const cnt={DS0:0,DS1:0,DS2:0,DS3:0,DS4:0};res.forEach(r=>cnt[r.ds]++);
  const dc={DS0:'#4a9e6b',DS1:'#f0c040',DS2:'#e8883a',DS3:'#d44e2a',DS4:'#8b1a1a'};
  const bars=document.getElementById('dist-bars');bars.innerHTML='';
  Object.entries(cnt).forEach(([k,v])=>{if(!v)return;const p=Math.round((v/res.length)*100);bars.innerHTML+=`<div class="sev-r"><div class="sev-l">${k}</div><div class="sev-bw"><div class="sev-b" style="width:${p}%;background:${dc[k]};"></div></div><div class="sev-c">${v}</div></div>`;});
  S.imgs++;S.buildings+=res.length;S.results=res;S.resultsModel=S.model;document.getElementById('sb-cnt').innerHTML=`<div class="dot dg"></div>${S.imgs} image${S.imgs>1?'s':''} analyzed`;refreshContextUI();
  lbl.textContent='Analyze';sp.classList.add('hidden');if(S.vlmOn)await runVLM(res);
}
// Detection box + compact label ("DS3 56%"), shared by every canvas render.
function drawDetBox(ctx, x, y, w, h, ds, conf, color, active, canvasW) {
  const k = Math.max(1, (canvasW || 900) / 900);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color; ctx.lineWidth = (active ? 3 : 2) * k;
  ctx.strokeRect(x, y, w, h);
  if (active) { ctx.fillStyle = color + '2e'; ctx.fillRect(x, y, w, h); }
  const fontPx = Math.round(12 * k), padX = 6 * k, hgt = Math.round(19 * k), r = 5 * k;
  ctx.font = `600 ${fontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`;
  const label = `${ds} ${Math.round(conf * 100)}%`;
  const tw = ctx.measureText(label).width + padX * 2;
  const lw = ctx.lineWidth, lx = x - lw / 2;
  const above = y - hgt - lw / 2 >= 0;
  // The tag sits flush on the box edge: above it when there is room, otherwise inside the top.
  const ly = above ? y - hgt + lw / 2 : y - lw / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  const radii = above ? [r, r, 0, 0] : [0, 0, r, r];
  if (ctx.roundRect) ctx.roundRect(lx, ly, tw, hgt, radii); else ctx.rect(lx, ly, tw, hgt);
  ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
  ctx.fillText(label, lx + padX, ly + hgt / 2 + 0.5);
  ctx.restore();
}
function drawCanvas(boxes,activeIdx){
  const canvas = document.getElementById('det-canvas');
  const W = canvas.width || 500;
  const H = canvas.height || 375;
  const ctx = canvas.getContext('2d');
  const scale = Math.max(W, H) / 1280;
  const lineW = Math.max(2, Math.round(2.2 * scale));
  const fontPx = Math.max(16, Math.round(24 * scale));
  const labelPad = Math.max(8, Math.round(10 * scale));

  // If canvas hasn't been sized yet, ensure defaults
  if (!canvas.width) { canvas.width = W; canvas.height = H; }

  if (S._img) {
    ctx.clearRect(0,0,W,H);
    ctx.drawImage(S._img, 0, 0, W, H);
  } else {
    ctx.fillStyle='#2a3040';ctx.fillRect(0,0,W,H);
    ctx.fillStyle='#3a4050';ctx.fillRect(0,H*.6,W,H*.4);
    ctx.fillStyle='#222830';ctx.fillRect(0,H*.55,W,H*.08);
    [40,155,270,378].forEach(x=>{ctx.fillStyle='#4a5060';ctx.fillRect(x,H*.15,92,H*.42);ctx.fillStyle='#3a4050';ctx.fillRect(x+5,H*.15,82,H*.18);});
  }

  boxes.forEach((b,i)=>{
    drawDetBox(ctx, b.x, b.y, b.w, b.h, b.ds, b.conf, DSC[b.ds] || '#888', i === activeIdx, W);
  });
}
function clearAssess() {
    if (!confirm('Reset the image assessment? The current analysis results will be cleared.')) return;
    // Reset preview
    document.getElementById('preview-placeholder').classList.remove('hidden');
    document.getElementById('preview-wrap').classList.add('hidden');
    document.getElementById('prev-note').classList.add('hidden');
    document.getElementById('prev-status').textContent = 'Awaiting analysis';
    // Reset detections
    document.getElementById('no-det').classList.remove('hidden');
    document.getElementById('det-list').classList.add('hidden');
    document.getElementById('det-dist').classList.add('hidden');
    document.getElementById('det-cnt').textContent = 'No analysis run';
    // Reset VLM
    document.getElementById('vlm-card').classList.add('hidden');
    document.getElementById('vlm-output').innerHTML = '';
    // Reset file input
    document.getElementById('fi').value = '';
    document.getElementById('file-list').style.display = 'none';
    document.getElementById('frame-panel').classList.add('hidden');
    // Reset state (keep backend/model/key connections)
    S.results = [];
    S.detBoxes = [];
    S.activeBox = -1;
    S._img = null;
    resetAssessVideoState();
    // Hide clear button
    document.getElementById('clear-btn').style.display = 'none';
    refreshContextUI();
}
function hilightBox(idx){document.querySelectorAll('.det-row').forEach((r,i)=>r.classList.toggle('highlighted',i===idx));if(S.activeBox===idx){S.activeBox=-1;drawCanvas(S.detBoxes,-1);}else{S.activeBox=idx;drawCanvas(S.detBoxes,idx);}}
const MV=[
  {roofCovering:{obs:'~10% surface damage',ds:'DS1'},windowDoor:{obs:'1 broken pane',ds:'DS1'},roofSheathing:{obs:'No sheathing failure',ds:'DS0'},roofWall:{obs:'No connection failure',ds:'DS0'},overall:'DS1',rationale:'Slight damage — rightmost column is DS1.',confidence:'Medium'},
  {roofCovering:{obs:'~30% covering damaged',ds:'DS2'},windowDoor:{obs:'2 windows failed',ds:'DS2'},roofSheathing:{obs:'2 sections failed',ds:'DS2'},roofWall:{obs:'No connection failure',ds:'DS0'},overall:'DS2',rationale:'Moderate damage — rightmost column is DS2.',confidence:'Medium'},
  {roofCovering:{obs:'Over 50% damage',ds:'DS3'},windowDoor:{obs:'4 openings failed',ds:'DS3'},roofSheathing:{obs:'4 sections, under 35%',ds:'DS3'},roofWall:{obs:'No failure',ds:'DS0'},overall:'DS3',rationale:'Extensive damage — rightmost column is DS3.',confidence:'High'},
  {roofCovering:{obs:'Minor surface damage',ds:'DS1'},windowDoor:{obs:'1 window cracked',ds:'DS1'},roofSheathing:{obs:'No failure',ds:'DS0'},roofWall:{obs:'No failure',ds:'DS0'},overall:'DS1',rationale:'Slight peripheral damage.',confidence:'High'}
];
function normalizeVlmItem(item, idx=0){
  if (typeof item === 'string') {
    return {building:idx+1,location_description:'Narrative assessment',overall:'—',confidence_pct:'—',rationale:item};
  }
  const d = item && typeof item === 'object' ? item : {};
  const normDs = (value) => {
    const match = String(value || '').trim().toUpperCase().match(/DS[0-4]/);
    return match ? match[0] : '—';
  };
  return {
    ...d,
    building: d.building || idx + 1,
    location_description: d.location_description || d.location || 'Assessment',
    roofCovering: d.roofCovering || d.roof_covering || {},
    windowDoor: d.windowDoor || d.window_door || {},
    roofSheathing: d.roofSheathing || d.roof_sheathing || {},
    roofWall: d.roofWall || d.roof_wall || {},
    overall: normDs(d.overall || d.damage_state || d.ds),
    confidence_pct: (v => isNaN(Number(v)) ? 0 : Number(v))(d.confidence_pct ?? d.confidence),
    rationale: d.rationale || d.summary || d.assessment || ''
  };
}
function extractVlmProseAssessments(text){
  const source = String(text || '').replace(/\s+/g, ' ').trim();
  if (!source) return [];
  const matches = [...source.matchAll(/(?:^|\s)(\d+)\.\s+([\s\S]*?)(?=\s+\d+\.\s+|$)/g)];
  return matches.map((match, idx) => {
    const chunk = match[2].trim();
    const ds = (chunk.match(/\bDS[0-4]\b/i)?.[0] || '—').toUpperCase();
    const overallMatch = chunk.match(/Overall,[^.]*?\b(DS[0-4])\b/i);
    const confMatch = chunk.match(/\b(\d{1,3})%\s+confidence\b/i);
    const descriptor = chunk.match(/^(?:A|An|The)\s+([^.]*)\./i)?.[1] || 'building described in model response';
    const roofObs = chunk.match(/roof covering is ([^.]*\.)/i)?.[1] || '';
    const windowObs = chunk.match(/(?:There (?:is|are) )([^.]*(?:window|door)[^.]*\.)/i)?.[1] || '';
    return normalizeVlmItem({
      building: Number(match[1]) || idx + 1,
      location_description: 'Extracted from narrative response',
      structure_type: descriptor,
      roofCovering: { obs: roofObs || 'Described in narrative response', ds: '—' },
      windowDoor: { obs: windowObs || 'Described in narrative response', ds: '—' },
      roofSheathing: { obs: /roof sheathing[^.]*not visible/i.test(chunk) ? 'Not visible' : 'Described in narrative response', ds: '—' },
      roofWall: { obs: /roof-wall connections?[^.]*not visible/i.test(chunk) ? 'Not visible' : 'Described in narrative response', ds: '—' },
      overall: (overallMatch?.[1] || ds).toUpperCase(),
      confidence_pct: confMatch ? Number(confMatch[1]) : 0,
      rationale: chunk
    }, idx);
  }).filter(item => /^DS[0-4]$/.test(item.overall || ''));
}
function parseVlmAssessment(rawText){
  const cleaned = String(rawText || '').replace(/```json|```/g, '').trim();
  const tryParse = (text) => {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (_) {
      return null;
    }
  };
  let parsed = tryParse(cleaned);
  if (!parsed) {
    const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrayMatch) parsed = tryParse(arrayMatch[0]);
  }
  if (!parsed) {
    const objectMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objectMatch) parsed = tryParse(objectMatch[0]);
  }
  if (!parsed) {
    const proseItems = extractVlmProseAssessments(cleaned);
    if (proseItems.length) return proseItems;
  }
  if (!parsed) parsed = [{building:1,location_description:'Narrative assessment',overall:'—',confidence_pct:'—',rationale:cleaned || 'The selected model did not return a structured VLM assessment.'}];
  return parsed.map(normalizeVlmItem);
}
async function runVLM(res) {
    setActiveContext('assess');
    const card = document.getElementById('vlm-card');
    const think = document.getElementById('vlm-thinking');
    const output = document.getElementById('vlm-output');
    const prov = normalizeProvider(document.getElementById('vlm-sel').value);
    document.getElementById('vlm-prov-lbl').textContent = providerDisplayName(prov);
    card.classList.remove('hidden');
    output.innerHTML = '';
    think.classList.remove('hidden');

    const apiUrl = document.getElementById('api-url').value.trim();
    const fileInput = document.getElementById('fi');
    if (!fileInput.files.length) {
      document.getElementById('vlm-card').classList.add('hidden');
      return;
    }
    const key = getProviderKey(prov);

    // Need a backend URL, an uploaded file, and an API key for hosted providers.
    if (!apiUrl || !fileInput.files.length || providerMissingKey(prov, key)) {
        think.classList.add('hidden');
        output.innerHTML = `<div style="font-size:12px;color:var(--color-text-secondary);">Ops! Could not run VLM assessment. Check the following:<br> 1. Connect backend<br> 2. Upload an image<br>${providerRequiresKey(prov) ? ' 3. Provide an API key in the settings tab' : ' 3. Start Ollama and pull the configured vision model'}</div>`;
        return;
    }

    try {
        const formData = new FormData();
        formData.append('file', fileInput.files[0]);
        if (key) formData.append('api_key', key);

        const resp = await fetch(`${apiUrl}/vlm?provider=${prov}${ollamaModelQuery(prov, 'vlm')}`, {
            method: 'POST',
            body: formData  // Remove api_key from the URL
        });
        const data = await resp.json();

        let txt = data.content?.[0]?.text || '[]';
        const parsed = parseVlmAssessment(txt);

        // Accumulate VLM assessments for dashboard analytics
        const structured=parsed.filter(b=>/^DS[0-4]$/.test(b.overall||''));
        if(structured.length)S.vlmAssessments=(S.vlmAssessments||[]).concat(structured);
        queuePersistence('vlm-complete');
        if(structured.length)initCharts();

        think.classList.add('hidden');
        output.innerHTML = buildCollapsibles(parsed);
        
        // Build comparison summary
        const tornadoHighest = S.results.reduce((max, r) => {
            const order = {DS0:0,DS1:1,DS2:2,DS3:3,DS4:4};
            return order[r.ds] > order[max] ? r.ds : max;
        }, 'DS0');

        const vlmHighest = parsed.reduce((max, b) => {
            const order = {DS0:0,DS1:1,DS2:2,DS3:3,DS4:4};
            return order[b.overall] > order[max] ? b.overall : max;
        }, 'DS0');
        const structuredVlm = parsed.filter(b => /^DS[0-4]$/.test(b.overall || ''));
        const hasStructuredVlm = structuredVlm.length > 0;

        const tornadoDist = S.results.reduce((acc, r) => {
            acc[r.ds] = (acc[r.ds]||0)+1; return acc;
        }, {});

        const vlmDist = structuredVlm.reduce((acc, b) => {
            acc[b.overall] = (acc[b.overall]||0)+1; return acc;
        }, {});

        const agree = hasStructuredVlm && tornadoHighest === vlmHighest;
        const dsCls = {DS0:'ds0',DS1:'ds1',DS2:'ds2',DS3:'ds3',DS4:'ds4'};

        const compHtml = `
          <div style="margin-top:14px;padding-top:12px;border-top:0.5px solid var(--color-border-tertiary);">
              <div style="font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:.5px;color:var(--color-text-secondary);margin-bottom:10px;">Assessment Comparison</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                  <div style="padding:10px;background:var(--color-background-secondary);border-radius:var(--border-radius-md);">
                      <div style="font-size:10px;color:var(--color-text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:5px;">TORAL</div>
                      <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
                          <span style="font-size:11px;color:var(--color-text-secondary);">Highest:</span>
                          <span class="ds ${dsCls[tornadoHighest]}">${tornadoHighest}</span>
                      </div>
                      <div style="font-size:11px;color:var(--color-text-secondary);">
                          ${Object.entries(tornadoDist).map(([k,v])=>`${k}: ${v}`).join(', ')}
                      </div>
                  </div>
                  <div style="padding:10px;background:var(--color-background-secondary);border-radius:var(--border-radius-md);">
                      <div style="font-size:10px;color:var(--color-text-secondary);text-transform:uppercase;letter-spacing:.4px;margin-bottom:5px;">VLM (${document.getElementById('vlm-prov-lbl').textContent})</div>
                      <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
                          <span style="font-size:11px;color:var(--color-text-secondary);">Highest:</span>
                          ${hasStructuredVlm ? `<span class="ds ${dsCls[vlmHighest]}">${vlmHighest}</span>` : '<span class="pill-tag">Unstructured</span>'}
                      </div>
                      <div style="font-size:11px;color:var(--color-text-secondary);">
                          ${hasStructuredVlm ? Object.entries(vlmDist).map(([k,v])=>`${k}: ${v}`).join(', ') : 'No structured DS values returned'}
                      </div>
                  </div>
              </div>
              <div style="padding:8px 12px;border-radius:var(--border-radius-md);background:${agree?'#e1f5ee':'#faece7'};border:0.5px solid ${agree?'#4a9e6b':'#e8883a'};">
                  <span style="font-size:12px;font-weight:500;color:${agree?'#085041':'#4a1b0c'};">
                      ${hasStructuredVlm ? (agree ? '✓ Both assessments agree on highest severity: ' + tornadoHighest : '⚠ Assessments diverge — TORAL: ' + tornadoHighest + ', VLM: ' + vlmHighest) : '⚠ VLM returned narrative or incomplete JSON, so severity comparison is unavailable.'}
                  </span>
                  <div style="font-size:11px;color:${agree?'#085041':'#4a1b0c'};margin-top:2px;">
                      ${hasStructuredVlm ? (agree ? 'High confidence in severity classification.' : 'Review individual building assessments above for discrepancies.') : 'Use a stronger vision model, increase local model context, or regenerate the VLM assessment.'}
                  </div>
              </div>
          </div>`;

          document.getElementById('vlm-output').innerHTML += compHtml;

          addCH();
          document.getElementById('sb-prov').textContent = `${providerDisplayName(prov)} active`;
          document.getElementById('sb-prov').previousElementSibling.className = 'dot dg';
    } catch(e) {
        document.getElementById('sb-prov').textContent = `${providerDisplayName(prov)} error`;
        document.getElementById('sb-prov').previousElementSibling.className = 'dot dr';
        think.classList.add('hidden');
        output.innerHTML = `<div style="font-size:12px;color:var(--color-text-secondary);">VLM assessment failed: ${e.message}</div>`;
    }
}
async function rpRunVLM() {
    const imgEl = document.getElementById('rp-frame-el');
    const btn = document.getElementById('rp-vlm-btn');
    const think = document.getElementById('rp-vlm-thinking');
    const output = document.getElementById('rp-vlm-output');
    if (!svVlmOn) {
        output.innerHTML = '<div class="notice-y" style="margin-top:4px;font-size:11px;">Turn on Multimodal AI Assessment first, then select a frame to analyze.</div>';
        document.getElementById('rp-vlm-card').classList.remove('hidden');
        return;
    }
    const idx = RP.currentIdx >= 0 && RP.currentIdx < RP.frames.length ? RP.currentIdx : -1;
    const frame = idx >= 0 ? RP.frames[idx] : null;
    const frameLbl = frame ? (frame.name || `Frame ${idx + 1}`) : 'Frame';
    if (!frame || !imgEl?.src || imgEl.style.display === 'none') {
        const isProcessing = RP.isVideoMode && RP.playing;
        output.innerHTML = `<div style="background:${isProcessing?'#fef8e7':'#e8f4fc'};border:0.5px solid ${isProcessing?'#e6b800':'#b3d5ef'};border-radius:8px;padding:10px 12px;font-size:11px;color:${isProcessing?'#7a4800':'#0c447c'};display:flex;gap:8px;align-items:flex-start;line-height:1.6;">
          <svg viewBox="0 0 24 24" style="width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:2;flex-shrink:0;margin-top:1px;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <div>${isProcessing
            ? '<strong>Video still processing</strong>: wait for inference to complete, then use the navigation controls to select a frame.'
            : '<strong>No frame selected</strong> — use ⏮/⏭ to jump to first/last frame, step with ◀/▶, scrub the timeline, or type a frame number in the counter.'
          }</div>
        </div>`;
        document.getElementById('rp-vlm-card').classList.remove('hidden');
        return;
    }
    const apiUrl = document.getElementById('api-url').value.trim();
    // Use survey-specific provider selector
    const prov = normalizeProvider(document.getElementById('sv-vlm-sel')?.value || 'claude');
    const key = getProviderKey(prov);
    document.getElementById('rp-vlm-card').classList.remove('hidden');
    // Update both frame labels
    document.getElementById('rp-vlm-frame').innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;flex-shrink:0;margin-top:1px;color:#2980b9;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Analyzing <strong>${frameLbl}</strong></span>`;
    const lbl2 = document.getElementById('rp-vlm-frame-lbl');
    if (lbl2) lbl2.textContent = frameLbl;
    output.innerHTML = '';
    think.classList.remove('hidden');
    btn.disabled = true;

    // Need a backend URL and an API key for hosted providers.
    if (!apiUrl || providerMissingKey(prov, key)) {  
        think.classList.add('hidden');
        btn.disabled = false;
        output.innerHTML = `<div class="notice-y" style="margin-top:4px;font-size:11px;">${providerRequiresKey(prov) ? 'Connect the backend and/or add an API key in Settings to run AI assessment.' : 'Connect the backend and make sure Ollama is running with the configured vision model.'}</div>`;
        return;
    }

    try {
        // Always send the unannotated original frame so Claude cannot read
        // TORAL's overlaid confidence scores and DS labels from the image.
        let srcFile;
        if (frame.originalB64) {
            // Backend returned the pre-annotation frame (image and video modes)
            const res = await fetch(`data:image/jpeg;base64,${frame.originalB64}`);
            const blob = await res.blob();
            srcFile = new File([blob], `${frame.name || `frame-${idx+1}`}.jpg`, { type: 'image/jpeg' });
        } else if (frame.file) {
            // Image mode without originalB64: use raw file (already unannotated)
            srcFile = frame.file;
        } else {
            // Last resort: send whatever is displayed (annotated — unavoidable)
            const blob = await fetch(imgEl.src).then(r => r.blob());
            srcFile = new File([blob], `${frame.name || `frame-${idx+1}`}.jpg`, { type: blob.type || 'image/jpeg' });
        }
        const formData = new FormData();
        formData.append('file', srcFile);
        if (key) formData.append('api_key', key);

        const resp = await fetch(`${apiUrl}/vlm?provider=${prov}${ollamaModelQuery(prov, 'survey')}`, { method: 'POST', body: formData });
        const data = await resp.json();
        let txt = data.content?.[0]?.text || '[]';
        const parsed = parseVlmAssessment(txt);

        SR.results = (frame.detections || []).map(d => ({ ds: d.ds, conf: d.conf, c: d.c || DSC[d.ds] || '#888' }));
        SR.currentFrameResults = [...SR.results];
        SR.buildings = SR.results.length;
        SR.currentFrameBuildings = SR.buildings;
        if (SR.imgs < 1) SR.imgs = 1; // don't overwrite total from batch processing
        SR.detBoxes = [];
        SR._img = null;
        SR.vlmParsed = parsed;
        const srStructured = parsed.filter(b => /^DS[0-4]$/.test(b.overall || ''));
        if (srStructured.length) SR.vlmAssessments = (SR.vlmAssessments || []).concat(srStructured);
        setActiveContext('survey');
        queuePersistence('vlm-complete');
        if(srStructured.length)initCharts();
        SR.vlmHtml = buildCollapsibles(parsed);
        SR.frameLabel = frame.name || `Frame ${idx + 1}`;

        output.innerHTML = SR.vlmHtml;
        think.classList.add('hidden');
        addCH();
        refreshContextUI();
    } catch (e) {
        console.error('Survey VLM error:', e);
        think.classList.add('hidden');
        output.innerHTML = `<div class="notice-b" style="font-size:11px;margin-top:4px;">Survey VLM assessment failed: ${e.message}</div>`;
    } finally {
        btn.disabled = false;
    }
}
function buildCollapsibles(data) {
    const dsCls = {DS0:'ds0',DS1:'ds1',DS2:'ds2',DS3:'ds3',DS4:'ds4'};
    const items = (Array.isArray(data) ? data : [data])
        .filter(item => item !== null && item !== undefined)
        .map(normalizeVlmItem);
    const safeItems = items.length ? items : [normalizeVlmItem('The selected model did not return a structured VLM assessment.', 0)];
    return safeItems.map((d, i) => {
        const isStructuredDs = /^DS[0-4]$/.test(d.overall || '');
        const metaParts = [
            d.color,
            d.stories ? `${d.stories}-story` : '',
            d.structure_type,
            d.plan_type,
            d.roof_type
        ].filter(Boolean);
        const confidenceLabel = d.confidence_pct && d.confidence_pct !== '—' ? `${d.confidence_pct}% confidence` : '';
        const rows = [
            ['Structure type', d.structure_type||'—', ''],
            ['Plan type',      d.plan_type||'—',      ''],
            ['Roof type',      d.roof_type||'—',      ''],
            ['Roof Covering',  d.roofCovering?.obs||'—', d.roofCovering?.ds||'—'],
            ['Window / Door',  d.windowDoor?.obs||'—',   d.windowDoor?.ds||'—'],
            ['Roof Sheathing', d.roofSheathing?.obs||'—', d.roofSheathing?.ds||'—'],
            ['Roof-to-Wall',   d.roofWall?.obs||'—',    d.roofWall?.ds||'—'],
        ];
        const rowsHtml = rows.map(([el, obs, ds]) =>
            `<tr><td style="font-weight:500;">${el}</td>
            <td style="color:var(--color-text-secondary);">${obs}</td>
            <td>${ds ? `<span class="ds ${dsCls[ds]||''}">${ds}</span>` : ''}</td></tr>`
        ).join('');

        return `
        <div class="coll-hdr" data-idx="${i}">
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                <span style="font-size:13px;font-weight:500;">Building ${d.building}</span>
                <span style="font-size:11px;color:var(--color-text-secondary);">(${d.location_description||''})<br></span>
                ${metaParts.length ? `<span style="font-size:11px;color:var(--color-text-secondary);">${metaParts.join(', ')}<br></span>` : ''}
                ${isStructuredDs ? `<span class="ds ${dsCls[d.overall]||''}">${d.overall} <span style="opacity:.65;font-size:10px;">(VLM)</span></span>` : '<span class="pill-tag">VLM narrative</span>'}
                ${confidenceLabel ? `<span style="font-size:11px;color:var(--color-text-secondary);">${confidenceLabel}</span>` : ''}
            </div>
            <span class="coll-arrow" style="font-size:11px;color:var(--color-text-tertiary);">▾</span>
        </div>
        <div class="coll-body hidden" id="cb-${i}">
            <table class="vlm-table">
                <thead><tr><th>Element</th><th>Observed indicator</th><th>DS</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
            </table>
            <div style="margin-top:9px;display:flex;align-items:center;gap:8px;">
                <span style="font-size:12px;font-weight:500;">Final assignment:</span>
                ${isStructuredDs ? `<span class="ds ${dsCls[d.overall]||''}">${d.overall}</span>` : '<span class="pill-tag">Narrative output</span>'}
            </div>
            ${d.rationale ? `<div style="margin-top:7px;font-size:12px;color:var(--color-text-secondary);
                line-height:1.6;padding:7px 10px;background:var(--color-background-secondary);
                border-radius:var(--border-radius-md);">${d.rationale}</div>` : ''}
        </div>`;
    }).join('');
}
function renumberReportSections() {
    const sections = [
        'section-narrative',
        'section-recommendations',
        'archetype-section',
        'section-vlm'
    ];
    const headings = [
        'Damage Narrative',
        'Response Recommendations',
        'Archetype Analysis',
        'Vision Model and TORAL Comparison'
    ];
    
    let counter = 3; // starts at 3 since Event Summary=1, Damage Inventory=2
    sections.forEach((id, i) => {
        const el = document.getElementById(id);
        if (!el) return;
        const rh = el.querySelector('.rh');
        if (!rh) return;
        const isHidden = el.style.display === 'none' || el.classList.contains('hidden');
        if (!isHidden) {
            rh.textContent = `${counter}. ${headings[i]}`;
            counter++;
        }
    });
}
function addCH(){document.querySelectorAll('.coll-hdr').forEach(h=>{h.onclick=()=>{const b=document.getElementById('cb-'+h.getAttribute('data-idx'));const a=h.querySelector('.coll-arrow');const open=!b.classList.contains('hidden');b.classList.toggle('hidden',open);a.textContent=open?'▾':'▴';};});}
function autoResizeChatInput(el){if(!el)return;el.style.height='auto';el.style.height=Math.min(el.scrollHeight,150)+'px';}
function getAssistantSelectionValue(){
  return document.getElementById('asst-sel')?.value || 'claude';
}
function getAssistantThreadLabel(key=getAssistantSelectionValue()){
  const select = document.getElementById('asst-sel');
  const opt = select ? Array.from(select.options).find(o => o.value === key) : null;
  if (opt) return opt.textContent.trim();
  const provider = normalizeProvider(key);
  return provider === 'ollama' ? `Ollama ${key.replace(/^ollama:/,'')}` : providerDisplayName(provider,'assistant');
}
// One conversation per session and mode (Analyze or Survey). Switching the model continues the same
// conversation; each reply records the model that wrote it. Older sessions stored one thread per model:
// those stay readable (Chat history opens them) and the most relevant one is shown on first load.
function activeThreadKey(ctx){ return ctx.activeThreadKey || 'main'; }
function normalizeChatThreads(ctx){
  if (!ctx.chatThreads || typeof ctx.chatThreads !== 'object' || Array.isArray(ctx.chatThreads)) ctx.chatThreads = {};
  const t = ctx.chatThreads;
  if (!ctx.activeThreadKey && !(t.main && t.main.length)) {
    const legacy = Object.keys(t).filter(k => k !== 'main' && Array.isArray(t[k]) && t[k].length);
    if (legacy.length) ctx.activeThreadKey = legacy.includes(getAssistantSelectionValue()) ? getAssistantSelectionValue() : legacy[0];
    else if (Array.isArray(ctx.chat) && ctx.chat.length) t.main = ctx.chat.slice(-60);
  }
  return t;
}
function getActiveChatThread(ctx=getActiveData()){
  const threadsNow = normalizeChatThreads(ctx);
  const key = activeThreadKey(ctx);
  if (!Array.isArray(threadsNow[key])) threadsNow[key] = [];
  ctx.chat = threadsNow[key];
  return threadsNow[key];
}
function pruneChatThreads(threads){
  if (!threads || typeof threads !== 'object' || Array.isArray(threads)) return {};
  return Object.fromEntries(Object.entries(threads)
    .filter(([,msgs]) => Array.isArray(msgs) && msgs.length)
    .map(([key,msgs]) => [key, msgs.slice(-60)]));
}
function assistantWelcomeText(){
  return `Hello. I'm your post-disaster damage triage assistant, grounded in the TORAL detection framework, IN-CORE DS0-DS4 classification, and the T1-T5 archetype decision matrix for wood frame buildings.<br><br>Ask me about damage findings, structural indicators, response priorities, model performance, or historical comparisons.`;
}
function renderChatTabs(){
  const host = document.getElementById('chat-tabs');
  if (host) { host.innerHTML = ''; host.hidden = true; }
  return;
  const ctx = getActiveData();
  const threads = normalizeChatThreads(ctx);
  const activeKey = getAssistantSelectionValue();
  if (!threads[activeKey]) threads[activeKey] = [];
  const keys = Object.keys(threads).filter(key => Array.isArray(threads[key]) && (threads[key].length || key === activeKey));
  host.innerHTML = '';
  keys.forEach(key => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chat-tab${key === activeKey ? ' active' : ''}`;
    btn.textContent = getAssistantThreadLabel(key);
    btn.title = `${getAssistantThreadLabel(key)} conversation`;
    btn.onclick = () => {
      setSelectValue('asst-sel', key);
      updAsst();
      saveUiPrefs();
    };
    host.appendChild(btn);
  });
}
function renderChatThread(){
  const box = document.getElementById('chat-msgs');
  if (!box) return;
  const thread = getActiveChatThread();
  box.innerHTML = '';
  if (!thread.length) {
    box.innerHTML = `<div class="cm a"><div class="cm-meta"><div class="cm-avatar">AI</div><span class="cs">Assistant</span></div><div class="cb">${assistantWelcomeText()}</div></div>`;
  } else {
    thread.forEach(msg => {
      const el = addMsg(msg.role === 'assistant' ? 'a' : 'u', msg.display || msg.content || '');
      if (msg.role !== 'assistant' && msg.attachments?.length) window.AssistantView?.decorateUser?.(el, msg.attachments);
      if (msg.role === 'assistant' && msg.thinking) addThinking(el, msg.thinking, msg.thinkingSeconds);
      if (msg.role === 'assistant' && msg.citations?.length) addCitations(el, msg.citations);
    });
  }
  renderChatTabs();
}
async function sendMsg(){
  const inp=document.getElementById('chat-in'),msg=inp.value.trim();if(!msg)return;inp.value='';autoResizeChatInput(inp);
  // Attachments from the composer (page contents / screenshot / image): sent with this message only.
  const att=window.AssistantView?.takeAttachments?.()||{};
  const imgNote=(att.items||[]).filter(i=>i.kind==='image').map(i=>`[Image attached: ${i.name}]`).join(' ');
  const apiMsg=[att.text,imgNote&&!att.text?imgNote:(imgNote?imgNote:''),att.text||imgNote?`User question: ${msg}`:msg].filter(Boolean).join('\n\n');
  const uEl=addMsg('u',msg);window.AssistantView?.decorateUser?.(uEl,att.items||att.labels);const tid=addThink();
  const ctx=getActiveData();
  const thread=getActiveChatThread(ctx);
  const allResults=getContextResults(ctx);
  const curImg = ctx!==SR && S.lastImgKey ? allResults.filter(r => r.img === S.lastImgKey) : [];
  const promptResults = ctx===SR ? allResults : (curImg.length ? curImg : allResults);
  // Analyze: describe the current image (its building count must match its damage breakdown).
  // Survey: the whole survey.
  const promptBuildings=ctx===SR?getContextBuildings(ctx):promptResults.length;
  ensureIncidentMeta();
  const provider=normalizeProvider(document.getElementById('asst-sel')?.value||'claude');
  const key=getProviderKey(provider);
  thread.push({role:'user',content:apiMsg,display:msg,attachments:att.items||att.labels||[]});
  ctx.chat = thread;
  renderChatTabs();
  if(providerMissingKey(provider,key)){removeEl(tid);const reply=`Session: ${ctx.imgs} image(s), ${promptBuildings} buildings using ${getActiveContextLabel()}. ${serverKeyNeedsSignIn(provider) ? `Sign in to use ${providerDisplayName(provider,'assistant')} on this server, or add your own API key in Settings.` : `Add a ${providerDisplayName(provider,'assistant')} API key in Settings for full AI responses.`}`;thread.push({role:'assistant',content:reply});addMsg('a',reply);queuePersistence('assistant-chat-missing-key');return;}
  const fileInput = document.getElementById('fi');
  // Only attach image on first message or if user explicitly asks about the image
  // In Analyze the current image goes with every message, so the model can always see what it is
  // discussing (otherwise it cannot tell later that its earlier description came from the image).
  const analyzeImage = (S.activeContext !== 'survey' && fileInput.files.length && fileInput.files[S._activeFileIdx||0]?.type?.startsWith('image/')) ? fileInput.files[S._activeFileIdx||0] : null;
  const chatModelName = provider === 'ollama' ? getOllamaModel('chat') : chosenModel(provider);
  const imageFile = generationModelSupportsImages(provider, chatModelName) ? (att.file || analyzeImage) : null;
  try{
    const apiUrl = document.getElementById('api-url').value.trim() || 'http://localhost:8000';
    const dsummary = promptResults.length
        ? promptResults.map((r,i) => `Building ${i+1}: ${r.ds} (${Math.round(r.conf*100)}% confidence)`).join(', ')
        : 'No detections yet';

    const distSummary = promptResults.length
        ? Object.entries(promptResults.reduce((acc, r) => { acc[r.ds] = (acc[r.ds]||0)+1; return acc; }, {}))
            .map(([k,v]) => `${k}: ${v}`).join(', ')
        : 'none';
    const incoreRef = `
            IN-CORE T1-T5 Damage State Criteria (Wood Frame Buildings):
            DS1 (Slight):    Roof covering 2-15% damaged AND/OR 1 window/door failure AND/OR no roof sheathing failure AND/OR no roof-to-wall connection failure
            DS2 (Moderate):  Roof covering 15-50% damaged AND/OR 2-3 windows/doors failed AND/OR 1-3 sections roof sheathing failed AND/OR no roof-to-wall failure
            DS3 (Extensive): Roof covering >50% damaged AND/OR >3 windows/doors failed AND/OR >3 sheathing sections AND <35% area failed AND/OR no roof-to-wall failure
            DS4 (Complete):  Roof covering >50% (typically) AND/OR >3 windows/doors (typically) AND/OR >35% sheathing failed AND/OR roof-to-wall connection failure
            DS0 (Undamaged): No visible damage to any element.
            Rule: Final DS = rightmost column reached by ANY single element.`;
    const sys = `You are a post-disaster damage triage assistant for structural engineers and emergency responders. 
                You work with TORAL (IN-CORE DS0-DS4, T1-T5 wood frame matrix): ${incoreRef}. 
                
                Current session data:
                - Context: ${getActiveContextLabel()}
                - Images analyzed: ${ctx.imgs}
                - Total buildings detected: ${promptBuildings}
                - Active model: ${getActiveModelLabel()}
                - Individual detections: ${dsummary}
                - Damage distribution: ${distSummary}

                Be concise, conversational, human-like, and technical.
                
                Use this session data to answer questions about damage findings and response priorities.`;
                
    const payload = {
        model: provider === 'ollama' ? getOllamaModel('chat') : chosenModel(provider),
        max_tokens: 400,
        system: sys,
        messages: thread,
        incident_id: OPS.incidentId,
        rag_enabled: getRagEnabled(),
        web_search_enabled: getWebSearchEnabled() && !_isNonToolOllama(),
        personalization: window.AssistantView?.profile?.() || {},
        think: thinkingActive(),   // reason before answering (Claude: deep vs quick; local: on vs off)
        history: 'client',  // the visible conversation is the model's whole history
        stream: true,
        context: ctx===SR ? 'Survey (counts cover all processed frames)'
          : `Analyze, current image${imageFile ? ' (attached)' : (analyzeImage ? ' (not attached: this model cannot read images)' : '')}; ${ctx.imgs||0} image(s) analyzed this session, counts below are for the current image only`,
        grounding: 'tornadonet_session',
        images_analyzed: ctx===SR ? (ctx.imgs || 0) : (promptResults.length || analyzeImage ? 1 : 0),
        buildings_detected: promptBuildings,
        // Per-building detail for Analyze (numbered as in the detection list), with boxes so the
        // assistant can say which building in the photo got which damage state.
        results: ctx===SR
          ? (typeof RP !== 'undefined' ? RP.frames.flatMap(f => (f.detections || []).map(d => ({ ds: d.ds, conf: d.conf, frame: f.name, lat: f.lat, lon: f.lon }))) : [])
              .sort((a, b) => (+String(b.ds).slice(2) - +String(a.ds).slice(2)) || (a.conf - b.conf)).slice(0, 60)
          : promptResults.map(r => ({ ds: r.ds, conf: r.conf, bbox: r.bbox })),
        image_size: (ctx!==SR && S._img) ? [S._img.naturalWidth || S._img.width, S._img.naturalHeight || S._img.height] : null,
        active_model: getActiveModelLabel(),
        damage_distribution: promptResults.length
          ? promptResults.reduce((acc, r) => { acc[r.ds] = (acc[r.ds] || 0) + 1; return acc; }, {})
          : {}
    };

    const formData = new FormData();
    formData.append('payload', JSON.stringify(payload));
    if (key) formData.append('api_key', key);
    if (imageFile) formData.append('file', imageFile);

    const resp = await fetch(`${apiUrl}/pipeline/chat?provider=${encodeURIComponent(provider)}`, {
        method: 'POST',
        body: formData
    });
    const streamed = (resp.headers.get('content-type') || '').includes('ndjson');
    const live = streamed ? await readAssistantStream(resp, tid) : null;
    const data = streamed ? live.data : await resp.json();
    const reply = data.content?.[0]?.text || 'No response.';
    thread.push({ role: 'assistant', model: getAssistantThreadLabel(getAssistantSelectionValue()), content: reply, thinking: data.thinking || '', thinkingSeconds: data.thinking_seconds ?? null, evidence: data.evidence || null, auditId: data.audit_id || null, citations: data.citations || [] });
    ctx.chat = thread;
    removeEl(tid);
    const msgEl = live ? live.finish(reply) : addMsg('a', reply);
    if (!live) addThinking(msgEl, data.thinking, data.thinking_seconds);
    addCitations(msgEl, data.citations);
    VoiceEngine.onAssistantReply(reply, msgEl);
    queuePersistence('assistant-chat');
    } catch(e) {
        console.error('Chat error:', e);
        removeEl(tid);
        const reply = 'Connection error. Check API key in Settings.';
        thread.push({role:'assistant',content:reply});
        ctx.chat = thread;
        const msgEl = addMsg('a', reply);
        VoiceEngine.onAssistantReply(reply, msgEl);
        queuePersistence('assistant-chat-error');
    }
}
function addMsg(role,text){const content=role==='a'?marked.parse(text):text;const box=document.getElementById('chat-msgs');const d=document.createElement('div');d.className=`cm ${role}`;const avatar=role==='u'?`<div class="cm-avatar">User</div>`:`<div class="cm-avatar">AI</div>`;const name=role==='u'?(AUTH.user?.username||'Guest'):'Assistant';const meta=role==='u'?`<div class="cm-meta">${avatar}<span class="cs">${name}</span></div>`:`<div class="cm-meta">${avatar}<span class="cs">${name}</span></div>`;d.innerHTML=`${meta}<div class="cb">${content}</div>`;box.appendChild(d);box.scrollTop=box.scrollHeight;return d;}
function thinkSummaryHtml(label){
  return `<summary><svg class="i cm-think-icon" aria-hidden="true"><use href="#i-thought"/></svg><span class="cm-think-label">${label}</span><svg class="i cm-think-chev" aria-hidden="true"><use href="#i-chev-right"/></svg></summary>`;
}
// Reasoning shown above a reply, collapsed by default (Claude returns a summary; local models their full trace).
function addThinking(msgEl, text, seconds){
  if (!msgEl || !text || !String(text).trim()) return;
  const d = document.createElement('details');
  d.className = 'cm-think';
  const secs = seconds !== null && seconds !== undefined && Number.isFinite(+seconds) ? Math.max(1, Math.round(+seconds)) : null;
  d.innerHTML = thinkSummaryHtml(secs ? `Thought for ${secs} s` : 'Reasoning') + `<div class="cm-think-body"></div>`;
  d.querySelector('.cm-think-body').innerHTML = marked.parse(String(text));
  msgEl.insertBefore(d, msgEl.querySelector('.cb'));
}
// While an answer streams, hide formatting that is still being typed, so raw "**", "*", "`" or a half-written
// link never flashes on screen. The final reply is rendered from the complete text.
function tidyPartialMarkdown(src){
  let s = src.replace(/(\*{1,3}|`{1,3})$/, '');                       // a marker being typed at the very end
  const lb = s.lastIndexOf('[');                                       // a link still being written
  if (lb >= 0 && !/^\[[^\]\n]*\]\([^)\s]*\)/.test(s.slice(lb)) && /^\[[^\]\n]*(\]\(?[^)\s]*)?$/.test(s.slice(lb))) s = s.slice(0, lb);
  const dropLast = (re, len) => { const m = [...s.matchAll(re)]; if (m.length % 2) { const i = m[m.length - 1].index; s = s.slice(0, i) + s.slice(i + len); } };
  dropLast(/`/g, 1);                                                   // inline code
  dropLast(/\*\*/g, 2);                                                // bold
  const singles = [...s.matchAll(/\*/g)].filter(m => {                 // italics (not bold, not "* " list bullets)
    const i = m.index;
    if (s[i - 1] === '*' || s[i + 1] === '*') return false;
    return !((i === 0 || s[i - 1] === '\n') && s[i + 1] === ' ');
  });
  if (singles.length % 2) { const i = singles[singles.length - 1].index; s = s.slice(0, i) + s.slice(i + 1); }
  return s;
}
// Streamed reply: reasoning appears live under "Thinking…", collapses when the answer starts, and the
// answer is written as it arrives. The server's final event carries the full reply, which replaces the stream.
async function readAssistantStream(resp, pulseId){
  const pulse = document.getElementById(pulseId);
  const el = addMsg('a', '');
  el.classList.add('streaming');
  const cb = el.querySelector('.cb');
  if (pulse) { pulse.style.display = 'none'; pulse.parentNode?.insertBefore(el, pulse); }
  let think = null, thinkText = '', text = '', status = null, done = null, t0 = performance.now(), thinkEnd = null, timer = null, raf = 0;
  const box = document.getElementById('chat-msgs');
  const nearBottom = () => box && (box.scrollHeight - box.scrollTop - box.clientHeight < 120);
  let finished = false, shown = 0;
  // Reveal text smoothly: providers often send a whole answer at once after a tool call, so it is written
  // out at a steady pace instead of appearing all in one frame.
  const paint = () => {
    raf = 0; if (finished) return;
    const stick = nearBottom();
    // Steady pace (about 480 characters a second), faster only so a long answer finishes within about 4 s.
    if (shown < text.length) { shown = Math.min(text.length, shown + Math.max(8, Math.ceil(text.length / 240))); cb.innerHTML = marked.parse(tidyPartialMarkdown(text.slice(0, shown))); }
    if (stick && box) box.scrollTop = box.scrollHeight;
    if (shown < text.length) raf = requestAnimationFrame(paint);
  };
  const label = (t) => { if (think) think.querySelector('.cm-think-label').textContent = t; };
  const ensureThink = () => {
    if (think) return;
    think = document.createElement('details');
    think.className = 'cm-think live'; think.open = true;
    think.innerHTML = thinkSummaryHtml('Thinking') + `<div class="cm-think-body"></div>`;
    el.insertBefore(think, cb);
    timer = setInterval(() => { if (!thinkEnd) label(`Thinking ${Math.round((performance.now() - t0) / 1000)} s`); }, 1000);
  };
  const endThinking = () => {
    if (!think || thinkEnd) return;
    thinkEnd = performance.now(); clearInterval(timer);
    think.classList.remove('live'); think.open = false;
    label(`Thought for ${Math.max(1, Math.round((thinkEnd - t0) / 1000))} s`);
  };
  const setStatus = (t) => {
    if (!status) { status = document.createElement('div'); status.className = 'cm-status'; el.insertBefore(status, cb); }
    status.textContent = t + '…';
  };
  const reader = resp.body.getReader(), dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const raw = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!raw) continue;
      let ev; try { ev = JSON.parse(raw); } catch (_) { continue; }
      if (ev.type === 'thinking') {
        ensureThink(); thinkText += ev.delta;
        const body = think.querySelector('.cm-think-body'); body.textContent = thinkText; body.scrollTop = body.scrollHeight;
      } else if (ev.type === 'status') {
        // Text written before a tool call was the model working out loud: keep it with the reasoning.
        if (text.trim()) { ensureThink(); thinkText += (thinkText ? '\n\n' : '') + text; think.querySelector('.cm-think-body').textContent = thinkText; text = ''; shown = 0; cb.innerHTML = ''; }
        setStatus(ev.text);
      } else if (ev.type === 'text') {
        endThinking(); if (status) { status.remove(); status = null; }
        text += ev.delta; if (!raf) raf = requestAnimationFrame(paint);
      } else if (ev.type === 'done') {
        done = ev;
      } else if (ev.type === 'error') {
        done = { content: [{ text: ev.text }] };
      }
    }
  }
  clearInterval(timer);
  // Let the reveal catch up (at most ~5 s) before the final reply replaces it.
  const tEnd = performance.now();
  await new Promise((res) => { const w = () => (shown >= text.length || performance.now() - tEnd > 5000) ? res() : requestAnimationFrame(w); w(); });
  if (!done) done = { content: [{ text: text || 'No response.' }] };
  return {
    data: done,
    finish(reply) {
      finished = true; if (raf) { cancelAnimationFrame(raf); raf = 0; }   // a late repaint would wipe the final reply and its sources
      endThinking(); if (status) status.remove();
      el.classList.remove('streaming');
      if (think) {
        const finalThought = (done.thinking || thinkText || '').trim();
        if (finalThought) think.querySelector('.cm-think-body').innerHTML = marked.parse(finalThought); else think.remove();
      }
      cb.innerHTML = marked.parse(reply);
      if (box) box.scrollTop = box.scrollHeight;
      return el;
    },
  };
}
function getRagEnabled(){return localStorage.getItem('tornadonet.rag_enabled')!=='false';}
function getWebSearchEnabled(){return localStorage.getItem('tornadonet.web_search_enabled')!=='false';}

// Models known to support Ollama tool calling — web search stays enabled for these
const _OLLAMA_TOOL_MODELS = ['qwen3', 'qwen3.5', 'llama3.1', 'llama3.3', 'mistral', 'phi4', 'gemma4', 'gemma3'];

function _isOllamaProvider(){
  const v=(document.getElementById('asst-sel')?.value||'').toLowerCase();
  return v==='ollama'||v.startsWith('ollama:');
}

function _isNonToolOllama(){
  // Returns true only for Ollama vision-only models that don't support tool calling
  if (!_isOllamaProvider()) return false;
  const v = (document.getElementById('asst-sel')?.value||'').toLowerCase();
  return !_OLLAMA_TOOL_MODELS.some(m => v.includes(m));
}

function toggleRag(){
  const on=!getRagEnabled();
  localStorage.setItem('tornadonet.rag_enabled',String(on));
  const btn=document.getElementById('rag-toggle-btn');
  if(btn){btn.classList.toggle('rag-on',on);btn.title=on?'Knowledge base on: answers use the TORAL knowledge base. Click to turn off.':'Knowledge base off. Click to turn on.';}
}

function toggleWebSearch(){
  if(_isNonToolOllama())return; // Vision-only Ollama models (llava, llama3.2-vision) don't support tools
  const on=!getWebSearchEnabled();
  localStorage.setItem('tornadonet.web_search_enabled',String(on));
  _syncWebSearchBtn();
}

function _syncWebSearchBtn(){
  const nonTool=_isNonToolOllama();
  const on=getWebSearchEnabled()&&!nonTool;
  const btn=document.getElementById('web-search-btn');
  const lbl=document.getElementById('web-search-label');
  if(!btn)return;
  btn.classList.toggle('rag-on',on);
  btn.style.opacity=nonTool?'0.38':'1';
  btn.style.cursor=nonTool?'not-allowed':'pointer';
  btn.title=nonTool
    ?'Web search isn\'t available for this model (it can\'t use tools)'
    :(on?'Web search on. Click to turn off.':'Web search off. Click to turn on.');
  if(lbl)lbl.textContent='Search';
}

(function(){
  const ragOn=getRagEnabled();
  const btn=document.getElementById('rag-toggle-btn');
  if(btn)btn.classList.toggle('rag-on',ragOn);
  _syncWebSearchBtn();
})();
function addCitations(msgEl,citations){
  if(!msgEl||!citations||!citations.length)return;
  const cb=msgEl.querySelector('.cb');
  if(!cb)return;
  const DOC_ICON=`<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
  const EXT_ICON=`<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
  const seen=new Set();
  const unique=citations.filter(c=>{const k=c.source||c.url;if(!k||seen.has(k))return false;seen.add(k);return true;});
  if(!unique.length)return;
  const wrap=document.createElement('div');
  wrap.className='cm-citations';
  const lbl=document.createElement('div');
  lbl.className='cm-citations-label';
  lbl.textContent='Sources';
  wrap.appendChild(lbl);
  const chips=document.createElement('div');
  chips.className='cm-citations-chips';
  unique.forEach(c=>{
    // Trim full filesystem paths to just the filename without extension
    const raw=c.source||'';
    const label=raw.includes('/')?raw.split('/').pop().replace(/\.[^.]+$/,''):raw;
    const hasUrl=c.url&&c.url.trim()!=='';
    const chip=document.createElement(hasUrl?'a':'span');
    chip.className='cm-citation-chip';
    if(hasUrl){chip.href=c.url;chip.target='_blank';chip.rel='noopener noreferrer';}
    chip.innerHTML=`${DOC_ICON}<span style="overflow:hidden;text-overflow:ellipsis">${label}</span>${hasUrl?EXT_ICON:''}`;
    chip.title=raw;
    chips.appendChild(chip);
  });
  wrap.appendChild(chips);
  cb.appendChild(wrap);
  const box=document.getElementById('chat-msgs');
  if(box)box.scrollTop=box.scrollHeight;
}
function addThink(){const box=document.getElementById('chat-msgs');const id='t'+Date.now();const d=document.createElement('div');d.className='cm a';d.id=id;d.innerHTML=`<div class="cm-meta"><div class="cm-avatar">AI</div><span class="cs">Assistant</span></div><div class="cb"><div class="pulse"><span></span><span></span><span></span></div></div>`;box.appendChild(d);box.scrollTop=box.scrollHeight;return id;}
function removeEl(id){document.getElementById(id)?.remove();}
function clearChat(){const label=getActiveContextLabel();const ctx=getActiveData();const thread=getActiveChatThread(ctx);if(thread.length&&!confirm(`Start a new chat in ${label}? The current conversation is cleared.`))return;normalizeChatThreads(ctx);ctx.activeThreadKey='main';ctx.chatThreads.main=[];ctx.chat=ctx.chatThreads.main;renderChatThread();queuePersistence('chat-cleared');}
function setMsg(t){const inp=document.getElementById('chat-in');inp.value=t;autoResizeChatInput(inp);nav('assistant');setTimeout(sendMsg,80);}
function q(t){setMsg(t);}
function updAsst(){document.getElementById('ctx-a').textContent=getAssistantThreadLabel();syncOllamaModelVisibility();renderChatThread();refreshContextUI();_syncWebSearchBtn();syncThinkBtn();}
// "Think" chip in the composer turns reasoning on or off. Claude always reasons, so for Claude it sets how
// deeply (on: thorough, off: quick). Local models that can reason (Qwen 3.5, Gemma 4) reason only when it is
// on (off by default: several times slower). Hidden for models that cannot reason here (LLaVA, Qwen3-VL
// Instruct; OpenAI, Gemini and xAI until their reasoning can be shown). Any reasoning produced is shown.
const THINK_CAPS = {};
function thinkKind(){ const v = getAssistantSelectionValue(); return v === 'claude' ? 'cloud' : v.startsWith('ollama') ? 'local' : 'none'; }
function thinkingActive(){
  const k = thinkKind(), v = getAssistantSelectionValue();
  if (k === 'none' || (k === 'local' && THINK_CAPS[v] === false)) return false;
  const pf = window.AssistantView?.profile?.() || {};
  return k === 'cloud' ? pf.claudeThink !== false : !!pf.localThinking;
}
async function syncThinkBtn(){
  const btn = document.getElementById('think-btn'); if (!btn) return;
  const k = thinkKind(), v = getAssistantSelectionValue();
  if (k === 'local' && !(v in THINK_CAPS)) {
    const api = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
    try { THINK_CAPS[v] = (await (await fetch(`${api}/ops/ollama/thinking?model=${encodeURIComponent(v.replace(/^ollama:/, ''))}`)).json()).thinking === true; }
    catch (_) { THINK_CAPS[v] = false; }
  }
  const able = k === 'cloud' || (k === 'local' && THINK_CAPS[v]);
  btn.hidden = !able;
  const on = thinkingActive();
  btn.classList.toggle('rag-on', on); btn.setAttribute('aria-pressed', String(on));
  const tip = k === 'cloud'
    ? (on ? 'Thinking: reasons thoroughly before answering. Click for quick answers.' : 'Quick answers. Click to let Claude reason thoroughly.')
    : (on ? 'Thinking on: reasons before answering (several times slower). Click to turn off.' : 'Thinking off. Click to let this model reason first (several times slower).');
  btn.title = tip; btn.setAttribute('aria-label', tip);
}
function toggleThinking(){
  const pf = window.AssistantView?.profile?.() || {};
  const k = thinkKind();
  if (k === 'cloud') pf.claudeThink = pf.claudeThink === false; else if (k === 'local') pf.localThinking = !pf.localThinking;
  window.AssistantView?.saveProfile?.(pf);
  syncThinkBtn();
}
function rpOpenSurveyReport(){
  if (!SR.results.length && !RP.frames.length) {
    alert('No survey data is available for a report yet.');
    return;
  }
  if (!confirm('Open the survey report with the latest results?')) return;
  OPS.reviewStatus = 'in_review';
  refreshContextUI();
  updateAuthUI();
  setActiveContext('survey');
  nav('report');
  fillReport();
  queuePersistence('report-opened');
}
function openAssessReport(){
  if (!S.results.length) {
    alert('No Assess session data is available to prepare a report yet.');
    return;
  }
  if (!confirm('Open the Assess report and prepare the latest assessment results?')) return;
  OPS.reviewStatus = 'in_review';
  refreshContextUI();
  updateAuthUI();
  setActiveContext('assess');
  nav('report');
  fillReport();
  queuePersistence('report-opened');
}
function askAssessAssistant(){setActiveContext('assess');if(window.AssistantView)AssistantView.openDrawer('assess');else nav('assistant');}
function rpAskAssistant(){setActiveContext('survey');if(window.AssistantView)AssistantView.openDrawer('survey');else nav('assistant');}
function getActiveGenerationSelection(){
  return document.getElementById('rpt-model-sel')?.value || document.getElementById('asst-sel')?.value || S.provider || 'claude';
}
function getActiveGenerationProvider(){
  return normalizeProvider(getActiveGenerationSelection());
}
function getActiveGenerationModel(provider=getActiveGenerationProvider()){
  const selection = getActiveGenerationSelection();
  if (provider === 'ollama' && selection.startsWith('ollama:')) return selection.slice('ollama:'.length);
  return provider === 'ollama' ? getOllamaModel('chat') : chosenModel(provider);
}
function getReportModelLabel(){
  const reportSelect = document.getElementById('rpt-model-sel');
  const reportOption = reportSelect?.selectedOptions?.[0];
  if (reportOption) return reportOption.textContent.trim();
  const assistantSelect = document.getElementById('asst-sel');
  return assistantSelect?.selectedOptions?.[0]?.textContent.trim() || providerDisplayName(getActiveGenerationProvider(), 'assistant');
}
function updateReportModelNote(){
  const note = document.getElementById('rpt-provider-note');
  if (!note) return;
  if (getActiveGenerationSelection() === 'builtin') {
    note.textContent = 'Written by TORAL from the detections and the IN-CORE criteria. No AI model or internet connection needed.';
    return;
  }
  const provider = getActiveGenerationProvider();
  const label = getReportModelLabel();
  const detail = providerRequiresKey(provider)
    ? (serverKeyNeedsSignIn(provider) ? `${label} on this server needs you to sign in, or your own API key in Settings.`
      : SERVER_KEYS[normalizeProvider(provider)] ? `${label} uses the server's API key.` : `${label} requires the matching API key in Settings before report generation.`)
    : `${label} runs through your local Ollama server; no API key is sent.`;
  note.innerHTML = `AI-generated draft uses <strong>${escapeHtml(label)}</strong>. Verify before operational use. ${escapeHtml(detail)}`;
}
function generationModelSupportsImages(provider=getActiveGenerationProvider(), model=getActiveGenerationModel(provider)){
  if (provider !== 'ollama') return true;
  return /(?:vision|llava|\bvl\b|vl:|qwen2\.5vl|qwen3\.5|gemma3|gemma4)/i.test(model || '');
}
function extractChatText(data){
  return data?.content?.[0]?.text || data?.choices?.[0]?.message?.content || '';
}
// Loosely-parsed model output can keep JSON escapes (a literal "\n"); turn them back into text.
function _unescapeLoose(t){ return String(t ?? '').replace(/\\n/g, '\n').replace(/\\t/g, ' ').replace(/\\"/g, '"'); }
function reportValueToText(value){ return _unescapeLoose(_reportValueToTextRaw(value)).trim(); }
function _reportValueToTextRaw(value){
  if (Array.isArray(value)) return value.map((item, i) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') return item.text || item.recommendation || item.action || Object.values(item).filter(v => typeof v === 'string').join(' ');
    return String(item ?? '');
  }).filter(Boolean).join('\n');
  if (value && typeof value === 'object') return value.text || value.summary || Object.values(value).filter(v => typeof v === 'string').join(' ');
  return String(value ?? '').trim();
}
function reportTextLooksTechnical(text){
  return /(?:Unterminated|Unexpected token|JSON at position|\.split is not a function|is not a function|SyntaxError|TypeError|Traceback)/i.test(String(text || ''));
}
function reportTextToHtml(value, fallback=''){
  const raw = reportValueToText(value);
  const text = raw && !reportTextLooksTechnical(raw) ? raw : fallback;
  return escapeHtml(text || '').replace(/\n/g, '<br>');
}
function formatReportRecommendations(value){
  if (Array.isArray(value)) {
    return value.map((item, i) => `<div style="margin-bottom:6px;">${i + 1}. ${reportTextToHtml(reportValueToText(item).replace(/^\d+\.\s*/, ''))}</div>`).join('');
  }
  return reportValueToText(value)
    .split(/\s+(?=\d{1,2}\.\s)/)            // list markers only ("2. Deploy"), never decimals ("28.9 percent")
    .filter(s => s.trim())
    .map(s => `<div style="margin-bottom:6px;">${reportTextToHtml(s.trim())}</div>`)
    .join('');
}
function extractLooseReportField(text, key){
  const source = String(text || '');
  const quoted = source.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'i'));
  if (quoted) {
    try { return JSON.parse(`"${quoted[1]}"`); } catch (_) { return quoted[1]; }
  }
  const loose = source.match(new RegExp(`"?${key}"?\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*"?[a-zA-Z_]+"?\\s*:|\\n\\s*}\\s*$|$)`, 'i'));
  return loose ? loose[1].replace(/^[\s"',]+|[\s"',]+$/g, '').trim() : '';
}
function parseReportJson(rawText){
  const cleaned = String(rawText || '{}').replace(/```json|```/g, '').trim();
  try { return JSON.parse(cleaned); } catch (_) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch (_) {}
    }
    return {
      narrative: extractLooseReportField(cleaned, 'narrative') || cleaned,
      recommendations: extractLooseReportField(cleaned, 'recommendations'),
      archetype_notes: extractLooseReportField(cleaned, 'archetype_notes'),
      summary_stats: extractLooseReportField(cleaned, 'summary_stats') || 'Generated from the current TORAL session.'
    };
  }
}
async function chatWithActiveModel(prompt, maxTokens = 600, imageFile = null) {
    const apiUrl = document.getElementById('api-url').value.trim() || 'http://localhost:8000';
    const provider = getActiveGenerationProvider();
    const model = getActiveGenerationModel(provider);
    const key = getProviderKey(provider);

    if (providerMissingKey(provider, key)) {
        throw new Error(serverKeyNeedsSignIn(provider) ? `Sign in to use ${providerDisplayName(provider, 'assistant')} on this server, or add your own API key in Settings.` : `Add a ${providerDisplayName(provider, 'assistant')} API key in Settings for live AI narrative generation.`);
    }

    const payload = {
        model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
        incident_id: OPS.incidentId,
        context: getActiveContextLabel(),
        grounding: 'tornadonet_report'
    };

    const formData = new FormData();
    formData.append('payload', JSON.stringify(payload));
    if (key) formData.append('api_key', key);
    if (imageFile && generationModelSupportsImages(provider, model)) formData.append('file', imageFile);

    const resp = await fetch(`${apiUrl}/chat?provider=${encodeURIComponent(provider)}`, {
        method: 'POST',
        body: formData
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(providerErrorMessage(data, provider));
    return extractChatText(data) || '';
}
// A plain sentence for a failed provider call (the server passes the provider's error through).
function providerErrorMessage(data, provider){
  const name = providerDisplayName(provider);
  const raw = typeof data?.detail === 'string' ? data.detail
    : data?.error?.message || (typeof data?.error === 'string' ? data.error : '') || JSON.stringify(data?.detail || data || '');
  const low = String(raw).toLowerCase();
  if (/^sign in to use|^request limit reached|^this server does not provide/.test(low)) return String(raw);
  if (/credit balance|insufficient_quota|billing/.test(low)) return `${name} can't run right now: the API account is out of credits. Add credits, or choose another model.`;
  if (/401|authentication|invalid x-api-key|api key/.test(low)) return `${name} rejected the API key. Check it in Settings.`;
  if (/429|rate limit/.test(low)) return `${name} is rate-limiting requests. Wait a minute and try again.`;
  if (/529|overloaded/.test(low)) return `${name} is temporarily overloaded. Try again shortly.`;
  return `${name} request failed${raw ? ': ' + String(raw).slice(0, 160) : '.'}`;
}
async function chatWithImage(prompt, imageFile = null, maxTokens = 600) {
    return chatWithActiveModel(prompt, maxTokens, imageFile);
}
// ── Built-in report writing (no AI, works offline) ─────────────────────────────
// Writes the narrative and recommendations from TORAL's own results and the IN-CORE T1–T5 criteria
// (TORAL paper, Table S2). Used when "Built-in" is chosen, or when an AI model is unavailable.
const DS_TEXT = {
  DS4: 'more than 35% of the roof sheathing failed or a roof-to-wall connection failed',
  DS3: 'more than half of the roof covering, more than three windows or doors, or more than three roof sheathing sections (but under 35% of the sheathing) failed, with no roof-to-wall connection failure',
  DS2: '15 to 50% of the roof covering, two or three windows or doors, or one to three roof sheathing sections failed',
  DS1: '2 to 15% of the roof covering or one window or door failed, with no roof sheathing failure',
};
function builtinReport(ctx){
  const isSurvey = ctx === SR;
  const items = isSurvey && typeof RP !== 'undefined' && RP.frames.length
    ? RP.frames.flatMap(f => (f.detections || []).map(d => ({ ds: d.ds, conf: +d.conf || 0, where: f.name })))
    : getContextResults(ctx).map((r, i) => ({ ds: r.ds, conf: +r.conf || 0, where: `Building ${i + 1}` }));
  const n = items.length;
  const by = { DS0: [], DS1: [], DS2: [], DS3: [], DS4: [] };
  items.forEach(it => (by[it.ds] || (by[it.ds] = [])).push(it));
  const pct = (k) => n ? Math.round(k / n * 100) : 0;
  const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const list = (arr) => {
    const sorted = [...arr].sort((a, b) => (+String(b.ds).slice(2) - +String(a.ds).slice(2)) || (a.conf - b.conf));
    const shown = sorted.slice(0, 6).map(it => `${it.where}, ${it.ds} at ${Math.round(it.conf * 100)}%`);
    return shown.join('; ') + (sorted.length > 6 ? `; and ${sorted.length - 6} more` : '');
  };
  const damaged = n - by.DS0.length, severe = [...by.DS3, ...by.DS4];
  const mean = n ? items.reduce((a, it) => a + (+String(it.ds).slice(2) || 0), 0) / n : 0;
  const confs = items.map(it => it.conf), low = items.filter(it => it.conf < 0.3);
  const event = (ctx.reportEvent || '').trim(), place = (ctx.reportPlace || '').trim();
  // The capture date is shown for the session on screen; a report written in the background leaves it out.
  const captured = getActiveData() === ctx ? document.getElementById('rpt-captured')?.textContent.trim() : '';
  const frames = isSurvey ? (ctx.imgs || (typeof RP !== 'undefined' ? RP.frames.length : 0)) : 0;

  const p1 = `${event ? event + '. ' : ''}TORAL assessed ${plural(n, 'building')} ${isSurvey ? `in ${plural(frames, 'survey frame')}` : 'in the analyzed imagery'}${place ? ` near ${place}` : ''}${captured ? `, imaged on ${captured}` : ''}. `
    + `${damaged} of them (${pct(damaged)}%) show damage at DS1 or above: `
    + ['DS4', 'DS3', 'DS2', 'DS1', 'DS0'].map(d => `${by[d].length} at ${d}`).join(', ')
    + `. The mean damage state is ${mean.toFixed(2)} on the 0 to 4 IN-CORE scale.`;
  const present = ['DS4', 'DS3', 'DS2', 'DS1'].filter(d => by[d].length);
  const p2 = present.length
    ? 'Under the IN-CORE criteria for wood-frame archetypes T1 to T5: '
      + present.map(d => `${d} (${plural(by[d].length, 'building')}) means ${DS_TEXT[d]}`).join('; ') + '.'
    : 'No building shows damage above DS0.';
  const p3 = n ? `Model confidence ranges from ${Math.round(Math.min(...confs) * 100)}% to ${Math.round(Math.max(...confs) * 100)}% (mean ${Math.round(confs.reduce((a, c) => a + c, 0) / n * 100)}%). `
    + `Confidence ranks how sure the model is; it is not a calibrated probability. `
    + (low.length ? `${plural(low.length, 'rating')} fall below 30% and are the least certain.` : 'No rating falls below 30%.') : '';
  const p4 = 'These damage states come from street-level imagery, which cannot show the far side of a building, interior damage or roof decks hidden under tarps or debris. They are decision support and should be confirmed on site, starting with DS3 and DS4 buildings and the least certain ratings.';
  const narrative = [p1, p2, p3, p4].filter(Boolean).join('\n\n');

  const recs = [];
  if (severe.length) recs.push(`Restrict access to the ${plural(severe.length, 'building')} rated DS3 or DS4 (${list(severe)}) until an engineer has inspected the roof-to-wall connections and roof sheathing.`);
  if (by.DS2.length) recs.push(`Weatherize the ${plural(by.DS2.length, 'building')} rated DS2 (${list(by.DS2)}): cover failed roof sheathing and openings to limit water damage, and confirm that no roof-to-wall connection has failed.`);
  if (low.length) recs.push(`Verify on site first the ${plural(low.length, 'building')} rated with less than 30% confidence (${list(low)}).`);
  if (by.DS1.length) recs.push(`Record roof covering and window damage on the ${plural(by.DS1.length, 'building')} rated DS1; they are a lower priority for structural inspection.`);
  if (by.DS0.length) recs.push(`Spot-check some of the ${plural(by.DS0.length, 'building')} rated DS0, since damage on the far side of a building is not visible from the street.`);
  recs.push('Before teams enter the area, check for downed power lines, gas leaks and unstable debris.');
  return { narrative, recommendations: recs };
}
function writeBuiltinReport(ctx, note){
  const r = builtinReport(ctx);
  document.getElementById('rpt-narr').innerHTML = (note ? `<p class="rpt-note">${escapeHtml(note)}</p>` : '') + reportTextToHtml(r.narrative);
  document.getElementById('rpt-recs').innerHTML = formatReportRecommendations(r.recommendations);
  const lbl = document.getElementById('gen-lbl'), sp = document.getElementById('gen-sp');
  if (lbl) lbl.textContent = 'Regenerate'; if (sp) sp.classList.add('hidden');
  saveReportDraft(ctx, 'builtin');
  queuePersistence('report-builtin');
}
// ── Report drafts and auto-generated reports ─────────────────────────────────
// Analyze and Survey each keep their own report text, saved with the session, so switching the
// report's source never shows one session's narrative beside the other's numbers.
const REPORT_PARTS = { narr: 'rpt-narr', recs: 'rpt-recs', arch: 'rpt-archetype', vlm: 'rpt-vlm' };
function reportSignature(ctx){
  const r = getContextResults(ctx);
  const sum = r.reduce((a, x) => a + (+String(x.ds).slice(2) || 0) * 1000 + Math.round((+x.conf || 0) * 100), 0);
  return `${r.length}|${getContextBuildings(ctx) || 0}|${ctx.resultsModel || ''}|${sum}`;
}
function saveReportDraft(ctx, by){
  const d = { by, at: new Date().toISOString(), sig: reportSignature(ctx) };
  Object.entries(REPORT_PARTS).forEach(([k, id]) => { d[k] = document.getElementById(id)?.innerHTML || ''; });
  ctx.reportDraft = d;
}
function restoreReportDraft(ctx){
  const d = ctx.reportDraft, el = (id) => document.getElementById(id);
  const has = getContextResults(ctx).length > 0;
  if (d && d.narr) {
    const stale = has && d.sig !== reportSignature(ctx)
      ? '<p class="rpt-note">Written before the latest results. Select Regenerate to update it.</p>' : '';
    el('rpt-narr').innerHTML = stale + d.narr;
    el('rpt-recs').innerHTML = d.recs || '';
    el('rpt-archetype').innerHTML = d.arch || '';
    el('rpt-vlm').innerHTML = d.vlm || '';
  } else {
    el('rpt-narr').textContent = has
      ? 'No report written yet for this session. Select Write with AI, or choose Built-in for an instant summary.'
      : 'Analyze an image or run a survey before generating a report.';
    ['rpt-recs', 'rpt-archetype', 'rpt-vlm'].forEach(id => { if (el(id)) el(id).innerHTML = ''; });
  }
  const lbl = el('gen-lbl'), sp = el('gen-sp');
  if (lbl && sp && sp.classList.contains('hidden')) lbl.textContent = d && d.narr ? 'Regenerate' : 'Write with AI';
}
let AUTO_REPORT = false;
function setAutoReport(on){
  AUTO_REPORT = !!on;
  document.getElementById('set-autoreport-switch')?.setAttribute('aria-checked', String(AUTO_REPORT));
}
function toggleAutoReport(){
  setAutoReport(!AUTO_REPORT);
  saveUiPrefs();
  window.Shell?.toast?.(AUTO_REPORT ? 'Reports will be written automatically after each analysis.' : 'Automatic reports turned off.');
}
// After a batch finishes (Analyze, a survey folder or video, a re-run, a live survey), write that
// session's report with the built-in writer: instant, free and offline. An AI draft is one click away.
function autoWriteReport(ctx){
  if (!AUTO_REPORT || !getContextResults(ctx).length) return false;
  const r = builtinReport(ctx);
  const note = 'Written automatically by the built-in writer after the latest analysis. For an AI-written draft, choose a model under Writing and select Regenerate.';
  ctx.reportDraft = {
    by: 'auto', at: new Date().toISOString(), sig: reportSignature(ctx),
    narr: `<p class="rpt-note">${escapeHtml(note)}</p>` + reportTextToHtml(r.narrative),
    recs: formatReportRecommendations(r.recommendations), arch: '', vlm: '',
  };
  const isSurvey = ctx === SR;
  const onScreen = S.view === 'report' && getActiveData() === ctx;
  if (onScreen) fillReport();
  else window.Shell?.toast?.(`${isSurvey ? 'Survey' : 'Analyze'} report written.`, 6000, {
    label: 'Open report', run: () => { setActiveContext(isSurvey ? 'survey' : 'assess'); nav('report'); },
  });
  queuePersistence('report-auto');
  return true;
}
async function genReport(){
  const ctx = getActiveData();
  const reportResults = getContextResults(ctx);
  const reportBuildings = getContextBuildings(ctx);
  if (!reportResults.length) {
    document.getElementById('rpt-narr').textContent = `Run analysis in the ${getActiveContextLabel()} session before generating a report.`;
    return;
  }
  if (getActiveGenerationSelection() === 'builtin') {
    if (!confirm('Write the built-in summary now? This replaces the current draft.')) return;
    fillReport(); writeBuiltinReport(ctx); return;
  }
  const reportProvider = getActiveGenerationProvider();
  const reportProviderLabel = getReportModelLabel();
  if (!confirm(`Generate a fresh AI report with ${reportProviderLabel} now? This will replace the current draft.`)) return;
  const lbl=document.getElementById('gen-lbl'),sp=document.getElementById('gen-sp');lbl.textContent='Generating...';sp.classList.remove('hidden');fillReport();
  const key=getProviderKey(reportProvider);
  if(providerMissingKey(reportProvider,key)){ writeBuiltinReport(ctx, serverKeyNeedsSignIn(reportProvider) ? `${reportProviderLabel} on this server needs you to sign in (or your own API key). This is the built-in summary instead.` : `${reportProviderLabel} needs an API key (Settings). This is the built-in summary instead.`); return; }
  const dsummary = reportResults.length
      ? reportResults.map((r,i) => `Building ${i+1}: ${r.ds} (${Math.round(r.conf*100)}% confidence)`).join(', ')
      : 'No detections yet';
  const distSummary = reportResults.length
      ? Object.entries(reportResults.reduce((acc,r) => { acc[r.ds]=(acc[r.ds]||0)+1; return acc; }, {}))
          .map(([k,v]) => `${k}: ${v}`).join(', ')
      : 'none';
  const includeNarrative = document.getElementById('tog-narrative').classList.contains('on');
  const includePriorities = document.getElementById('tog-priorities').classList.contains('on');
  const includeArchetype = document.getElementById('tog-archetype').classList.contains('on');
  const includeVLM = document.getElementById('tog-vlm').classList.contains('on');

  // ── CALL 1: main report sections ──────────────────────────────────────────
  try{
    const promptParts = [`You are a structural engineer writing a formal, fact-grounded post-tornado damage assessment report.

                          Session data:
                          - Context: ${getActiveContextLabel()}
                          - Images analyzed: ${ctx.imgs}
                          - Total buildings detected: ${reportBuildings}
                          - Active model: ${getActiveModelLabel()}
                          - Individual detections: ${dsummary}
                          - Damage distribution: ${distSummary}${['rpt-event','rpt-loc','rpt-captured'].map(id => { const v = document.getElementById(id)?.textContent?.trim(); return v ? `\n                          - ${({'rpt-event':'Event','rpt-loc':'Location','rpt-captured':'Imagery captured'})[id]}: ${v}` : ''; }).join('')}
                          Do not name an event, place or date that is not listed above.

                          IN-CORE T1-T5 Damage State Criteria (Wood Frame Buildings):
                          DS1 (Slight):    Roof covering 2-15% damaged AND/OR 1 window/door failure AND/OR no roof sheathing failure AND/OR no roof-to-wall connection failure
                          DS2 (Moderate):  Roof covering 15-50% damaged AND/OR 2-3 windows/doors failed AND/OR 1-3 sections roof sheathing failed AND/OR no roof-to-wall failure  
                          DS3 (Extensive): Roof covering >50% damaged AND/OR >3 windows/doors failed AND/OR >3 sheathing sections AND <35% area failed AND/OR no roof-to-wall failure
                          DS4 (Complete):  Roof covering >50% (typically) AND/OR >3 windows/doors (typically) AND/OR >35% sheathing failed AND/OR roof-to-wall connection failure
                          DS0 (Undamaged): No visible damage to any element.

                          Write a formal, fact-grounded damage assessment report. Respond ONLY with valid JSON, no markdown.
                          Every property value must be a JSON string. Do not return arrays, bare numbered lists, fractions, comments, or trailing commas.
                          If recommendations are requested, put the numbered recommendations inside one JSON string with newline separators:
                          {`
                        ];
    
    const fields = [];
    if (includeNarrative) fields.push(`"narrative": "3-4 formal sentences describing the overall damage pattern, referencing specific DS levels detected and their structural implications for wood frame T1-T5 archetypes"`);
    if (includePriorities) fields.push(`"recommendations": "5 numbered specific response recommendations prioritized by DS severity, referencing IN-CORE damage states where relevant"`);
    if (includeArchetype)  fields.push(`"archetype_notes": "1-2 sentences on T1-T5 archetype implications"`);
    fields.push(`"summary_stats": "1 sentence summarizing the damage distribution across DS levels"`);
    
    const content = promptParts[0] + fields.join(',\n') + '}';
    const txt = await chatWithActiveModel(content, 800);
    const p = parseReportJson(txt);
    // Render main sections based on toggles and API response
    document.getElementById('section-narrative').style.display = includeNarrative ? 'block' : 'none';
    document.getElementById('section-recommendations').style.display = includePriorities ? 'block' : 'none';
    if (includeNarrative) document.getElementById('rpt-narr').innerHTML = reportTextToHtml(p.narrative, 'The selected model returned report content, but the narrative text could not be isolated cleanly. Regenerate the report to request a cleaner narrative.');
    if (includePriorities) {
        document.getElementById('rpt-recs').innerHTML = formatReportRecommendations(p.recommendations);
    };
    const archetypeSection = document.getElementById('archetype-section');
    if (includeArchetype) {
        archetypeSection.classList.remove('hidden');
        document.getElementById('rpt-archetype').innerHTML = reportTextToHtml(p.archetype_notes);
    } else {
        archetypeSection.classList.add('hidden');
    }
    const summaryEl = document.getElementById('rpt-summary');
    // (the distribution summary is drawn from the data in fillReport, not written by the model)

    renumberReportSections();

    } catch(e) {
        console.error('Report generation error:', e);
        // The report is never left empty: fall back to the built-in summary and say why.
        writeBuiltinReport(ctx, `${reportProviderLabel} could not write the report (${e?.message || 'connection failed'}). This is the built-in summary instead.`);;
        lbl.textContent = 'Regenerate';
        sp.classList.add('hidden');
        return;
    }

  // ── CALL 2: VLM–TORAL comparison (separate, only if toggled) ─────────
  const vlmSection = document.getElementById('section-vlm');
  const vlmOutput = S.activeContext === 'survey' ? document.getElementById('rp-vlm-output') : document.getElementById('vlm-output');
  const vlmAvailable = S.activeContext === 'survey' ? (SR.vlmHtml || '').trim().length > 0 : (vlmOutput && vlmOutput.innerHTML.trim().length > 0);

  if (includeVLM) {
      vlmSection.classList.remove('hidden');
      const rptVlm = document.getElementById('rpt-vlm');

      if (!vlmAvailable) {
          rptVlm.innerHTML = `<div style="padding:8px 12px;background:#faeeda;color:#633806;border:0.5px solid #f0c04066;border-radius:var(--border-radius-md);font-size:12px;">
              No VLM assessment available for this ${getActiveContextLabel()} context. Run the corresponding AI assessment before generating this section.
          </div>`;
      } else {
          // Show progress note while second call runs
          rptVlm.innerHTML = `<div style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text-secondary);">
              <span class="spinner"></span> Generating VLM–TORAL comparison...
          </div>`;

          try {
              const fileInput = document.getElementById('fi');
              const imageFile = S.activeContext === 'survey' ? null : (fileInput.files.length ? fileInput.files[0] : null);
              const canvas = S.activeContext === 'survey'
                ? { width: document.getElementById('rp-frame-el').naturalWidth || 0, height: document.getElementById('rp-frame-el').naturalHeight || 0 }
                : document.getElementById('det-canvas');

              const vlmSummary = S.activeContext === 'survey'
                ? (SR.vlmParsed || []).map((item, i) => `Structure ${i + 1}: overall ${item.overall || 'unknown'}; rationale ${item.rationale || 'not provided'}`).join('; ')
                : Array.from(document.querySelectorAll('#vlm-output .coll-hdr')).map((h) => {
                    const spans = h.querySelectorAll('span');
                    return `${spans[0]?.textContent || 'Structure'}: ${spans[2]?.textContent || ''}`;
                  }).join('; ');

              const matchPrompt = `You are a structural engineer writing a formal VLM vs. TORAL comparison section for a fact-grounded post-tornado damage assessment report.

                TORAL bounding box detections (${canvas.width}x${canvas.height}px image):
                ${ctx.results.map((r,i) => {
                    const b = ctx.detBoxes?.[i];
                    const bbox = b ? `[${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.x+b.w)},${Math.round(b.y+b.h)}]` : 'unknown';
                    return `Detection ${i+1}: ${r.ds} (${Math.round(r.conf*100)}% confidence) bbox=${bbox}`;
                }).join('\n')}

                VLM structural assessments:
                ${vlmSummary}

                Using the image and spatial/descriptive information:
                1. Match structures between systems using bounding box position and VLM location descriptions
                2. Note specific agreements and discrepancies at the structure level with DS references
                3. Explain unmatched detections (split detection, occlusion, viewing angle)
                4. Conclude what the comparison implies about severity confidence

                Write 3-4 formal sentences suitable for a fact-grounded engineering report; no markdown. Reference IN-CORE DS levels specifically.`;

              const compText = await chatWithImage(matchPrompt, imageFile, 350);
              rptVlm.innerHTML = compText;

              } catch(e) {
                  console.error('VLM comparison error:', e);
                  document.getElementById('rpt-vlm').innerHTML = 'VLM comparison generation failed.';
              }
          }

          renumberReportSections();
      } else {
          vlmSection.classList.add('hidden');
      }

      lbl.textContent = 'Regenerate';
      sp.classList.add('hidden');
      saveReportDraft(ctx, 'ai');
      queuePersistence('report-ai');
}

function fillReport(){
  const ctx=getActiveData();
  const isSurvey=S.activeContext==='survey';
  const counts={DS0:0,DS1:0,DS2:0,DS3:0,DS4:0};
  const reportResults=getContextResults(ctx);
  const totalBuildings=getContextBuildings(ctx);
  const frameBuildings=isSurvey?getContextBuildings(ctx,'frame'):totalBuildings;
  reportResults.forEach(r=>counts[r.ds]=(counts[r.ds]||0)+1);
  document.getElementById('rpt-date').textContent=`Generated ${new Date().toLocaleString('en-US',{year:'numeric',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'})}`;
  document.getElementById('rpt-tot').textContent = isSurvey
    ? `${totalBuildings || 0} in ${ctx.imgs || 0} frame${(ctx.imgs || 0) === 1 ? '' : 's'}`
    : `${totalBuildings || 0}`;
  // Full model names for the paper (the survey menu labels are short descriptions, not model names).
  const MODEL_NAMES = { toral: 'TORAL two-stage: RT-DETR-L detector with a DINOv2 ordinal grader', rtdetr: 'RT-DETR-L with ordinal supervision (psi=0.5, K=1)', 'rtdetr-ord': 'RT-DETR-L with ordinal supervision (psi=0.5, K=1)', yolo11x: 'YOLO11x baseline', yolo11n: 'YOLO11n baseline' };
  document.getElementById('rpt-model').textContent = MODEL_NAMES[isSurvey ? (SR.resultsModel || document.getElementById('sv-model')?.value || 'toral') : (S.resultsModel || S.model)] || 'TORAL';
  // Damage inventory: key figures + bar chart (bar length relative to the largest state; labels give count and share).
  const nAll = reportResults.length, maxC = Math.max(1, ...Object.values(counts));
  ['DS0','DS1','DS2','DS3','DS4'].forEach(ds=>{
    const el=document.getElementById('rpt-'+ds.toLowerCase());
    const pct = nAll ? Math.round(counts[ds] / nAll * 100) : 0;
    if(el)el.textContent = `${counts[ds]} (${pct}%)`;
    const bar=document.getElementById('rpt-bar-'+ds.toLowerCase());
    if(bar){ bar.style.width = counts[ds] ? `max(4px, ${counts[ds] / maxC * 100}%)` : '0'; }
  });
  const severe = (counts.DS3||0) + (counts.DS4||0);
  document.getElementById('rpt-severe').textContent = nAll ? `${severe} (${Math.round(severe / nAll * 100)}%)` : '—';
  const meanRank = nAll ? reportResults.reduce((a, r) => a + (+String(r.ds).slice(2) || 0), 0) / nAll : null;
  document.getElementById('rpt-mean').textContent = meanRank == null ? '—' : `${meanRank.toFixed(2)} on a 0 to 4 scale`;
  window.ReportView?.fillDetails?.();

  // ── Statistical summary card (populated from VLM assessments + CV results) ──
  const vlmBuildings = ctx === SR ? (SR.vlmAssessments || SR.vlmParsed || []) : (S.vlmAssessments || []);
  const cvBuildings  = reportResults || [];
  const DS_RANK = {DS0:0,DS1:1,DS2:2,DS3:3,DS4:4};
  const CTRL_LABELS = {roofCovering:'Roof Covering',windowDoor:'Window/Door',roofSheathing:'Roof Sheathing',roofWall:'Roof-Wall Connection'};
  const ELEMENTS = ['roofCovering','windowDoor','roofSheathing','roofWall'];

  let summaryHtml = '';
  if (cvBuildings.length || vlmBuildings.length) {
    const cvRanks = cvBuildings.map(r=>(DS_RANK[r.ds]||0));
    const meanDs  = cvRanks.length ? (cvRanks.reduce((s,v)=>s+v,0)/cvRanks.length).toFixed(2) : '—';
    const pctHigh = cvRanks.length ? Math.round(cvRanks.filter(v=>v>=3).length/cvRanks.length*100) : '—';

    let vlmStats = '';
    if (vlmBuildings.length) {
      const confVals = vlmBuildings.map(b=>b.confidence_pct||0).filter(Boolean);
      const meanConf = confVals.length ? Math.round(confVals.reduce((s,v)=>s+v,0)/confVals.length) : '—';
      const ctrlCounts = {};
      vlmBuildings.forEach(b => {
        const ov = DS_RANK[b.overall||'DS0'];
        const ctrl = ELEMENTS.find(el => DS_RANK[b[el]?.ds||'DS0'] === ov) || '';
        if (ctrl) ctrlCounts[ctrl] = (ctrlCounts[ctrl]||0)+1;
      });
      const topCtrl = Object.entries(ctrlCounts).sort((a,b)=>b[1]-a[1])[0];
      vlmStats = `
        <div style="margin-top:6px;padding-top:6px;border-top:0.5px solid #c5d8eb;display:flex;gap:16px;flex-wrap:wrap;">
          <div><span style="font-size:10px;color:#5a7a9a;text-transform:uppercase;letter-spacing:.4px;">Mean LLM confidence</span><div style="font-size:14px;font-weight:600;color:var(--navy);">${meanConf}%</div></div>
          ${topCtrl ? `<div><span style="font-size:10px;color:#5a7a9a;text-transform:uppercase;letter-spacing:.4px;">Controlling element</span><div style="font-size:13px;font-weight:600;color:var(--navy);">${CTRL_LABELS[topCtrl[0]]||topCtrl[0]}</div><div style="font-size:10px;color:#5a7a9a;">${topCtrl[1]}/${vlmBuildings.length} buildings</div></div>` : ''}
          <div><span style="font-size:10px;color:#5a7a9a;text-transform:uppercase;letter-spacing:.4px;">LLM assessments</span><div style="font-size:14px;font-weight:600;color:var(--navy);">${vlmBuildings.length}</div></div>
        </div>`;
    }
    summaryHtml = vlmStats ? vlmStats.replace('margin-top:6px;padding-top:6px;border-top:0.5px solid #c5d8eb;', '') : '';
  } else {
    summaryHtml = '';
  }
  const summaryEl = document.getElementById('rpt-summary');
  if (summaryEl) summaryEl.innerHTML = summaryHtml;
  document.getElementById('rpt-summary-card')?.toggleAttribute('hidden', !summaryHtml);
  restoreReportDraft(ctx);

  refreshContextUI();
}
// function loadDemo(){document.getElementById('preview-placeholder').classList.add('hidden');document.getElementById('preview-wrap').classList.remove('hidden');S._img=null;runAnalysis();}

const DEMOS = [
    {name: 'Demo 1', url: 'assets/demos/demo1.jpg'},
    {name: 'Demo 2', url: 'assets/demos/demo2.jpg'},
    {name: 'Demo 3', url: 'assets/demos/demo3.jpg'},
];

function loadDemo(url, btn) {
    if (!url) return;
    // Selecting a demo only loads it; detection waits for the Analyze button, as with your own images.
    document.querySelectorAll('.az-demo').forEach(b => b.classList.toggle('selected', (b.getAttribute('onclick') || '').includes(url)));
    S.demoSelected = url;
    // Demo images ship with the app (assets/demos). A page opened straight from disk cannot fetch local
    // files, so it falls back to the copy on GitHub.
    const remote = 'https://raw.githubusercontent.com/crumeike/toral-app/main/frontend/' + url;
    fetch(url)
        .then(r => { if (!r.ok) throw new Error(r.status); return r; })
        .catch(() => fetch(remote))
        .then(r => r.blob())
        .then(blob => {
            const filename = url.split('/').pop();
            const f = new File([blob], filename, {type: 'image/jpeg'});
            const dt = new DataTransfer();
            dt.items.add(f);
            document.getElementById('fi').files = dt.files;
            onFiles(dt.files);
            const run = document.getElementById('run-analysis-btn');
            if (run) { run.classList.remove('ready-pulse'); void run.offsetWidth; run.classList.add('ready-pulse'); }
        })
        .catch(e => console.error('Demo load failed:', e));
}
function exportCSV(){
  const ctx = getActiveData();
  const exportResults = getContextResults(ctx);
  if (!exportResults.length) {
    alert('No results are available to export yet.');
    return;
  }
  const ok = confirm(`Export ${exportResults.length} CV detection rows as a CSV download?`);
  if (!ok) return;

  const DS_RANK = {DS0:0,DS1:1,DS2:2,DS3:3,DS4:4};
  const vlmMap  = {};
  const exportVlm = ctx === SR ? (SR.vlmAssessments || SR.vlmParsed || []) : (S.vlmAssessments || []);
  exportVlm.forEach((b, i) => { vlmMap[i] = b; });

  // Header — include VLM per-element columns when assessments are available
  const hasVlm = Object.keys(vlmMap).length > 0;
  const header = [
    'building_id','cv_damage_state','cv_confidence_pct','context',
    ...(hasVlm ? [
      'llm_overall','llm_confidence_pct','llm_structure_type','llm_roof_type',
      'llm_roofCovering_ds','llm_windowDoor_ds','llm_roofSheathing_ds','llm_roofWall_ds',
      'llm_controlling_element','llm_rationale',
    ] : []),
  ];

  const rows = [header];
  exportResults.forEach((r, i) => {
    const b = vlmMap[i] || {};
    const ctrlEl = b.roofCovering || b.windowDoor || b.roofSheathing || b.roofWall
      ? (['roofCovering','windowDoor','roofSheathing','roofWall'].find(el =>
          b[el]?.ds && DS_RANK[b[el].ds] === DS_RANK[b.overall || 'DS0']
        ) || '')
      : '';
    rows.push([
      `building_${String(i + 1).padStart(3, '0')}`,
      r.ds,
      Math.round(r.conf * 100),
      getActiveContextLabel(),
      ...(hasVlm ? [
        b.overall || '',
        b.confidence_pct || '',
        (b.structure_type || '').replace(/,/g,' '),
        (b.roof_type || '').replace(/,/g,' '),
        b.roofCovering?.ds || '',
        b.windowDoor?.ds || '',
        b.roofSheathing?.ds || '',
        b.roofWall?.ds || '',
        ctrlEl,
        (b.rationale || '').replace(/,/g,' ').replace(/\n/g,' '),
      ] : []),
    ]);
  });

  // Summary stats block
  if (exportResults.length) {
    const dsDist = exportResults.reduce((acc, r) => { acc[r.ds] = (acc[r.ds]||0)+1; return acc; }, {});
    const ranks  = exportResults.map(r => DS_RANK[r.ds] || 0);
    const meanDs = (ranks.reduce((s,v)=>s+v,0)/ranks.length).toFixed(2);
    const pctHigh = ((ranks.filter(v=>v>=3).length/ranks.length)*100).toFixed(0);
    rows.push([]);
    rows.push(['--- Summary Statistics ---']);
    rows.push(['total_buildings', exportResults.length]);
    rows.push(['mean_ds_numeric', meanDs]);
    rows.push(['pct_ds3_plus', `${pctHigh}%`]);
    Object.entries(dsDist).forEach(([ds,n]) => rows.push([ds, n]));
    if (hasVlm) {
      const confVals = exportVlm.map(b=>b.confidence_pct||0).filter(Boolean);
      if (confVals.length) rows.push(['mean_llm_confidence', Math.round(confVals.reduce((s,v)=>s+v,0)/confVals.length)+'%']);
    }
  }

  const csv = rows.map(r => r.map(v => typeof v==='string'&&v.includes(',') ? `"${v}"` : v).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = 'data:text/csv,' + encodeURIComponent(csv);
  a.download = `toral_${S.activeContext}_results.csv`;
  a.click();
  OPS.reviewStatus = 'approved';
  refreshContextUI();
  updateAuthUI();
  queuePersistence('csv-export');
  const apiUrl = document.getElementById('api-url')?.value.trim();
  if (apiUrl && OPS.incidentId) {
    fetch(`${apiUrl}/ops/export/${encodeURIComponent(OPS.incidentId)}`, { headers: buildOpsHeaders(false) })
      .catch(err => console.warn('Ops export package failed:', err));
  }
}
// function testConn(){const url=document.getElementById('api-url').value;const st=document.getElementById('conn-st');st.innerHTML=`<span class="spinner"></span> Testing...`;setTimeout(()=>{st.innerHTML=url?`<span class="dot dr"></span>Connection refused — start backend first`:`<span class="dot dy"></span>No URL configured`;},1600);}
function _refreshDeviceBadges() {
  const dev  = S._device || '';
  const name = S._deviceName || '';
  let label;
  if (dev === 'mps')        label = name ? `${name} GPU` : 'Apple GPU';
  else if (dev === 'cuda')  label = name ? `${name} GPU` : 'CUDA GPU';
  else if (dev === 'cpu' || dev === '') label = 'CPU only';
  else                      label = name ? `${name} GPU` : `${dev.toUpperCase()} GPU`;
  const isCPU  = dev === 'cpu' || dev === '';
  const color  = isCPU ? '#e8883a' : '#4a9e6b';
  const bg     = isCPU ? '#fff4ec' : '#e1f5ee';
  const border = isCPU ? '#f0b88a' : '#93d4b0';
  const el = document.getElementById('rp-video-badge');
  if (!el) return;
  el.textContent = label;
  el.style.color = color; el.style.background = bg; el.style.border = `0.5px solid ${border}`;
  el.style.display = 'inline';
}
async function testConn() {
  const url = document.getElementById('api-url').value.trim();
  const st = document.getElementById('conn-st');
  if (!url) {
    st.innerHTML = `<span class="dot dy"></span>No URL configured`;
    return false;
  }
  st.innerHTML = `<span class="spinner"></span> Testing...`;
  try {
    const resp = await fetch(`${url}/health`);
    const data = await resp.json();
    if (data.status === 'ok') {
      const devLabel = data.device_type || data.device || 'GPU';
      S._device = data.device || 'cpu';
      S._deviceName = data.device_name || null;
      S._deviceLabel = devLabel;
      _refreshDeviceBadges();
      await refreshServerKeys(url);
      st.innerHTML = `<span class="dot dg"></span>Connected, ${data.available_models.length} models on ${devLabel}`;
      document.getElementById('sb-sim-status').textContent = 'TORAL: live mode';  // ← success
      document.querySelector('#sb-sim-status').previousElementSibling.className = 'dot dg';
      const el = document.getElementById('endpoint-status');
      el.textContent = 'Live mode';
      el.style.color = '#4a9e6b';
      return true;
    } else {
      st.innerHTML = `<span class="dot dr"></span>Unexpected response`;
      document.getElementById('sb-sim-status').textContent = 'TORAL: simulation mode';  // ← failure
      const el = document.getElementById('endpoint-status');
      el.textContent = 'Simulation mode';
      el.style.color = '#ba7517';
    }
  } catch (e) {
    st.innerHTML = `<span class="dot dr"></span>Connection failed — check URL and backend`;
    document.getElementById('sb-sim-status').textContent = 'TORAL: simulation mode';  // ← failure
    const el = document.getElementById('endpoint-status');
    el.textContent = 'Simulation mode';
    el.style.color = '#ba7517';
  }
  return false;
}

// ── Auto-connect: connect on launch, retry until the backend is up ──────────
const AUTO_CONN = { timer: null, connected: false, retryMs: 5000 };
function defaultApiUrl(){
  // Served by the backend itself (e.g. http://localhost:8000/app/) → same origin.
  if (/^https?:$/.test(window.location.protocol) && window.location.pathname.startsWith('/app')) return window.location.origin;
  return 'http://localhost:8000';
}
async function autoConnect(){
  clearTimeout(AUTO_CONN.timer);
  const apiInput = document.getElementById('api-url');
  if (apiInput && !/^https?:\/\/./i.test(apiInput.value.trim())) apiInput.value = defaultApiUrl();
  AUTO_CONN.connected = await testConn();
  if (!AUTO_CONN.connected) AUTO_CONN.timer = setTimeout(autoConnect, AUTO_CONN.retryMs);
}
function initAutoConnect(){
  const apiInput = document.getElementById('api-url');
  let debounce = null;
  apiInput?.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { saveUiPrefs?.(); autoConnect(); }, 800);
  });
  // Re-check when the user returns to the tab (backend may have restarted).
  window.addEventListener('focus', () => { if (!AUTO_CONN.connected) autoConnect(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') autoConnect();
  });
  autoConnect();
}
function saveSettings(){S.keys.claude=document.getElementById('k-claude').value;S.keys.openai=document.getElementById('k-openai').value;S.keys.gemini=document.getElementById('k-gemini').value;S.keys.grok=document.getElementById('k-grok').value;S.keys.groq=document.getElementById('k-groq').value;saveUiPrefs();queuePersistence('settings');const btn=document.querySelector('#v-settings .btn-p');btn.textContent='Saved';setTimeout(()=>btn.textContent='Save',1800);}
function sleep(ms){return new Promise(r=>setTimeout(r,ms));}
const DASH={benchExpanded:true,queueFilter:'all',queueSort:'severity'};
// Pre-computed TORAL dataset statistics (train/valid/test splits)
const TN_DATASET_STATS = {
  train: {
    n_images: 2333, n_buildings: 6184,
    ds_counts: {DS0:1271,DS1:1816,DS2:1455,DS3:708,DS4:934},
    loc_ds: {
      "Bremen, KY":       {DS0:65, DS1:65,  DS2:31,  DS3:9,   DS4:7},
      "Centertown":       {DS0:0,  DS1:2,   DS2:4,   DS3:0,   DS4:0},
      "Dawson Springs, KY":{DS0:89,DS1:188, DS2:172, DS3:131, DS4:166},
      "Hartford":         {DS0:50, DS1:54,  DS2:23,  DS3:2,   DS4:2},
      "Leachville, AR":   {DS0:95, DS1:53,  DS2:54,  DS3:4,   DS4:4},
      "Mayfield, KY":     {DS0:498,DS1:1061,DS2:1003,DS3:536, DS4:730},
      "Monette, AR":      {DS0:276,DS1:246, DS2:104, DS3:8,   DS4:4},
      "Samburg, TN":      {DS0:198,DS1:147, DS2:64,  DS3:18,  DS4:21},
    },
  },
  valid: {
    n_images: 499, n_buildings: 1342,
    ds_counts: {DS0:328,DS1:348,DS2:290,DS3:174,DS4:202},
    loc_ds: {
      "Bremen, KY":        {DS0:19, DS1:4,   DS2:6,   DS3:0,   DS4:2},
      "Centertown":        {DS0:3,  DS1:0,   DS2:0,   DS3:0,   DS4:0},
      "Dawson Springs, KY":{DS0:34, DS1:37,  DS2:43,  DS3:39,  DS4:25},
      "Hartford":          {DS0:8,  DS1:4,   DS2:3,   DS3:0,   DS4:0},
      "Leachville, AR":    {DS0:24, DS1:20,  DS2:1,   DS3:0,   DS4:0},
      "Mayfield, KY":      {DS0:109,DS1:210, DS2:209, DS3:129, DS4:168},
      "Monette, AR":       {DS0:61, DS1:36,  DS2:11,  DS3:0,   DS4:1},
      "Samburg, TN":       {DS0:70, DS1:37,  DS2:17,  DS3:6,   DS4:6},
    },
  },
  test: {
    n_images: 501, n_buildings: 1364,
    ds_counts: {DS0:288,DS1:402,DS2:324,DS3:163,DS4:187},
    loc_ds: {
      "Bremen, KY":       {DS0:6,  DS1:5,   DS2:2,   DS3:1,   DS4:2},
      "Dawson Springs, KY":{DS0:29,DS1:38,  DS2:42,  DS3:23,  DS4:34},
      "Hartford":         {DS0:13, DS1:17,  DS2:9,   DS3:1,   DS4:0},
      "Leachville, AR":   {DS0:24, DS1:4,   DS2:7,   DS3:4,   DS4:0},
      "Mayfield, KY":     {DS0:93, DS1:239, DS2:219, DS3:124, DS4:146},
      "Monette, AR":      {DS0:68, DS1:52,  DS2:30,  DS3:2,   DS4:1},
      "Samburg, TN":      {DS0:55, DS1:47,  DS2:15,  DS3:8,   DS4:4},
    },
  },
};
let distChart, perfChart, ordChart;

function getSurveyFramesForDashboard() {
  if (typeof RP !== 'undefined' && Array.isArray(RP.frames) && RP.frames.length) return RP.frames;
  if (typeof RV !== 'undefined' && Array.isArray(RV.storedFrames) && RV.storedFrames.length) {
    return RV.storedFrames.map((f, i) => ({
      name: `Frame ${i + 1}`,
      detections: f.detections || [],
      lat: f.lat,
      lon: f.lon,
      hasGps: !!f.hasGps,
      ts: f.timestampSec,
      annotatedB64: f.annotatedB64 || null,
      originalB64: f.originalB64 || null,
    }));
  }
  return [];
}
function getSeverityRank(ds) {
  return ({ DS0: 0, DS1: 1, DS2: 2, DS3: 3, DS4: 4 }[ds]) ?? -1;
}
function getSeverityLabel(ds) {
  return ({ DS0: 'Undamaged', DS1: 'Slight', DS2: 'Moderate', DS3: 'Extensive', DS4: 'Complete' }[ds]) || ds || 'Unknown';
}
function getPriorityMeta(ds) {
  if (ds === 'DS4') return { label: 'Critical', cls: 'pri-c' };
  if (ds === 'DS3') return { label: 'High', cls: 'pri-h' };
  if (ds === 'DS2') return { label: 'Medium', cls: 'pri-m' };
  return { label: 'Monitor', cls: 'pri-l' };
}
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function formatDashboardDistance(meters) {
  if (!Number.isFinite(meters) || meters <= 0) return '—';
  const miles = meters / 1609.344;
  if (miles >= 10) return `${miles.toFixed(1)} mi`;
  if (miles >= 1) return `${miles.toFixed(2)} mi`;
  return `${Math.round(meters)} m`;
}
function getSurveyTrackDistanceMeters(frames) {
  if (!Array.isArray(frames) || frames.length < 2 || typeof haversineMeters !== 'function') return 0;
  const gpsFrames = frames.filter(f => f?.hasGps && Number.isFinite(f.lat) && Number.isFinite(f.lon));
  let total = 0;
  for (let i = 1; i < gpsFrames.length; i++) {
    total += haversineMeters({ lat: gpsFrames[i - 1].lat, lng: gpsFrames[i - 1].lon }, { lat: gpsFrames[i].lat, lng: gpsFrames[i].lon });
  }
  return total;
}
function buildDashboardQueueEntries(ctx) {
  const isSurvey = ctx === SR;
  const items = [];
  if (isSurvey) {
    const frames = getSurveyFramesForDashboard();
    frames.forEach((frame, frameIdx) => {
      const detections = frame.detections || [];
      if (!detections.length) return;
      const worstDetection = detections.reduce((worst, det) => getSeverityRank(det.ds) > getSeverityRank(worst?.ds) ? det : worst, detections[0]);
      const confidence = detections.reduce((max, det) => Math.max(max, Number(det.conf) || 0), 0);
      items.push({
        ds: worstDetection?.ds || 'DS0',
        conf: confidence,
        frameIndex: frameIdx,
        frameName: frame.name || `Frame ${frameIdx + 1}`,
        detectionCount: detections.length,
        hasGps: !!frame.hasGps,
        lat: frame.lat,
        lon: frame.lon,
      });
    });
    if (!items.length) {
      const frameResults = getContextResults(ctx, 'frame');
      if (frameResults.length) {
        const worstDetection = frameResults.reduce((worst, det) => getSeverityRank(det.ds) > getSeverityRank(worst?.ds) ? det : worst, frameResults[0]);
        items.push({
          ds: worstDetection?.ds || 'DS0',
          conf: frameResults.reduce((max, det) => Math.max(max, Number(det.conf) || 0), 0),
          frameIndex: -1,
          frameName: SR.frameLabel || 'Selected frame',
          detectionCount: frameResults.length,
          hasGps: false,
          lat: frameResults[0]?.lat,
          lon: frameResults[0]?.lng || frameResults[0]?.lon,
        });
      }
    }
  } else {
    getContextResults(ctx).forEach((det, detIdx) => {
      items.push({
        ds: det.ds,
        conf: Number(det.conf) || 0,
        frameIndex: -1,
        frameName: 'Assess session',
        detectionIndex: detIdx,
        detectionCount: 1,
        hasGps: false,
        lat: null,
        lon: null,
      });
    });
  }
  const filterValue = document.getElementById('dash-queue-filter')?.value || DASH.queueFilter || 'all';
  const sortValue = document.getElementById('dash-queue-sort')?.value || DASH.queueSort || 'severity';
  DASH.queueFilter = filterValue;
  DASH.queueSort = sortValue;
  const filtered = items.filter(item => {
    if (filterValue === 'critical') return getSeverityRank(item.ds) >= 3;
    if (filterValue === 'moderate_plus') return getSeverityRank(item.ds) >= 2;
    return true;
  });
  const queue = (filtered.length ? filtered : items).sort((a, b) => {
    if (sortValue === 'confidence') return b.conf - a.conf || getSeverityRank(b.ds) - getSeverityRank(a.ds) || a.frameIndex - b.frameIndex;
    if (sortValue === 'frame') return a.frameIndex - b.frameIndex || getSeverityRank(b.ds) - getSeverityRank(a.ds) || b.conf - a.conf;
    return getSeverityRank(b.ds) - getSeverityRank(a.ds) || b.conf - a.conf || a.frameIndex - b.frameIndex;
  });
  return queue;
}
function renderDashboardQueue(ctx) {
  const host = document.getElementById('dash-priority-list');
  if (!host) return;
  const queue = buildDashboardQueueEntries(ctx);
  const countEl = document.getElementById('dash-queue-count');
  if (countEl) countEl.textContent = `${queue.length} entr${queue.length === 1 ? 'y' : 'ies'}`;
  if (!queue.length) {
    host.innerHTML = '<div class="dash-empty">Run analysis or process a survey to populate the operational response queue.</div>';
    return;
  }
  host.innerHTML = queue.map((item, idx) => {
    const priority = getPriorityMeta(item.ds);
    const confPct = `${Math.round((item.conf || 0) * 100)}%`;
    const title = ctx === SR
      ? `${item.frameName}: <span class="dash-queue-count-accent">${item.detectionCount} building${item.detectionCount === 1 ? '' : 's'} detected</span>`
      : `Building ${String(item.detectionIndex + 1).padStart(3, '0')}`;
    const meta = ctx === SR
      ? `${getSeverityLabel(item.ds)} damage, ${confPct} confidence, ${item.hasGps ? 'GPS available' : 'no GPS on this frame'}`
      : `${getSeverityLabel(item.ds)} damage, ${confPct} confidence, no location data in Analyze`;
    return `<div class="dash-queue-row">
      <div class="dash-rank">${idx + 1}</div>
      <div class="det-th" style="background:${(DSC[item.ds] || '#889') + '22'};color:${DSC[item.ds] || '#889'};">${item.ds}</div>
      <div class="dash-queue-body">
        <div class="dash-queue-title">${ctx === SR ? title : escapeHtml(title)}</div>
        <div class="dash-queue-meta">${escapeHtml(meta)}</div>
      </div>
      <div class="dash-queue-actions">
        <span class="pri ${priority.cls}">${priority.label}</span>
        <button class="dash-map-btn${item.hasGps ? '' : ' disabled'}" type="button" title="${item.hasGps ? 'Open this detection on the Survey map' : 'No location data was provided for this frame'}" onclick="dashOpenPriorityLocation(${item.frameIndex}, ${item.hasGps ? 'true' : 'false'})">
          <svg viewBox="0 0 24 24"><path d="M12 21s-6-5.33-6-11a6 6 0 1112 0c0 5.67-6 11-6 11z"/><circle cx="12" cy="10" r="2.5"/></svg>
        </button>
      </div>
    </div>`;
  }).join('');
}
function dashOpenPriorityLocation(frameIndex, hasGps) {
  if (!hasGps) {
    alert('No location data was provided for this frame.');
    return;
  }
  if (typeof RP !== 'undefined' && (!Array.isArray(RP.frames) || !RP.frames[frameIndex])) {
    const fallbackFrames = getSurveyFramesForDashboard();
    if (fallbackFrames[frameIndex]) {
      RP.frames = fallbackFrames;
    }
  }
  if (!(typeof RP !== 'undefined' && Array.isArray(RP.frames) && RP.frames[frameIndex])) {
    alert('This survey frame is not available in the current replay.');
    return;
  }
  setActiveContext('survey');
  nav('replay');
  setTimeout(() => {
    initReplayMap?.();
    rpBuildMapOverlays?.();
    const frame = RP.frames[frameIndex];
    if (!frame) return;
    rpShowFrame?.(frameIndex);
    if (frame.hasGps && RP.map) {
      RP.map.setView([frame.lat, frame.lon], Math.max(RP.map.getZoom(), 18), { animate: true });
      const worstDs = rpWorstDS?.(frame.detections || []);
      const pin = worstDs ? RP.pinIndex.get(rpDetectionKey(frame.lat, frame.lon, worstDs)) : null;
      pin?.marker?.openPopup?.();
    }
  }, 180);
}
function toggleDashBenchmarks() {
  DASH.benchExpanded = !DASH.benchExpanded;
  const wrap = document.getElementById('dash-bench-wrap');
  if (wrap) wrap.classList.toggle('is-collapsed', !DASH.benchExpanded);
  if (DASH.benchExpanded) {
    setTimeout(() => {
      perfChart?.resize?.();
      ordChart?.resize?.();
    }, 220);
  }
}

// Create a chart only if its canvas exists (some dashboard canvases were removed from the markup).
function _mkChart(id, cfg){ const el = document.getElementById(id); return el ? new Chart(el, cfg) : null; }
function initCharts() {
    const ctx = getActiveData();
    const isSurvey = ctx === SR;
    const chartResults = getContextResults(ctx);
    const totalBuildings = getContextBuildings(ctx);
    const frameBuildings = ctx === SR ? getContextBuildings(ctx, 'frame') : totalBuildings;
    const surveyFrames = isSurvey ? getSurveyFramesForDashboard() : [];
    const totalFrames = isSurvey ? (surveyFrames.length || ctx.imgs || 0) : (ctx.imgs || 0);
    const detectedFrames = isSurvey ? surveyFrames.filter(f => (f.detections || []).length > 0).length : (chartResults.length ? 1 : 0);
    const gpsFrames = isSurvey ? surveyFrames.filter(f => f.hasGps).length : 0;
    const criticalFrames = isSurvey ? surveyFrames.filter(f => (f.detections || []).some(d => d.ds === 'DS3' || d.ds === 'DS4')).length : chartResults.filter(r => r.ds === 'DS3' || r.ds === 'DS4').length;
    const reviewCount = chartResults.filter(r => getSeverityRank(r.ds) >= 2).length;
    const mappedCritical = isSurvey
      ? surveyFrames.filter(f => f.hasGps && (f.detections || []).some(d => d.ds === 'DS3' || d.ds === 'DS4')).length
      : 0;
    const trackDistance = isSurvey ? getSurveyTrackDistanceMeters(surveyFrames) : 0;
    const peakSeverity = chartResults.reduce((worst, item) => getSeverityRank(item.ds) > getSeverityRank(worst) ? item.ds : worst, '');
    // Update metrics with real session data
    const dLbl = document.getElementById('d-i-lbl'); if (dLbl) dLbl.textContent = isSurvey ? 'Frames' : 'Images';
    const frameSel = isSurvey && typeof RP !== 'undefined' && RP.currentIdx >= 0;
    document.getElementById('d-i').textContent = ctx.imgs || 0;
    document.getElementById('d-i-sub').textContent = isSurvey ? `${detectedFrames || 0} with buildings detected` : 'analyzed this session';
    document.getElementById('d-b').textContent = totalBuildings || 0;
    document.getElementById('d-b-sub').textContent = isSurvey ? (frameSel ? `${frameBuildings || 0} in the selected frame` : `across ${totalFrames} frame${totalFrames === 1 ? '' : 's'}`) : 'across all analyzed images';
    const crit = chartResults.filter(r => r.ds === 'DS3' || r.ds === 'DS4').length;
    document.getElementById('d-c').textContent = chartResults.length 
        ? Math.round((crit / chartResults.length) * 100) + '%' : '0%';
    document.getElementById('d-c-sub').textContent = isSurvey ? `${criticalFrames || 0} critical frame${criticalFrames === 1 ? '' : 's'} flagged` : 'share of detections needing urgent review';
    const avgConf = chartResults.length 
        ? Math.round(chartResults.reduce((a,r) => a + r.conf, 0) / chartResults.length * 100) + '%' : '—';
    document.getElementById('d-cf').textContent = avgConf;
    document.getElementById('d-cf-sub').textContent = isSurvey ? 'mean detection confidence across the survey' : 'average confidence across detections';

    document.getElementById('dash-kicker-label').textContent = isSurvey ? 'Survey session' : 'Analyze session';
    // document.getElementById('dash-title').textContent = isSurvey ? 'Field-ready GeoSurvey dashboard' : 'Operational damage dashboard';
    // document.getElementById('dash-sub').textContent = isSurvey
    //   ? 'Batch geotagged survey intelligence and response prioritization from replay and live capture.'
    //   : 'A concise operational view of single-image or selected-frame assessment results.';
    document.getElementById('dash-chip-session').textContent = isSurvey
      ? `${totalFrames} frame${totalFrames === 1 ? '' : 's'} processed`
      : `${ctx.imgs || 0} image${(ctx.imgs || 0) === 1 ? '' : 's'} analyzed`;
    // document.getElementById('dash-chip-source').textContent = `Context: ${getActiveContextLabel()}`;
    document.getElementById('dash-dist-sub').textContent = isSurvey
      ? 'Severity distribution across the whole survey.'
      : 'Severity distribution for the current Assess session.';
    // document.getElementById('dash-intel-sub').textContent = isSurvey
    //   ? 'Field-level insight derived from batch processing, replay, and live geotagged capture.'
    //   : 'GeoSurvey-specific intelligence appears here once a survey session is processed.';
    // document.getElementById('dash-posture-sub').textContent = isSurvey
    //   ? 'Operational indicators for field triage, routing, and safety review.'
    //   : 'Operational indicators derived from the current assessment.';
    document.getElementById('dash-posture-pill').textContent = isSurvey ? 'Response ready' : 'Assess session';
    // document.getElementById('dash-queue-sub').textContent = isSurvey
    //   ? 'Ranked by severity first, then confidence, with direct map access where GPS exists.'
    //   : 'Ranked by severity first, then confidence, from the current assessment.';
    document.getElementById('dash-queue-pill').textContent = isSurvey ? 'Triage queue' : 'Assess queue';

    document.getElementById('d-detected-frames').textContent = isSurvey ? detectedFrames : (chartResults.length ? 1 : 0);
    document.getElementById('d-detected-frames-sub').textContent = isSurvey
      ? `${totalFrames ? Math.round((detectedFrames / Math.max(totalFrames, 1)) * 100) : 0}% of processed frames contain detections.`
      : 'Survey only. Process a survey to compare frame coverage.';
    document.getElementById('d-gps').textContent = isSurvey ? `${totalFrames ? Math.round((gpsFrames / Math.max(totalFrames, 1)) * 100) : 0}%` : '—';
    document.getElementById('d-gps-sub').textContent = isSurvey
      ? `${gpsFrames || 0} of ${totalFrames || 0} processed frames can be mapped.`
      : 'Survey only, based on geotagged frames.';
    document.getElementById('d-avg-frame').textContent = isSurvey && totalFrames ? (totalBuildings / totalFrames).toFixed(1) : '—';
    document.getElementById('d-avg-frame-sub').textContent = isSurvey
      ? (frameSel ? `${frameBuildings || 0} in the selected frame.` : 'Average across the survey.')
      : 'Survey only.';
    document.getElementById('d-track').textContent = isSurvey ? formatDashboardDistance(trackDistance) : '—';
    document.getElementById('d-track-sub').textContent = isSurvey
      ? (gpsFrames > 1 ? 'Computed from consecutive geotagged survey points.' : 'More geotagged frames are needed to estimate travel distance.')
      : 'Survey only.';

    document.getElementById('d-critical-frames').textContent = criticalFrames || 0;
    document.getElementById('d-critical-frames-sub').textContent = isSurvey
      ? `${mappedCritical || 0} of them include usable GPS positions.`
      : 'Assess context uses critical detections in place of frames.';
    document.getElementById('d-peak-severity').textContent = peakSeverity || '—';
    document.getElementById('d-peak-severity-sub').textContent = peakSeverity
      ? `${getSeverityLabel(peakSeverity)} damage is the highest observed level.`
      : 'No detections have been recorded yet.';
    document.getElementById('d-review-count').textContent = reviewCount || 0;
    document.getElementById('d-review-count-sub').textContent = isSurvey
      ? 'DS2+ structures are good candidates for follow-up inspection.'
      : 'DS2+ detections are prioritized for additional review.';
    document.getElementById('d-mapped-critical').textContent = isSurvey ? mappedCritical || 0 : '0';
    document.getElementById('d-mapped-critical-sub').textContent = isSurvey
      ? 'Critical detections you can revisit on the Survey map.'
      : 'Map routing is available for surveys with GPS.';

    renderDashboardQueue(ctx);
    document.getElementById('dash-bench-wrap')?.classList.toggle('is-collapsed', !DASH.benchExpanded);

    // Real damage distribution from session
    const dist = {DS0:0, DS1:0, DS2:0, DS3:0, DS4:0};
    chartResults.forEach(r => dist[r.ds] = (dist[r.ds]||0) + 1);
    const distData = [dist.DS0, dist.DS1, dist.DS2, dist.DS3, dist.DS4];

    // Destroy existing charts before recreating
    if (distChart)  distChart.destroy();
    if (perfChart)  perfChart.destroy();
    if (ordChart)   ordChart.destroy();

    distChart = _mkChart('ch-dist', {
        type: 'bar',
        data: {
            labels: ['DS0','DS1','DS2','DS3','DS4'],
            datasets: [{
                data: chartResults.length ? distData : [0,0,0,0,0],
                backgroundColor: ['#4a9e6b','#f0c040','#e8883a','#d44e2a','#8b1a1a']
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false },
                title: { display: !chartResults.length, text: 'Run analysis to see results', font: {size:10}, color:'#ba7517' }
            },
            scales: { x: { ticks: {color:'#888', font:{size:11}} }, y: { ticks:{color:'#888'}, beginAtZero:true } }
        }
    });

    // Performance radar — always from paper (model comparison doesn't change)
    perfChart = _mkChart('ch-perf', {
        type: 'radar',
        data: {
            labels: ['mAP@0.5','F1 Score','Ordinal Acc','Speed','MAOE'],
            datasets: [
                {data:[89,92,91,78,91], borderColor:'#3a74e0', backgroundColor:'#3a74e022', pointBackgroundColor:'#3a74e0'},
                {data:[92,99,85,66,85], borderColor:'#6b7a90', backgroundColor:'#6b7a9022', pointBackgroundColor:'#6b7a90'},
                {data:[82,91,85,100,85], borderColor:'#22a2b8', backgroundColor:'#22a2b822', pointBackgroundColor:'#22a2b8'}
            ]
        },
        options: { responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
            scales:{r:{ticks:{display:false}, grid:{color:'#ccc'}, pointLabels:{color:'#666',font:{size:10}}, min:0, max:100}}
        }
    });

    ordChart = _mkChart('ch-ord', {
        type: 'bar',
        data: {
            labels: ['RT-DETR-L + Ordinal','YOLO11x','YOLO11n'],
            datasets: [{ data:[91.15,85.20,84.79], backgroundColor:['#3a74e0','#6b7a90','#22a2b8'] }]
        },
        options: { responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
            scales:{ x:{ticks:{color:'#888',font:{size:10}}}, y:{ticks:{color:'#888'}, min:78, max:95} }
        }
    });

}

function initResearchPage() {
  const DS_ORDER = ['DS0','DS1','DS2','DS3','DS4'];
  const DS_CLR   = ['#4a9e6b','#e6b800','#e8883a','#d44e2a','#8b1a1a'];

  // Safe destroy+recreate — covers all current canvas IDs to prevent "already in use" error
  const RS_CHART_IDS = [
    'rs-ch-split','rs-ch-balance','rs-ch-geo-train','rs-ch-geo-valid',
    'rs-ch-geo-test','rs-ch-perf','rs-ch-ord',
  ];
  RS_CHART_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el && el._chart) { el._chart.destroy(); el._chart = null; }
  });

  function makeChart(id, cfg) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el._chart) { el._chart.destroy(); el._chart = null; }
    el._chart = new Chart(el, cfg);
    return el._chart;
  }

  const GEO_OPTS = {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { position: 'bottom', labels: { boxWidth: 9, font: { size: 9 } } } },
    scales: {
      x: { stacked: true, ticks: { color: '#888', font: { size: 8 }, maxRotation: 30 } },
      y: { stacked: true, ticks: { color: '#888' }, beginAtZero: true },
    },
  };

  // ── Inline bar-row stats for the 3 merged distribution cards ───────────────
  function renderInlineStats(elId, splitData) {
    const el = document.getElementById(elId);
    if (!el) return;
    const total = splitData.n_buildings;
    const rows = DS_ORDER.map((ds, i) => {
      const n   = splitData.ds_counts[ds] || 0;
      const pct = total > 0 ? n / total * 100 : 0;
      return `<div style="display:flex;align-items:center;gap:9px;font-size:12px;margin-bottom:8px;">
        <span style="width:10px;height:10px;border-radius:3px;background:${DS_CLR[i]};flex-shrink:0;display:inline-block;"></span>
        <span style="width:30px;color:var(--color-text-secondary);font-weight:600;">${ds}</span>
        <div style="flex:1;height:10px;background:var(--color-border-tertiary);border-radius:5px;overflow:hidden;">
          <div style="height:100%;width:${Math.round(pct)}%;background:${DS_CLR[i]};border-radius:5px;transition:width .4s;"></div>
        </div>
        <span style="color:var(--color-text-secondary);min-width:90px;text-align:right;">${n.toLocaleString()} (${pct.toFixed(1)}%)</span>
      </div>`;
    });
    el.innerHTML = `<div style="display:flex;flex-direction:column;">${rows.join('')}</div>`;
  }

  renderInlineStats('rs-train-inline', TN_DATASET_STATS.train);
  renderInlineStats('rs-valid-inline', TN_DATASET_STATS.valid);
  renderInlineStats('rs-test-inline',  TN_DATASET_STATS.test);

  // ── Split doughnut ─────────────────────────────────────────────────────────
  makeChart('rs-ch-split', {
    type: 'doughnut',
    data: {
      labels: ['Train  2,333 img / 6,184 bldg', 'Valid  499 img / 1,342 bldg', 'Test  501 img / 1,364 bldg'],
      datasets: [{ data: [2333, 499, 501], backgroundColor: ['#3a74e0','#6b7a90','#22a2b8'], borderWidth: 1 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 9 } } } },
    },
  });

  // ── Balance chart (all 3 splits) ───────────────────────────────────────────
  const trainCounts = DS_ORDER.map(ds => TN_DATASET_STATS.train.ds_counts[ds] || 0);
  const validCounts = DS_ORDER.map(ds => TN_DATASET_STATS.valid.ds_counts[ds] || 0);
  const testCounts  = DS_ORDER.map(ds => TN_DATASET_STATS.test.ds_counts[ds]  || 0);
  makeChart('rs-ch-balance', {
    type: 'bar',
    data: {
      labels: DS_ORDER,
      datasets: [
        { label: 'Train', data: trainCounts, backgroundColor: '#3a74e0', borderRadius: 3 },
        { label: 'Valid', data: validCounts, backgroundColor: '#6b7a90', borderRadius: 3 },
        { label: 'Test',  data: testCounts,  backgroundColor: '#22a2b8', borderRadius: 3 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: 'top', labels: { boxWidth: 10, font: { size: 10 } } } },
      scales: { x: { ticks: { color: '#888' } }, y: { ticks: { color: '#888' }, beginAtZero: true } },
    },
  });

  // ── Geographic charts — one per split ──────────────────────────────────────
  function makeGeoChart(id, splitKey) {
    const locDs  = TN_DATASET_STATS[splitKey].loc_ds;
    const locs   = Object.keys(locDs).filter(l => Object.values(locDs[l]).some(v => v > 0));
    makeChart(id, {
      type: 'bar',
      data: {
        labels: locs.map(l => l.split(',')[0]),
        datasets: DS_ORDER.map((ds, i) => ({
          label: ds, data: locs.map(l => locDs[l][ds] || 0),
          backgroundColor: DS_CLR[i], stack: 'geo',
        })),
      },
      options: GEO_OPTS,
    });
  }
  makeGeoChart('rs-ch-geo-train', 'train');
  makeGeoChart('rs-ch-geo-valid', 'valid');
  makeGeoChart('rs-ch-geo-test',  'test');

  // ── Model benchmark charts ─────────────────────────────────────────────────
  makeChart('rs-ch-perf', {
    type: 'radar',
    data: {
      labels: ['mAP@0.5','F1 Score','Ordinal Acc','Speed','MAOE'],
      datasets: [
        { label: 'RT-DETR-L+Ord', data:[89,92,91,78,91], borderColor:'#3a74e0', backgroundColor:'#3a74e022', pointBackgroundColor:'#3a74e0' },
        { label: 'YOLO11x',       data:[92,99,85,66,85], borderColor:'#6b7a90', backgroundColor:'#6b7a9022', pointBackgroundColor:'#6b7a90' },
        { label: 'YOLO11n',       data:[82,91,85,100,85],borderColor:'#22a2b8', backgroundColor:'#22a2b822', pointBackgroundColor:'#22a2b8' },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { r: { ticks:{ display:false }, grid:{ color:'#ccc' }, pointLabels:{ color:'#666', font:{size:10} }, min:0, max:100 } },
    },
  });

  makeChart('rs-ch-ord', {
    type: 'bar',
    data: {
      labels: ['RT-DETR-L + Ordinal','YOLO11x','YOLO11n'],
      datasets: [{ data: [91.15, 85.20, 84.79], backgroundColor: ['#3a74e0','#6b7a90','#22a2b8'], borderRadius: 4 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { ticks: { color:'#888', font:{size:10} } }, y: { ticks:{ color:'#888' }, min: 78, max: 95 } },
    },
  });
}

function toggleResearchSection(id, show) {
  const el = document.getElementById(id);
  if (el) el.style.display = show ? '' : 'none';
}

function showDashPrintModal() {
  document.getElementById('dash-print-modal').classList.remove('hidden');
}

function togglePrintItem(id, include) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle('print-hide', !include);
}

function executeDashPrint() {
  // Apply per-card visibility from checkboxes
  document.querySelectorAll('#print-checklist input[type="checkbox"]').forEach(cb => {
    const el = document.getElementById(cb.dataset.target);
    if (el) el.classList.toggle('print-hide', !cb.checked);
  });
  document.getElementById('dash-print-modal').classList.add('hidden');
  document.body.classList.add('print-dashboard');
  setTimeout(() => {
    window.print();
    // Restore after the print dialog closes
    setTimeout(() => {
      document.body.classList.remove('print-dashboard');
      document.querySelectorAll('.print-hide').forEach(el => el.classList.remove('print-hide'));
    }, 800);
  }, 150);
}

/* ═══════════════════════════════════════════════════════════
   GPS TRACK REPLAY — Phase 1
   ═══════════════════════════════════════════════════════════ */

const RP = {
  frames: [],        // [{file, name, lat, lon, hasGps, detections, annotatedB64, ts}]
  currentIdx: -1,
  playing: false,
  intervalId: null,
  intervalMs: 1000,
  map: null,
  trackLine: null,
  trackSegments: [],
  arrowMarkers: [],
  markers: [],
  currentMarker: null,
  mapInited: false,
  cancelled: false,
  gpsTrack: [],
  pinIndex: new Map(),
  clusterGroup: null,
  hullLayer: null,
  legendControl: null,
};

// ── Map init (lazy, called when tab first opened) ──────────
// ── Basemap ─────────────────────────────────────────────────
// Standard map: OpenFreeMap vector tiles (no API key) drawn through the MapLibre–Leaflet bridge.
// Fallback when WebGL is unavailable: Esri raster street / dark-gray canvas (also keyless).
// (CARTO raster basemaps now require an API key and return watermarked tiles without one.)
const RP_BASEMAP = {
  styleLight: 'https://tiles.openfreemap.org/styles/liberty',
  rasterLight: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
  rasterDark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  attribution: '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank">OSM</a>',
};
function rpIsDark() { return document.documentElement.dataset.theme === 'dark'; }
function rpHasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (_) { return false; }
}
// Dark map: recolor the detailed light style instead of using a near-black one.
// Land/water/parks invert their lightness; roads stay lighter than land; labels become light on dark halos.
function rpParseColor(c) {
  if (typeof c !== 'string') return null;
  let m, r, g, b, a = 1;
  if ((m = /^#([0-9a-f]{3,8})$/i.exec(c))) {
    let h = m[1]; if (h.length <= 4) h = h.split('').map((x) => x + x).join('');
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else if ((m = /^rgba?\(([^)]+)\)$/i.exec(c))) {
    [r, g, b, a = 1] = m[1].split(',').map((x) => parseFloat(x));
  } else if ((m = /^hsla?\(([^)]+)\)$/i.exec(c))) {
    const [h, sP, lP, aa = 1] = m[1].split(',').map((x) => parseFloat(x));
    return { h, s: sP / 100, l: lP / 100, a: aa };
  } else return null;
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l, a };
}
function rpDarkColor(c, role) {
  const p = rpParseColor(c); if (!p) return c;
  let l, s = p.s * 0.28;
  if (role === 'road') { l = 0.25 + p.l * 0.13; s = Math.min(p.s, 0.06); }
  else if (role === 'casing') l = 0.13;
  else if (role === 'text') l = 0.62 + (1 - p.l) * 0.25;
  else if (role === 'halo') { l = 0.1; s = 0.05; }
  else if (role === 'water') { l = 0.14 + (1 - p.l) * 0.22; s = Math.min(0.4, p.s); }
  else if (p.h > 70 && p.h < 170 && p.s > 0.15) { l = 0.14 + (1 - p.l) * 0.25; s = 0.18; } // parks, woods
  else l = 0.115 + (1 - p.l) * 0.62;
  return `hsla(${p.h.toFixed(0)},${(s * 100).toFixed(0)}%,${(Math.min(0.92, l) * 100).toFixed(0)}%,${p.a})`;
}
function rpDarkenValue(v, role) {
  if (typeof v === 'string') return rpDarkColor(v, role);
  if (Array.isArray(v)) return v.map((x) => rpDarkenValue(x, role));
  if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = rpDarkenValue(v[k], role); return o; }
  return v;
}
function rpDarkStyle(style) {
  const out = JSON.parse(JSON.stringify(style));
  out.layers.forEach((layer) => {
    const id = layer.id || '';
    const paint = layer.paint || {};
    const isRoad = layer.type === 'line' && /road|highway|bridge|tunnel|street|path|rail|aeroway/.test(id);
    const isWater = /water|ocean|river|lake|sea/.test(id);
    for (const key of Object.keys(paint)) {
      if (!/color/.test(key)) continue;
      const role = key === 'text-halo-color' || key === 'icon-halo-color' ? 'halo'
        : key === 'text-color' || key === 'icon-color' ? 'text'
        : isRoad ? (/casing/.test(id) ? 'casing' : 'road')
        : isWater ? 'water' : 'area';
      paint[key] = rpDarkenValue(paint[key], role);
    }
    if (layer.type === 'raster') paint['raster-opacity'] = 0.25;
    if (layer.type === 'fill-extrusion') paint['fill-extrusion-opacity'] = 0.5;
  });
  return out;
}
function rpMakeBasemap() {
  if (typeof L.maplibreGL === 'function' && typeof maplibregl !== 'undefined' && rpHasWebGL()) {
    const layer = L.maplibreGL({ style: RP_BASEMAP.styleLight, attribution: RP_BASEMAP.attribution });
    layer._toralVector = true;
    layer.once?.('add', () => setTimeout(rpApplyBasemapTheme, 0));
    return layer;
  }
  return L.tileLayer(rpIsDark() ? RP_BASEMAP.rasterDark : RP_BASEMAP.rasterLight, { attribution: '© Esri', maxZoom: 19 });
}
function rpApplyBasemapTheme() {
  const layer = RP.tileLayers?.street;
  if (!layer) return;
  if (layer._toralVector) {
    const gl = layer.getMaplibreMap?.(); if (!gl) return;
    const dark = rpIsDark();
    if (layer._toralDark === dark) return;
    layer._toralDark = dark;
    gl.setStyle(RP_BASEMAP.styleLight, dark ? { transformStyle: (_prev, next) => rpDarkStyle(next) } : undefined);
  } else {
    layer.setUrl?.(rpIsDark() ? RP_BASEMAP.rasterDark : RP_BASEMAP.rasterLight);
  }
}
function rpOverlayPadding() {
  const view = document.getElementById('v-replay');
  const panel = document.getElementById('map-panel');
  if (!view || !panel || view.classList.contains('panel-hidden')) return { paddingTopLeft: [40, 40], paddingBottomRight: [72, 80] };
  const r = panel.getBoundingClientRect(), v = view.getBoundingClientRect();
  if (window.innerWidth <= 700) return { paddingTopLeft: [24, 24], paddingBottomRight: [64, Math.round(v.bottom - r.top) + 72] };
  return { paddingTopLeft: [Math.round(r.right - v.left) + 32, 32], paddingBottomRight: [72, 88] };
}
function initReplayMap() {
  if (RP.mapInited) return;
  RP.map = L.map('replay-map', { zoomControl: false, maxZoom: 20 }).setView([37, -95], 4);
  // Frame content in the part of the map that is not covered by the floating panel / bottom sheet,
  // the control column and the replay transport.
  const _fitBounds = RP.map.fitBounds.bind(RP.map);
  RP.map.fitBounds = (bounds, opts = {}) => _fitBounds(bounds, { ...opts, ...rpOverlayPadding() });
  L.control.zoom({ position: 'bottomright' }).addTo(RP.map);

  RP.tileLayers = {
    street: rpMakeBasemap(),
    satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: '© Esri, Maxar, Earthstar Geographics',
      maxZoom: 20,
    }),
    hybrid: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: '© Esri, Maxar, Earthstar Geographics',
      maxZoom: 20,
    }),
  };
  RP._hybridLabels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20, pane: 'shadowPane', attribution: '© Esri',
  });

  RP.tileLayers.street.addTo(RP.map);
  RP.activeTile = 'street';

  L.control.scale({ imperial: true, metric: true, position: 'bottomright' }).addTo(RP.map);

  // Marker cluster group with DS-colored cluster badges
  RP.clusterGroup = L.markerClusterGroup({
    maxClusterRadius: 50,
    showCoverageOnHover: false,
    iconCreateFunction(cluster) {
      const dsOrder = ['DS4','DS3','DS2','DS1','DS0'];
      const worst = dsOrder.find(ds => cluster.getAllChildMarkers().some(m => m.options._ds === ds)) || 'DS0';
      const color = DSC[worst] || '#4a9e6b';
      return L.divIcon({
        html: `<div class="rp-cluster-badge" style="background:${color};">${cluster.getChildCount()}</div>`,
        className: '',
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      });
    },
  });
  RP.clusterGroup.addTo(RP.map);

  // Legend control (bottom-left)
  rpAddLegend();

  RP.map.on('mousemove', (e) => {
    const el = document.getElementById('rp-coords-text');
    if (el) el.textContent = `${e.latlng.lat.toFixed(5)},  ${e.latlng.lng.toFixed(5)}`;
  });
  RP.map.on('mouseout', () => {
    const el = document.getElementById('rp-coords-text');
    if (el) el.textContent = 'Move cursor over map';
  });
  // Close any open pickers when clicking the map
  RP.map.on('click', rpClosePickers);

  RP.mapInited = true;
}

// ── Switch tile layer ──────────────────────────────────────
function rpSetTileLayer(mode) {
  if (!RP.map || !RP.tileLayers) return;
  if (RP.activeTile === mode) { rpClosePickers(); return; }
  RP.tileLayers[RP.activeTile]?.remove();
  RP._hybridLabels?.remove();
  RP.tileLayers[mode].addTo(RP.map);
  if (mode === 'hybrid') RP._hybridLabels.addTo(RP.map);
  RP.activeTile = mode;
  // Update layer option active state
  ['street','satellite','hybrid'].forEach(m => {
    const keyMap = { street: 'rp-lo-street', satellite: 'rp-lo-satellite', hybrid: 'rp-lo-hybrid' };
    document.getElementById(keyMap[m])?.classList.toggle('active', m === mode);
  });
  // Swap icon on the layer picker button
  const iconMap = { street: 'rp-layer-icon-std', satellite: 'rp-layer-icon-sat', hybrid: 'rp-layer-icon-hyb' };
  ['rp-layer-icon-std','rp-layer-icon-sat','rp-layer-icon-hyb'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = (id === iconMap[mode]) ? 'block' : 'none';
  });
  rpClosePickers();
}

function rpToggleLayerPicker(e) {
  e?.stopPropagation();
  const p = document.getElementById('rp-layer-picker');
  if (!p) return;
  const wasHidden = p.classList.contains('hidden');
  rpClosePickers();
  if (wasHidden) p.classList.remove('hidden');
}

function rpToggleExportMenu(e) {
  e?.stopPropagation();
  const m = document.getElementById('rp-export-menu');
  if (!m) return;
  const wasHidden = m.classList.contains('hidden');
  rpClosePickers();
  if (wasHidden) m.classList.remove('hidden');
}

function rpToggleNearbyMenu(e) {
  e?.stopPropagation();
  const m = document.getElementById('rp-nearby-menu');
  if (!m) return;
  const wasHidden = m.classList.contains('hidden');
  rpClosePickers();
  if (wasHidden) { m.classList.remove('hidden'); rpUpdateNearbyCenterBar(); }
}

function rpClosePickers() {
  ['rp-layer-picker','rp-export-menu','rp-nearby-menu','rp-dsf-pop'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });
}

// ── Multi-level DS damage filter ───────────────────────────
RP.critFilter = false; // kept for backwards compat (reset logic)
RP.dsHidden = new Set(); // set of hidden DS levels e.g. 'DS0','DS1'

function rpToggleDSFilterMenu(e) {
  e?.stopPropagation();
  const pop = document.getElementById('rp-dsf-pop');
  if (!pop) return;
  const wasHidden = pop.classList.contains('hidden');
  rpClosePickers();
  if (wasHidden) pop.classList.remove('hidden');
}

function rpToggleDSLevel(ds) {
  if (RP.dsHidden.has(ds)) RP.dsHidden.delete(ds);
  else RP.dsHidden.add(ds);
  const chk = document.getElementById(`rp-dsf-${ds}`);
  if (chk) chk.classList.toggle('on', !RP.dsHidden.has(ds));
  rpApplyDSFilter();
}

function rpSetDSPreset(preset) {
  if (preset === 'all') {
    RP.dsHidden.clear();
  } else if (preset === 'crit') {
    RP.dsHidden = new Set(['DS0','DS1','DS2']);
  }
  ['DS0','DS1','DS2','DS3','DS4'].forEach(ds => {
    const chk = document.getElementById(`rp-dsf-${ds}`);
    if (chk) chk.classList.toggle('on', !RP.dsHidden.has(ds));
  });
  rpApplyDSFilter();
}

function rpApplyDSFilter() {
  if (!RP.map) return;
  const btn = document.getElementById('rp-dsf-btn');
  if (btn) btn.classList.toggle('active', RP.dsHidden.size > 0);
  RP.pinIndex.forEach(({ marker }, key) => {
    const ds = key.split(':')[0];
    const hidden = RP.dsHidden.has(ds);
    if (hidden) {
      if (RP.clusterGroup) RP.clusterGroup.removeLayer(marker);
      else marker.remove();
    } else {
      if (RP.clusterGroup) RP.clusterGroup.addLayer(marker);
      else marker.addTo(RP.map);
    }
  });
}

// ── GeoJSON export ─────────────────────────────────────────
function rpExportGeoJSON() {
  if (!RP.frames.length) {
    alert('No survey frames are available to export yet.');
    return;
  }
  if (!confirm('Export the current survey as GeoJSON?')) return;
  const features = [];
  // GPS track with severity
  const gpsFrames = RP.frames.filter(f => f.hasGps);
  if (gpsFrames.length) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: gpsFrames.map(f => [f.lon, f.lat]) },
      properties: { type: 'gps_track', points: gpsFrames.length, survey_date: new Date().toISOString().slice(0,10) },
    });
  }
  // Detection pins with confidence and timestamp
  RP.frames.forEach(f => {
    if (!f.hasGps || !f.detections?.length) return;
    const worstDS = rpWorstDS(f.detections);
    if (!worstDS) return;
    const maxConf = Math.max(...f.detections.map(d => d.conf || 0));
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [f.lon, f.lat] },
      properties: {
        name: f.name,
        worst_ds: worstDS,
        detections: f.detections.map(d => ({ ds: d.ds, confidence: parseFloat((d.conf || 0).toFixed(3)) })),
        max_confidence: parseFloat(maxConf.toFixed(3)),
        timestamp: f.ts ? new Date(f.ts).toISOString() : null,
        lat: parseFloat(f.lat.toFixed(6)),
        lon: parseFloat(f.lon.toFixed(6)),
      },
    });
  });
  const geojson = { type: 'FeatureCollection', features, metadata: { generator: 'TORAL', date: new Date().toISOString() } };
  rpDownload(JSON.stringify(geojson, null, 2), `toral_survey_${new Date().toISOString().slice(0,10)}.geojson`, 'application/json');
}

// ── KML export ─────────────────────────────────────────────
function rpExportKML() {
  if (!RP.frames.length) {
    alert('No survey frames are available to export yet.');
    return;
  }
  if (!confirm('Export the current survey as KML for Google Earth?')) return;
  const dsLabel = { DS0:'No Damage', DS1:'Minor', DS2:'Moderate', DS3:'Major', DS4:'Destroyed' };
  const dsKmlColor = { DS0:'ff4a9e6b', DS1:'ff00b8e6', DS2:'ff3a88e8', DS3:'ff2a4ed4', DS4:'ff1a1a8b' };
  let placemarks = '';
  RP.frames.forEach(f => {
    if (!f.hasGps) return;
    const worstDS = rpWorstDS(f.detections);
    if (!worstDS) return;
    const conf = f.detections.length ? Math.max(...f.detections.map(d => d.conf||0)) : 0;
    placemarks += `  <Placemark>
    <name>${f.name || ''}</name>
    <description><![CDATA[${worstDS} — ${dsLabel[worstDS]}<br>Confidence: ${(conf*100).toFixed(1)}%${f.ts ? `<br>${new Date(f.ts).toLocaleString()}` : ''}]]></description>
    <Style><IconStyle><color>${dsKmlColor[worstDS]}</color><scale>0.7</scale></IconStyle></Style>
    <Point><coordinates>${f.lon.toFixed(6)},${f.lat.toFixed(6)},0</coordinates></Point>
  </Placemark>\n`;
  });
  const gpsFrames = RP.frames.filter(f => f.hasGps);
  const trackCoords = gpsFrames.map(f => `${f.lon.toFixed(6)},${f.lat.toFixed(6)},0`).join(' ');
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>TORAL Survey ${new Date().toISOString().slice(0,10)}</name>
${placemarks}  <Placemark>
    <name>GPS Track</name>
    <LineString><tessellate>1</tessellate><coordinates>${trackCoords}</coordinates></LineString>
  </Placemark>
</Document>
</kml>`;
  rpDownload(kml, `toral_survey_${new Date().toISOString().slice(0,10)}.kml`, 'application/vnd.google-earth.kml+xml');
}

function rpDownload(content, filename, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function rpFilterIsCriticalOnly() {
  return ['DS0','DS1','DS2'].every(ds => RP.dsHidden.has(ds)) && !RP.dsHidden.has('DS3') && !RP.dsHidden.has('DS4');
}

// ── Folder drag-drop ───────────────────────────────────────
function rpOnDrop(e) {
  e.preventDefault();
  e.currentTarget.style.borderColor = '';
  const files = e.dataTransfer.files;
  if (files.length) rpLoadFolder(files);
}

// ── Cancel in-progress processing ─────────────────────────
function rpCancel() {
  RP.cancelled = true;
  resetReplay();
}

function rpSetResetEnabled(enabled) {
  const btn = document.getElementById('rp-reset-btn');
  if (!btn) return;
  btn.disabled = !enabled;
  btn.style.opacity = enabled ? '1' : '0.45';
}

function rpClearDisplay() {
  const imgEl = document.getElementById('rp-frame-el');
  const ph = document.getElementById('rp-frame-ph');
  if (imgEl) {
    imgEl.src = '';
    imgEl.style.display = 'none';
  }
  if (ph) ph.style.display = '';
  document.getElementById('rp-det-summary').textContent = 'No detections yet';
  document.getElementById('rp-frame-badge').textContent = '—';
  document.getElementById('rp-counter').textContent = '0 / 0';
  document.getElementById('rp-scrubber').value = 0;
  document.getElementById('rp-scrubber').max = 0;
}

async function rpParseGpsTrackFiles(files) {
  for (const file of files) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.gpx')) {
      const text = await file.text();
      const points = rpParseGpx(text);
      if (points.length) return points;
    }
    if (name.endsWith('.geojson') || name.endsWith('.json')) {
      const text = await file.text();
      const points = rpParseGeoJson(text);
      if (points.length) return points;
    }
  }
  return [];
}

function rpParseGpx(text) {
  try {
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    const pts = Array.from(xml.getElementsByTagNameNS('*', 'trkpt')).map((pt) => {
      const lat = parseFloat(pt.getAttribute('lat'));
      const lon = parseFloat(pt.getAttribute('lon'));
      const timeEl = pt.getElementsByTagNameNS('*', 'time')[0];
      const ts = timeEl ? new Date(timeEl.textContent).getTime() : NaN;
      return Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(ts) ? { lat, lon, ts } : null;
    }).filter(Boolean);
    if (!pts.length) return [];
    const t0 = pts[0].ts;
    return pts.map((pt) => ({ ...pt, relSec: (pt.ts - t0) / 1000 }));
  } catch (_) {
    return [];
  }
}

function rpParseGeoJson(text) {
  try {
    const data = JSON.parse(text);
    const coords = data?.features?.[0]?.geometry?.coordinates || data?.geometry?.coordinates || [];
    if (!Array.isArray(coords) || !coords.length) return [];
    return coords.map((coord, idx) => {
      const [lon, lat, , tsRaw] = coord;
      const ts = typeof tsRaw === 'string' ? new Date(tsRaw).getTime() : NaN;
      return Number.isFinite(lat) && Number.isFinite(lon)
        ? { lat, lon, ts, relSec: Number.isFinite(ts) && idx === 0 ? 0 : idx }
        : null;
    }).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function rpLookupGpsPointAtTime(seconds) {
  if (!RP.gpsTrack.length) return null;
  let best = RP.gpsTrack[0];
  let bestDelta = Math.abs((best.relSec ?? 0) - seconds);
  for (const pt of RP.gpsTrack) {
    const delta = Math.abs((pt.relSec ?? 0) - seconds);
    if (delta < bestDelta) {
      best = pt;
      bestDelta = delta;
    }
  }
  return best;
}

function rpMakePinIcon(color, current = false, ds = null) {
  // Map-style dots: severity color, white rim, a halo ring for DS3–DS4; the current frame is the accent dot.
  if (current) {
    return L.divIcon({ className: '', html: '<div class="toral-pin current"><div class="toral-pin-dot"></div></div>',
      iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -14] });
  }
  const crit = ds === 'DS3' || ds === 'DS4';
  return L.divIcon({ className: '',
    html: `<div class="toral-pin${crit ? ' crit' : ''}" style="--pin:${color}"><div class="toral-pin-dot"></div></div>`,
    iconSize: [18, 18], iconAnchor: [9, 9], popupAnchor: [0, -10] });
}

// ── Truncate filename for popup display ──────────────────
function rpTruncateName(name, maxLen = 26) {
  if (!name || name.length <= maxLen) return name;
  const dotIdx = name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? name.slice(dotIdx) : '';
  const base = dotIdx >= 0 ? name.slice(0, dotIdx) : name;
  const keep = Math.max(4, maxLen - ext.length - 1);
  return base.slice(0, keep) + '…' + ext;
}

function rpDetectionKey(lat, lon, ds) {
  return `${ds}:${lat.toFixed(4)}:${lon.toFixed(4)}`;
}

function rpUpsertDetectionPin(lat, lon, ds, popupHtml) {
  if (!RP.map) return;
  const key = rpDetectionKey(lat, lon, ds);
  const existing = RP.pinIndex.get(key);
  if (existing) {
    existing.count += 1;
    existing.marker.bindPopup(`${popupHtml}<div style="margin-top:5px;padding-top:5px;border-top:0.5px solid #e5e8ec;font-size:10px;color:#888;display:flex;align-items:center;gap:4px;"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" style="width:10px;height:10px;flex-shrink:0;"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/></svg>Found across <strong style="color:#555;">${existing.count}</strong> survey frames at this location</div>`, { maxWidth: 240 });
    return;
  }
  const isCritical = ds === 'DS3' || ds === 'DS4';
  const marker = L.marker([lat, lon], {
    icon: rpMakePinIcon(DSC[ds] || '#6b7280', false, ds),
    keyboard: false,
    _ds: ds,
  });
  if (!RP.dsHidden.has(ds)) {
    if (RP.clusterGroup) RP.clusterGroup.addLayer(marker);
    else marker.addTo(RP.map);
  }
  marker.bindPopup(popupHtml, { maxWidth: 220 });
  RP.markers.push(marker);
  RP.pinIndex.set(key, { marker, count: 1 });
}

// ── Survey settings helpers ────────────────────────────────
function svSyncModel() {
  return getSurveyModelKey();
}

function svGetSettings() {
  const modelIdMap = { toral: 'toral', rtdetr: 'rtdetr-ord', yolo11x: 'yolo11x', yolo11n: 'yolo11n' };
  const svModelEl = document.getElementById('sv-model');
  const modelId = svModelEl ? svModelEl.value : (modelIdMap[S.model] || 'rtdetr-ord');
  const conf = parseFloat(document.getElementById('sv-conf')?.value || '0.25');
  const iou  = parseFloat(document.getElementById('sv-iou')?.value  || '0.50');
  const agnosticNms = document.getElementById('sv-anms')?.classList.contains('on') ? 'true' : 'false';
  return { modelId, conf, iou, agnosticNms };
}

// ── SSE video streaming state ──────────────────────────────
const RV = {
  reader: null,       // ReadableStreamDefaultReader
  storedFrames: [],   // [{annotatedB64, detections}] for replay after stream ends
  peakDetections: 0,  // max detections seen in any single frame
  criticalFrames: 0,  // frames that had at least one DS3/DS4
  gpsFrames: 0,       // frames that resolved to GPS points
  frameCount: 0,
  replayIdx: -1,
  replayInterval: null,
};

// ── Start SSE video stream — model(video, stream=True) ─────
async function rpStartVideoMode(videoFile) {
  const apiUrl = document.getElementById('api-url').value.trim();
  const { modelId, conf, iou, agnosticNms } = svGetSettings();
  rpClearDisplay();

  // Show survey page wrapper
  document.getElementById('rp-upload-zone').style.display = 'none';
  document.getElementById('rp-survey-page').style.display = 'block';
  // Show pipeline detail rows during streaming
  rpSetStage('upload');
  document.getElementById('rp-prog-detail').style.display = '';
  document.getElementById('rp-prog-bar-wrap').style.display = '';
  document.getElementById('rp-prog-msg').textContent = 'Running detection inference…';
  document.getElementById('rp-prog-frames').textContent = '0 frames processed';
  document.getElementById('rp-prog-frames').classList.remove('hidden');
  document.getElementById('rp-prog-pct').textContent = '';
  document.getElementById('rp-prog-bar').style.width = '0%';
  rpSetStage('infer');
  document.getElementById('rp-stats-row').style.display = 'grid';
  document.getElementById('rp-split').style.display = 'grid';
  document.getElementById('rp-playbar').style.display = 'flex';
  document.getElementById('rp-reset-btn').style.display = 'inline-flex';
  rpSetResetEnabled(false);
  document.getElementById('rps-frames').textContent = '0';
  document.getElementById('rps-bldg').textContent = '0';
  document.getElementById('rps-crit').textContent = '0';
  document.getElementById('rps-gps').textContent = 'N/A';
  document.getElementById('rps-bldg-lbl').textContent = 'Max/Frame';
  document.getElementById('rps-crit-lbl').textContent = 'Critical Frames';
  document.getElementById('rp-map-badge').textContent = RP.gpsTrack.length ? 'Sidecar GPS ready' : 'No GPS in video';
  document.getElementById('rp-gps-warn').style.display = RP.gpsTrack.length ? 'none' : 'block';
  const playBtn = document.getElementById('rp-play-btn');
  playBtn.classList.add('playing', 'disabled');
  playBtn.setAttribute('title', 'Processing — wait for completion before replay');
  document.getElementById('rp-counter').textContent = 'Processing...';
  document.getElementById('rp-speed').style.display = 'none';
  _refreshDeviceBadges();
  RP.playing = true;
  RP.isVideoMode = true;
  RV.storedFrames = [];
  RV.peakDetections = 0;
  RV.criticalFrames = 0;
  RV.gpsFrames = 0;
  RV.frameCount = 0;
  RV.replayIdx = -1;
  RP.pinIndex = new Map();
  if (RP.clusterGroup) RP.clusterGroup.clearLayers();
  RP.markers.forEach(m => m.remove()); RP.markers = [];
  RP.trackSegments.forEach(s => s.remove()); RP.trackSegments = [];
  RP.arrowMarkers.forEach(a => a.remove()); RP.arrowMarkers = [];
  if (RP.hullLayer) { RP.hullLayer.remove(); RP.hullLayer = null; }
  if (RP.map) setTimeout(() => RP.map.invalidateSize(), 100);
  if (RP.map && RP.gpsTrack.length) {
    if (RP.trackLine) { RP.trackLine.remove(); RP.trackLine = null; }
    if (RP.currentMarker) { RP.currentMarker.remove(); RP.currentMarker = null; }
    const gpsFramesForTrack = RP.gpsTrack.map(pt => ({ lat: pt.lat, lon: pt.lon, detections: [] }));
    rpBuildSeverityTrack(gpsFramesForTrack);
    const latlngs = RP.gpsTrack.map(pt => [pt.lat, pt.lon]);
    RP.currentMarker = L.marker(latlngs[0], {
      icon: rpMakePinIcon('#e8c84a', true),
      keyboard: false,
    }).addTo(RP.map);
    RP.map.fitBounds(L.latLngBounds(latlngs), { padding: [30, 30] });
    document.getElementById('rp-map-badge').textContent = `${RP.gpsTrack.length} GPS points`;
  }

  if (!apiUrl) {
    // Simulation mode: cycle mock frames
    rpSimulateVideoStream();
    return;
  }

  try {
    const form = new FormData();
    form.append('file', videoFile);
    const url = `${apiUrl}/predict/video-stream?model_id=${modelId}&conf=${conf}&iou=${iou}&agnostic_nms=${agnosticNms}`;
    const resp = await fetch(url, { method: 'POST', body: form });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    RV.reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (!RP.cancelled) {
      const { done, value } = await RV.reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      // SSE events are delimited by \n\n
      const parts = buffer.split('\n\n');
      buffer = parts.pop(); // keep incomplete chunk

      for (const part of parts) {
        if (!part.startsWith('data: ')) continue;
        let data;
        try { data = JSON.parse(part.slice(6)); } catch (_) { continue; }

        if (data.error) {
          console.error('Stream error:', data.error);
          rpStreamComplete();
          return;
        }
        if (data.done) {
          document.getElementById('rp-counter').textContent =
            `${data.total_frames} frames processed`;
          rpStreamComplete(true);
          return;
        }
        rpRenderStreamFrame(data);
      }
    }
  } catch (e) {
    console.error('SSE stream failed:', e);
    rpStreamComplete();
  }
}

// ── Simulation fallback (no backend) ──────────────────────
function rpSimulateVideoStream() {
  const mockSet = MOCK[getSurveyModelKey()] || MOCK.yolo11n;
  let fi = 0;
  const simInterval = setInterval(() => {
    if (RP.cancelled || !RP.playing) { clearInterval(simInterval); rpStreamComplete(); return; }
    rpRenderStreamFrame({
      frame_idx: fi++,
      timestamp_sec: fi / 4,
      detections: mockSet.slice(0, Math.floor(Math.random() * 3) + 1).map(d => ({
        ds_id: d.ds, ds_color: d.c, confidence: d.conf
      })),
      annotated_image_b64: null,
    });
    if (fi >= 60) { clearInterval(simInterval); rpStreamComplete(true); }
  }, 250);
  RP._simInterval = simInterval;
}

// ── Render one SSE frame to the UI ─────────────────────────
// gpsPtOverride: optional {lat, lon} — used by live mode instead of sidecar lookup
function rpRenderStreamFrame(data, gpsPtOverride) {
  const imgEl = document.getElementById('rp-frame-el');
  const ph = document.getElementById('rp-frame-ph');

  const dets = (data.detections || []).map(d => ({
    ds: d.ds_id, conf: d.confidence, c: d.ds_color || DSC[d.ds_id] || '#888'
  })).filter(d => d.ds);

  const gpsPt = gpsPtOverride !== undefined
    ? gpsPtOverride
    : rpLookupGpsPointAtTime(data.timestamp_sec || 0);
  const worstDs = rpWorstDS(dets);
  // Store frame for replay
  RV.storedFrames.push({
    annotatedB64: data.annotated_image_b64 || null,
    originalB64:  data.original_image_b64  || null,
    detections: dets,
    lat: gpsPt?.lat ?? null,
    lon: gpsPt?.lon ?? null,
    hasGps: !!gpsPt,
    timestampSec: data.timestamp_sec || 0
  });

  if (data.annotated_image_b64) {
    imgEl.src = `data:image/jpeg;base64,${data.annotated_image_b64}`;
    imgEl.style.display = 'block';
    ph.style.display = 'none';
  }

  const frameNum = data.frame_idx + 1;
  document.getElementById('rp-frame-badge').textContent = `Frame ${frameNum}`;
  // During streaming max==value so pct would always be 100% — keep scrubber in live position
  // but don't call rpFillScrubber here; the fill is reset to 0 after stream completes
  document.getElementById('rp-scrubber').value = data.frame_idx;
  document.getElementById('rp-scrubber').max = data.frame_idx;

  // Stats: peak detections in any single frame, and frames with critical DS
  RV.peakDetections = Math.max(RV.peakDetections, dets.length);
  if (dets.some(d => d.ds === 'DS3' || d.ds === 'DS4')) RV.criticalFrames++;
  if (gpsPt) RV.gpsFrames++;
  RV.frameCount++;

  // Update pipeline progress during streaming
  const pf = document.getElementById('rp-prog-frames');
  if (pf) { pf.textContent = `${RV.frameCount} frame${RV.frameCount !== 1 ? 's' : ''} processed`; pf.classList.remove('hidden'); }
  document.getElementById('rp-prog-msg').textContent = `Detecting buildings — frame ${RV.frameCount}…`;
  // Animate bar to ~90% (no total known); fill proportional to frames seen
  const animPct = Math.min(90, RV.frameCount * 2);
  document.getElementById('rp-prog-bar').style.width = animPct + '%';

  document.getElementById('rps-frames').textContent = RV.frameCount;
  // Show peak (max in one frame) instead of cumulative to avoid inflating count
  document.getElementById('rps-bldg').textContent = RV.peakDetections;
  document.getElementById('rps-crit').textContent = RV.criticalFrames;
  document.getElementById('rps-gps').textContent = `${Math.round((RV.gpsFrames / Math.max(RV.frameCount, 1)) * 100)}%`;
  document.getElementById('rp-counter').textContent = `Frame ${RV.frameCount}`;

  rpShowDetSummary(dets);
  if (gpsPt && worstDs && RP.map) {
    const _fLbl = `Frame ${frameNum}`.replace(/'/g,"\\'");
    rpUpsertDetectionPin(gpsPt.lat, gpsPt.lon, worstDs, `
      <div style="font-size:12px;">
        <div style="font-weight:500;margin-bottom:4px;">Frame ${frameNum}</div>
        <div style="margin-bottom:4px;">${dets.map(d => `<span class="lp-ds" style="background:${d.c}22;color:${d.c}">${d.ds}</span>`).join(' ')}</div>
        <div style="font-size:10px;color:#888;">${gpsPt.lat.toFixed(5)}, ${gpsPt.lon.toFixed(5)}</div>
        <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">
          <button onclick="this.style.display='none';this.nextElementSibling.style.display='flex';" style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid #c5d4e8;background:#eef3f9;color:#1a3a5c;font-size:10.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;"><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' style='width:11px;height:11px;flex-shrink:0;'><path d='M3 12l18-9-9 18-2-7-7-2z'/></svg>Get Directions Here</button>
          <div style="display:none;gap:4px;"><button onclick="rpSetDirFrom(${gpsPt.lat},${gpsPt.lon},'${_fLbl}');rpOpenDirections();" style="flex:1;padding:5px 6px;border-radius:7px;border:1px solid #b8d4f4;background:#eef3f9;color:#1a3a5c;font-size:10px;font-weight:600;cursor:pointer;">⬤ From</button><button onclick="rpSetDirTo(${gpsPt.lat},${gpsPt.lon},'${_fLbl}');rpOpenDirections();" style="flex:1;padding:5px 6px;border-radius:7px;border:1px solid #f0b8b0;background:#fdf0ee;color:#8b1a1a;font-size:10px;font-weight:600;cursor:pointer;">⬤ To</button></div>
          <button onclick="rpOpenNearbyAt(${gpsPt.lat},${gpsPt.lon},'${_fLbl}',event);" style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid #c5e8c5;background:#eef8ee;color:#2a6a3a;font-size:10.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;"><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' style='width:11px;height:11px;flex-shrink:0;'><circle cx='11' cy='11' r='8'/><line x1='21' y1='21' x2='16.65' y2='16.65'/><line x1='11' y1='8' x2='11' y2='14'/><line x1='8' y1='11' x2='14' y2='11'/></svg>Find Nearby Here</button>
        </div>
      </div>
    `);
  }
  if (gpsPt && RP.currentMarker && RP.map) {
    RP.currentMarker.setLatLng([gpsPt.lat, gpsPt.lon]);
    document.getElementById('rp-map-badge').textContent = `${gpsPt.lat.toFixed(4)}, ${gpsPt.lon.toFixed(4)}`;
    RP.map.panTo([gpsPt.lat, gpsPt.lon], { animate: true, duration: 0.25 });
  }
}

function rpShowDetSummary(dets) {
  const det = document.getElementById('rp-det-summary');
  if (dets.length) {
    det.innerHTML = dets.map(d =>
      `<span class="ds" style="--dsc:${d.c};background:${d.c}22;color:${d.c};margin-right:4px;">${d.ds} ${Math.round((d.conf||0)*100)}%</span>`
    ).join('');
  } else {
    det.textContent = 'No buildings detected in this frame';
  }
}

// ── Called when stream finishes or is cancelled ────────────
function rpStreamComplete(enableReplay) {
  RP.playing = false;
  const playBtn = document.getElementById('rp-play-btn');
  playBtn.classList.remove('playing', 'disabled');
  playBtn.removeAttribute('title');

  if (enableReplay && RV.storedFrames.length) {
    // Show replay controls
    document.getElementById('rp-speed').style.display = '';
    rpSetResetEnabled(true);
    document.getElementById('rp-scrubber').max = RV.storedFrames.length - 1;
    document.getElementById('rp-scrubber').value = 0;
    rpFillScrubber(document.getElementById('rp-scrubber'));
    rpSetStage('ready');
    SR.imgs = RV.storedFrames.length; refreshContextUI();
    document.getElementById('rp-prog-msg').textContent = `Analysis complete — ${RV.storedFrames.length} frames ready`;
    document.getElementById('rp-prog-bar').style.width = '100%';
    setTimeout(() => { document.getElementById('rp-prog-detail').style.display = 'none'; document.getElementById('rp-prog-bar-wrap').style.display = 'none'; }, 1200);
    const fi2 = document.getElementById('rp-frame-input');
    if (fi2) { fi2.value = RV.storedFrames.length; fi2.max = RV.storedFrames.length; }
    document.getElementById('rp-counter').textContent = `/ ${RV.storedFrames.length}`;
    // Override scrubber to replay stored frames
    document.getElementById('rp-scrubber').oninput = (e) => {
      const idx = parseInt(e.target.value);
      const f = RV.storedFrames[idx];
      if (!f) return;
      const imgEl = document.getElementById('rp-frame-el');
      if (f.annotatedB64) { imgEl.src = `data:image/jpeg;base64,${f.annotatedB64}`; imgEl.style.display = 'block'; }
      document.getElementById('rp-frame-badge').textContent = `Frame ${idx + 1}`;
      document.getElementById('rp-counter').textContent = `/ ${RV.storedFrames.length}`;
      const fi3 = document.getElementById('rp-frame-input'); if (fi3) fi3.value = idx + 1;
      rpFillScrubber(e.target);
      rpShowDetSummary(f.detections);
      if (f.hasGps && RP.currentMarker) {
        RP.currentMarker.setLatLng([f.lat, f.lon]);
        document.getElementById('rp-map-badge').textContent = `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}`;
      }
    };
    // Override play to replay stored frames sequentially
    RP.isVideoMode = false; // switch back to frame mode using stored frames
    RP.frames = RV.storedFrames.map((f, i) => ({
      file: null, name: `Frame ${i+1}`,
      detections: f.detections, annotatedB64: f.annotatedB64, originalB64: f.originalB64 || null,
      lat: f.lat, lon: f.lon, hasGps: f.hasGps, ts: f.timestampSec
    }));
    SR.aggregateResults = RP.frames.flatMap(f => (f.detections || []).map(d => ({ ...d })));
    SR.totalBuildings = SR.aggregateResults.length;
    autoWriteReport(SR);
    document.getElementById('rp-frame-badge').textContent = 'Replay ready - press play';
    if (RP.mapInited) rpBuildMapOverlays();
  }
}

function fmtTime(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

// ── Load folder: extract EXIF GPS then run inference ───────
async function rpLoadFolder(files) {
  RP.cancelled = false;
  const allFiles = Array.from(files);
  // Keep the source files so the survey can be re-run with another model or threshold.
  RP.sourceFiles = allFiles;
  const runSettings = svGetSettings();
  SR.resultsModel = runSettings.modelId; SR.resultsConf = runSettings.conf;
  const imgs = allFiles.filter(f => f.type.startsWith('image/'));
  const videos = allFiles.filter(f => f.type.startsWith('video/'));
  const gpsFiles = allFiles.filter(f => /\.(gpx|geojson|json)$/i.test(f.name || ''));
  RP.gpsTrack = await rpParseGpsTrackFiles(gpsFiles);

  if (!imgs.length && !videos.length) { alert('No image, video, or supported GPS sidecar files found.'); return; }

  // Reset state — clear map immediately so old pins don't linger during new processing
  RP.frames = [];
  RP.currentIdx = -1;
  RP.playing = false;
  RP.pinIndex = new Map();
  clearInterval(RP.intervalId);
  if (RP.clusterGroup) RP.clusterGroup.clearLayers();
  RP.markers.forEach(m => m.remove()); RP.markers = [];
  RP.trackSegments.forEach(s => s.remove()); RP.trackSegments = [];
  RP.arrowMarkers.forEach(a => a.remove()); RP.arrowMarkers = [];
  if (RP.trackLine) { RP.trackLine.remove(); RP.trackLine = null; }
  if (RP.currentMarker) { RP.currentMarker.remove(); RP.currentMarker = null; }
  if (RP.hullLayer) { RP.hullLayer.remove(); RP.hullLayer = null; }
  rpClearDisplay();

  // Show survey page wrapper, hide upload hero
  document.getElementById('rp-upload-zone').style.display = 'none';
  document.getElementById('rp-survey-page').style.display = 'block';
  // Show progress detail rows, hide result panels
  rpSetStage('upload');
  document.getElementById('rp-prog-detail').style.display = '';
  document.getElementById('rp-prog-bar-wrap').style.display = '';
  document.getElementById('rp-split').style.display = 'none';
  document.getElementById('rp-playbar').style.display = 'none';
  document.getElementById('rp-stats-row').style.display = 'none';
  document.getElementById('rp-vlm-card').classList.add('hidden');
  // Reset VLM output to placeholder
  document.getElementById('rp-vlm-output').innerHTML = '<div class="sv-output-empty"><svg viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg>Click "Analyze Current Frame" to run T1–T5 structural assessment</div>';
  document.getElementById('rp-reset-btn').style.display = 'none';
  document.getElementById('rp-gps-warn').style.display = 'none';
  rpSetResetEnabled(false);

  let frameData = [];

  // ── Video path: real-time inference mode ─────────────────
  if (videos.length) {
    document.getElementById('rp-prog-detail').style.display = 'none';
    document.getElementById('rp-prog-bar-wrap').style.display = 'none';
    RP.frames = [];
    RP.isVideoMode = true;
    await rpStartVideoMode(videos[0]);
    return; // video mode manages its own UI lifecycle
  } else {
    RP.isVideoMode = false;
    // ── Image path: sort by EXIF timestamp then filename ──────
    rpSetProgress('Reading EXIF data…', 0);
    const withMeta = [];
    for (let i = 0; i < imgs.length; i++) {
      if (RP.cancelled) return;
      let ts = null, lat = null, lon = null;
      // GPS: use exifr.gps() — most reliable across all dashcam/phone formats
      try {
        const gps = await exifr.gps(imgs[i]);
        if (gps && gps.latitude != null) { lat = gps.latitude; lon = gps.longitude; }
      } catch (_) {}
      // Timestamp: separate parse, failure doesn't affect GPS
      try {
        const exif = await exifr.parse(imgs[i], { DateTimeOriginal: true });
        if (exif?.DateTimeOriginal) ts = new Date(exif.DateTimeOriginal).getTime();
      } catch (_) {}
      withMeta.push({ file: imgs[i], name: imgs[i].name, lat, lon, hasGps: lat != null, ts, detections: [], annotatedB64: null });
      rpSetProgress('Reading EXIF data…', Math.round(((i + 1) / imgs.length) * 30));
    }

    // Sort: EXIF timestamp first, fallback to natural filename order
    const hasTimestamps = withMeta.some(f => f.ts != null);
    withMeta.sort((a, b) => {
      if (hasTimestamps) {
        if (a.ts != null && b.ts != null) return a.ts - b.ts;
        if (a.ts != null) return -1;
        if (b.ts != null) return 1;
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    });
    frameData = withMeta;
  }

  if (RP.cancelled) return;

  // ── Run inference via /predict ─────────────────────────────
  const apiUrl = document.getElementById('api-url').value.trim();
  const { modelId, conf, iou, agnosticNms } = svGetSettings();

  for (let i = 0; i < frameData.length; i++) {
    if (RP.cancelled) return;
    const pct = 30 + Math.round(((i + 1) / frameData.length) * 68);
    rpSetProgress(`Detecting buildings ${i + 1} / ${frameData.length}…`, pct);
    const fd = frameData[i];

    if (!apiUrl) {
      // Simulation fallback
      const mockSet = MOCK[getSurveyModelKey()] || MOCK.yolo11n;
      fd.detections = mockSet.slice(0, Math.floor(Math.random() * 3) + 1)
        .map(d => ({ ds: d.ds, conf: d.conf, c: d.c }));
    } else {
      try {
        const form = new FormData();
        form.append('file', fd.file);
        const resp = await fetch(`${apiUrl}/predict?model_id=${modelId}&conf=${conf}`, { method: 'POST', body: form });
        if (resp.ok) {
          const data = await resp.json();
          fd.detections = (data.detections || []).map(d => ({
            ds: d.ds_id || d.class_label || d.class_name || d.label,
            conf: d.confidence,
            c: d.ds_color || DSC[d.ds_id] || DSC[d.class_label] || '#888',
          })).filter(d => d.ds);
          fd.annotatedB64 = data.annotated_image_b64 || null;
          fd.originalB64  = data.original_image_b64  || null;
        }
      } catch (_) {
        fd.detections = [];
      }
    }
  }

  if (RP.cancelled) return;
  rpSetProgress('Ready!', 100);

  RP.frames = frameData;

  // ── Build map overlays ─────────────────────────────────────
  if (RP.mapInited) rpBuildMapOverlays();

  // Restore image-mode stat labels
  document.getElementById('rps-bldg-lbl').textContent = 'Buildings';
  document.getElementById('rps-crit-lbl').textContent = 'DS3-DS4';

  // ── Stats ──────────────────────────────────────────────────
  const total = RP.frames.length;
  SR.imgs = total; refreshContextUI();
  const bldgs = RP.frames.reduce((s, f) => s + f.detections.length, 0);
  const crit  = RP.frames.reduce((s, f) => s + f.detections.filter(d => d.ds === 'DS3' || d.ds === 'DS4').length, 0);
  SR.aggregateResults = RP.frames.flatMap(f => (f.detections || []).map(d => ({ ...d })));
  SR.totalBuildings = bldgs;
  autoWriteReport(SR);
  const gpsCount = RP.frames.filter(f => f.hasGps).length;
  document.getElementById('rps-frames').textContent = total;
  document.getElementById('rps-bldg').textContent = bldgs;
  document.getElementById('rps-crit').textContent = crit;
  document.getElementById('rps-gps').textContent = Math.round((gpsCount / total) * 100) + '%';

  // GPS warning
  if (gpsCount === 0 && !RP.gpsTrack.length) document.getElementById('rp-gps-warn').style.display = 'block';

  // Update scrubber range
  document.getElementById('rp-scrubber').max = total - 1;
  document.getElementById('rp-counter').textContent = `/ ${total}`;
  const fi = document.getElementById('rp-frame-input');
  if (fi) { fi.value = 1; fi.max = total; }

  // Show UI
  setTimeout(() => {
    document.getElementById('rp-prog-detail').style.display = 'none';
    document.getElementById('rp-prog-bar-wrap').style.display = 'none';
    document.getElementById('rp-stats-row').style.display = 'grid';
    document.getElementById('rp-split').style.display = 'grid';
    document.getElementById('rp-playbar').style.display = 'flex';
    document.getElementById('rp-reset-btn').style.display = 'inline-flex';
    rpSetResetEnabled(true);
    if (RP.map) setTimeout(() => {
      RP.map.invalidateSize();
      if (RP.markers.length) {
        const _fg = L.featureGroup(RP.markers);
        RP.map.fitBounds(_fg.getBounds().pad(0.12));
      }
    }, 120);
  }, 400);
}

function rpSetProgress(msg, pct) {
  document.getElementById('rp-prog-msg').textContent = msg;
  document.getElementById('rp-prog-pct').textContent = pct + '%';
  document.getElementById('rp-prog-bar').style.width = pct + '%';
  // Drive stage pipeline indicators
  const inferMatch = msg.match(/(\d+)\s*\/\s*(\d+)/);
  const framesEl = document.getElementById('rp-prog-frames');
  if (inferMatch) {
    framesEl.textContent = `${inferMatch[1]} / ${inferMatch[2]} frames`;
    framesEl.classList.remove('hidden');
  } else {
    framesEl.classList.add('hidden');
  }
  if (msg.includes('EXIF') || msg.includes('GPS') || pct <= 30) {
    rpSetStage('gps');
  } else if (msg.includes('Detecting') || msg.includes('Processing') || (pct > 30 && pct < 100)) {
    rpSetStage('infer');
  } else if (pct >= 100 || msg.includes('Ready')) {
    rpSetStage('ready');
    setTimeout(() => { document.getElementById('rp-prog-detail').style.display = 'none'; document.getElementById('rp-prog-bar-wrap').style.display = 'none'; }, 900);
  }
}
function rpSetStage(name) {
  const order = { upload: 0, gps: 1, infer: 2, ready: 3 };
  const active = order[name] ?? 0;
  ['upload','gps','infer','ready'].forEach((s, i) => {
    const el = document.getElementById(`rp-st-${s}`);
    if (!el) return;
    el.className = 'sv-pipe-step' + (i < active ? ' done' : i === active ? ' active' : '');
  });
  [1,2,3].forEach(n => {
    const c = document.getElementById(`rp-conn-${n}`);
    if (c) c.classList.toggle('done', n - 1 < active);
  });
}

function rpFillScrubber(el) {
  const pct = el.max > 0 ? (el.value / el.max) * 100 : 0;
  el.style.background = `linear-gradient(to right,var(--accent) ${pct}%,var(--fill-2) ${pct}%)`;
}
function rpJumpFrame(dir) {
  if (RP.isVideoMode) return;
  if (!RP.frames.length) return;
  if (RP.playing) { clearInterval(RP.intervalId); RP.playing = false; document.getElementById('rp-play-btn').classList.remove('playing'); }
  let idx;
  if (dir === 'first') idx = 0;
  else if (dir === 'last') idx = RP.frames.length - 1;
  else if (dir === 'prev') idx = Math.max(0, (RP.currentIdx >= 0 ? RP.currentIdx : 0) - 1);
  else if (dir === 'next') idx = Math.min(RP.frames.length - 1, (RP.currentIdx >= 0 ? RP.currentIdx : -1) + 1);
  else return;
  rpShowFrame(idx);
}
function rpJumpToInput(val) {
  if (RP.isVideoMode) return;
  const n = parseInt(val) - 1;
  if (isNaN(n) || n < 0 || n >= RP.frames.length) return;
  if (RP.playing) { clearInterval(RP.intervalId); RP.playing = false; document.getElementById('rp-play-btn').classList.remove('playing'); }
  rpShowFrame(n);
}

// ── Build Leaflet overlays from loaded frames ──────────────
function rpBuildMapOverlays() {
  // Clear old overlays
  if (RP.clusterGroup) RP.clusterGroup.clearLayers();
  RP.markers.forEach(m => m.remove());
  RP.markers = [];
  RP.pinIndex = new Map();
  if (RP.trackLine) { RP.trackLine.remove(); RP.trackLine = null; }
  RP.trackSegments.forEach(s => s.remove());
  RP.trackSegments = [];
  RP.arrowMarkers.forEach(a => a.remove());
  RP.arrowMarkers = [];
  if (RP.currentMarker) { RP.currentMarker.remove(); RP.currentMarker = null; }
  if (RP.hullLayer) { RP.hullLayer.remove(); RP.hullLayer = null; document.getElementById('rp-hull-btn')?.classList.remove('active'); }

  const gpsFrames = RP.frames.filter(f => f.hasGps);
  if (!gpsFrames.length) {
    document.getElementById('rp-map-badge').textContent = 'No GPS data';
    return;
  }

  // Severity-colored track segments
  rpBuildSeverityTrack(gpsFrames);

  // Direction arrows
  rpAddDirectionArrows(gpsFrames);

  // Draw detection pins for each frame that has GPS
  RP.frames.forEach((f, idx) => {
    if (!f.hasGps) return;
    const worstDS = rpWorstDS(f.detections);
    const detSummary = f.detections.length
      ? f.detections.map(d => `<span class="lp-ds" style="background:${d.c}22;color:${d.c}">${d.ds}</span> <span style="font-size:10px;color:#888;">${(d.conf*100).toFixed(0)}%</span>`).join(' ')
      : '<span style="color:#888;font-size:11px;">No buildings detected</span>';
    const thumbHtml = f.annotatedB64
      ? `<img class="lp-thumb" src="data:image/jpeg;base64,${f.annotatedB64}">`
      : '';
    if (!worstDS) return;
    const shortName = rpTruncateName(f.name, 24);
    const _lbl = shortName.replace(/'/g,"\\'"); const dirBtn = `<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;"><button onclick="this.style.display='none';this.nextElementSibling.style.display='flex';" style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid #c5d4e8;background:#eef3f9;color:#1a3a5c;font-size:10.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;"><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' style='width:11px;height:11px;flex-shrink:0;'><path d='M3 12l18-9-9 18-2-7-7-2z'/></svg>Get Directions Here</button><div style="display:none;gap:4px;"><button onclick="rpSetDirFrom(${f.lat},${f.lon},'${_lbl}');rpOpenDirections();" style="flex:1;padding:5px 6px;border-radius:7px;border:1px solid #b8d4f4;background:#eef3f9;color:#1a3a5c;font-size:10px;font-weight:600;cursor:pointer;">⬤ From</button><button onclick="rpSetDirTo(${f.lat},${f.lon},'${_lbl}');rpOpenDirections();" style="flex:1;padding:5px 6px;border-radius:7px;border:1px solid #f0b8b0;background:#fdf0ee;color:#8b1a1a;font-size:10px;font-weight:600;cursor:pointer;">⬤ To</button></div><button onclick="rpOpenNearbyAt(${f.lat},${f.lon},'${_lbl}',event);" style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid #c5e8c5;background:#eef8ee;color:#2a6a3a;font-size:10.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;"><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' style='width:11px;height:11px;flex-shrink:0;'><circle cx='11' cy='11' r='8'/><line x1='21' y1='21' x2='16.65' y2='16.65'/><line x1='11' y1='8' x2='11' y2='14'/><line x1='8' y1='11' x2='14' y2='11'/></svg>Find Nearby Here</button></div>`;
    rpUpsertDetectionPin(f.lat, f.lon, worstDS, `
      <div style="font-size:12px;">
        <div style="font-weight:600;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:190px;" title="${f.name}">${shortName}</div>
        <div style="margin-bottom:4px;">${detSummary}</div>
        ${f.ts ? `<div style="font-size:10px;color:#888;margin-bottom:2px;">${new Date(f.ts).toLocaleString()}</div>` : ''}
        <div style="font-size:10px;color:#aaa;">${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}</div>
        ${thumbHtml}
        ${dirBtn}
      </div>
    `);
    RP.pinIndex.get(rpDetectionKey(f.lat, f.lon, worstDS))?.marker.on('click', () => rpShowFrame(idx));
  });

  // Current position marker
  const latlngs = gpsFrames.map(f => [f.lat, f.lon]);
  RP.currentMarker = L.marker(latlngs[0], {
    icon: rpMakePinIcon('#e8c84a', true),
    keyboard: false,
  }).addTo(RP.map);

  // Fit map to track
  const bounds = L.latLngBounds(latlngs);
  RP.map.fitBounds(bounds, { padding: [36, 36] });
  document.getElementById('rp-map-badge').textContent = `${gpsFrames.length} GPS points`;
}

function rpWorstDS(detections) {
  const order = ['DS4','DS3','DS2','DS1','DS0'];
  for (const ds of order) {
    if (detections.some(d => d.ds === ds)) return ds;
  }
  return null;
}

// ── Survey track (clean single-color, easy to read) ──────
function rpBuildSeverityTrack(gpsFrames) {
  if (gpsFrames.length < 2) return;
  for (let i = 0; i < gpsFrames.length - 1; i++) {
    const a = gpsFrames[i], b = gpsFrames[i + 1];
    const seg = L.polyline([[a.lat, a.lon], [b.lat, b.lon]], {
      color: '#4a5568', weight: 3, opacity: 0.72,
    }).addTo(RP.map);
    RP.trackSegments.push(seg);
  }
}

// ── Bearing between two GPS points (degrees) ─────────────
function rpBearing(a, b) {
  const toRad = d => d * Math.PI / 180;
  const lat1 = toRad(a.lat), lat2 = toRad(b.lat);
  const dLon = toRad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// ── Direction arrows along track ──────────────────────────
function rpAddDirectionArrows(gpsFrames) {
  if (gpsFrames.length < 2) return;
  const step = Math.max(1, Math.floor(gpsFrames.length / 8));
  for (let i = step; i < gpsFrames.length; i += step) {
    const bearing = rpBearing(gpsFrames[i - 1], gpsFrames[i]);
    const icon = L.divIcon({
      className: '',
      html: `<div style="width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:9px solid #4a5568;opacity:.65;transform:rotate(${bearing}deg);transform-origin:50% 50%;"></div>`,
      iconSize: [10, 10],
      iconAnchor: [5, 5],
    });
    const m = L.marker([gpsFrames[i].lat, gpsFrames[i].lon], { icon, keyboard: false, interactive: false }).addTo(RP.map);
    RP.arrowMarkers.push(m);
  }
}

// ── Convex hull (Graham scan, no external libs) ───────────
function rpConvexHull(pts) {
  if (pts.length < 3) return pts;
  const pivot = pts.reduce((a, b) => (b.lat < a.lat || (b.lat === a.lat && b.lon < a.lon)) ? b : a);
  const sorted = pts.slice().sort((a, b) => {
    const angA = Math.atan2(a.lat - pivot.lat, a.lon - pivot.lon);
    const angB = Math.atan2(b.lat - pivot.lat, b.lon - pivot.lon);
    return angA !== angB ? angA - angB :
      Math.hypot(a.lat-pivot.lat, a.lon-pivot.lon) - Math.hypot(b.lat-pivot.lat, b.lon-pivot.lon);
  });
  const hull = [];
  for (const p of sorted) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2], b = hull[hull.length - 1];
      const cross = (b.lon - a.lon) * (p.lat - a.lat) - (b.lat - a.lat) * (p.lon - a.lon);
      if (cross <= 0) hull.pop(); else break;
    }
    hull.push(p);
  }
  return hull;
}

function rpToggleConvexHull() {
  if (!RP.map) return;
  if (RP.hullLayer) {
    RP.hullLayer.remove();
    RP.hullLayer = null;
    document.getElementById('rp-hull-btn')?.classList.remove('active');
    return;
  }
  const gpsFrames = RP.frames.filter(f => f.hasGps);
  if (gpsFrames.length < 3) return;
  const hull = rpConvexHull(gpsFrames.map(f => ({ lat: f.lat, lon: f.lon })));
  RP.hullLayer = L.polygon(hull.map(p => [p.lat, p.lon]), {
    color: '#1a3a5c', weight: 1.5, fillColor: '#1a3a5c', fillOpacity: 0.07, dashArray: '5 4',
  }).addTo(RP.map);
  document.getElementById('rp-hull-btn')?.classList.add('active');
}

// ── Map legend overlay ────────────────────────────────────
function rpAddLegend() {
  if (RP.legendControl || !RP.map) return;
  const LegendCtrl = L.Control.extend({
    onAdd() {
      const div = L.DomUtil.create('div', 'rp-legend');
      div.innerHTML = `<div class="rp-legend-title">Damage Scale</div>` +
        Object.entries(DSC).reverse().map(([ds, c]) =>
          `<div class="rp-legend-row"><div class="rp-legend-dot" style="background:${c};"></div><span>${ds}</span></div>`
        ).join('');
      return div;
    },
    onRemove() {},
  });
  RP.legendControl = new LegendCtrl({ position: 'bottomleft' });
  RP.legendControl.addTo(RP.map);
}

// ── Fullscreen toggle ─────────────────────────────────────
function rpToggleFullscreen() {
  // On the map home, "fullscreen" hides the floating panel so the map uses the whole view.
  const view = document.getElementById('v-replay');
  if (!view) return;
  const hidden = view.classList.toggle('panel-hidden');
  document.getElementById('rp-fs-btn')?.classList.toggle('active', hidden);
  const btn = document.getElementById('rp-fs-btn');
  if (btn) { btn.title = hidden ? 'Show panel' : 'Hide panel'; btn.setAttribute('aria-label', btn.title); }
  setTimeout(() => RP.map?.invalidateSize(), 340);
}

// ── AI panel collapse / restore ───────────────────────────
function rpToggleAIPanel() {
  const col = document.getElementById('rp-ai-col');
  const grid = document.getElementById('rp-split');
  const btn = document.getElementById('rp-ai-toggle');
  if (!col || !grid) return;
  const collapsed = col.classList.toggle('ai-collapsed');
  grid.classList.toggle('ai-collapsed', collapsed);
  // Swap icon and tooltip
  if (btn) {
    const icon = document.getElementById('rp-ai-toggle-icon');
    if (icon) {
      icon.innerHTML = collapsed
        ? '<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M9 3v18"/><path d="M6.5 10l-2.5 3 2.5 3"/>'   // open — arrow left
        : '<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M15 3v18"/><path d="M17.5 10l2.5 3-2.5 3"/>'; // close — arrow right
    }
    btn.setAttribute('data-tip', collapsed ? 'Expand AI Panel' : 'Collapse AI Panel');
    btn.title = collapsed ? 'Expand AI Panel' : 'Collapse AI Panel';
  }
  setTimeout(() => RP.map?.invalidateSize(), 280);
}

// ── My location ───────────────────────────────────────────
function rpLocateMe() {
  if (!navigator.geolocation || !RP.map) return;
  const btn = document.getElementById('rp-locate-btn');
  if (btn) btn.classList.add('active');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude: lat, longitude: lon, accuracy } = pos.coords;
      RP.map.setView([lat, lon], 15, { animate: true });
      if (RP._locationMarker) RP._locationMarker.remove();
      // Blue accuracy circle
      const circle = L.circle([lat, lon], { radius: accuracy, color: '#4285f4', fillColor: '#4285f4', fillOpacity: 0.08, weight: 1.5 }).addTo(RP.map);
      // Blue dot
      const dot = L.circleMarker([lat, lon], { radius: 8, fillColor: '#4285f4', color: '#fff', weight: 3, fillOpacity: 1 })
        .bindPopup(`<div style="font-size:12px;"><strong>Your Location</strong><br><span style="font-family:monospace;font-size:11px;">${lat.toFixed(5)}, ${lon.toFixed(5)}</span><br><span style="color:#888;font-size:10px;">±${Math.round(accuracy)}m accuracy</span></div>`)
        .addTo(RP.map);
      RP._locationMarker = { lat, lon, remove() { circle.remove(); dot.remove(); } };
      if (btn) btn.classList.remove('active');
    },
    () => { if (btn) btn.classList.remove('active'); }
  );
}

// ── Find nearby critical facilities ───────────────────────
RP._nearbyMarkers = [];
RP._nearbyLoading = false;
RP._nearbyCenter  = null; // { lat, lon, label } — null means auto (GPS or map center)

function rpSetNearbyCenter(lat, lon, label) {
  RP._nearbyCenter = { lat, lon, label };
  rpUpdateNearbyCenterBar();
}

// Called from pin popups — stops the click from bubbling to document handler,
// which would immediately re-close the menu we're about to open.
function rpOpenNearbyAt(lat, lon, label, e) {
  e?.stopPropagation();
  RP._nearbyCenter = { lat, lon, label };
  RP.map?.closePopup();
  ['rp-layer-picker','rp-export-menu','rp-dsf-pop'].forEach(id =>
    document.getElementById(id)?.classList.add('hidden'));
  const m = document.getElementById('rp-nearby-menu');
  if (m) { m.classList.remove('hidden'); rpUpdateNearbyCenterBar(); }
}

function rpNearbyUseGPS() {
  RP._nearbyCenter = null;
  rpUpdateNearbyCenterBar();
}

function rpUpdateNearbyCenterBar() {
  const bar = document.getElementById('rp-nearby-center-bar');
  const lbl = document.getElementById('rp-nearby-center-lbl');
  if (!bar || !lbl) return;
  if (RP._nearbyCenter) {
    lbl.textContent = `Pin: ${RP._nearbyCenter.label}`;
    bar.style.display = 'flex';
    document.getElementById('rp-nearby-gps-btn').style.display = '';
  } else if (RP._locationMarker) {
    lbl.textContent = 'My Location (GPS)';
    bar.style.display = 'flex';
    document.getElementById('rp-nearby-gps-btn').style.display = 'none';
  } else {
    lbl.textContent = 'Map center';
    bar.style.display = 'flex';
    document.getElementById('rp-nearby-gps-btn').style.display = 'none';
  }
}

const NEARBY_CONFIG = {
  hospital:      { label: 'Hospitals & Medical Centers', color: '#d44e2a', query: 'nwr["amenity"~"hospital|clinic"](around:8000,{lat},{lon});' },
  police:        { label: 'Police Stations',             color: '#1a5296', query: 'nwr["amenity"="police"](around:8000,{lat},{lon});' },
  fire_station:  { label: 'Fire & EMS Stations',         color: '#e8883a', query: 'nwr["amenity"~"fire_station|ambulance_station"](around:8000,{lat},{lon});' },
  shelter:       { label: 'Storm Shelters',              color: '#4a9e6b', query: 'nwr["emergency"~"assembly_point|shelter"](around:12000,{lat},{lon});nwr["amenity"="shelter"](around:12000,{lat},{lon});' },
  fema:          { label: 'FEMA / NIST Offices',         color: '#1a3a5c', query: 'nwr["office"="government"]["name"~"FEMA|Federal Emergency|NIST|National Institute",i](around:50000,{lat},{lon});' },
  emergency_mgmt:{ label: 'Emergency Management',        color: '#7a3a9a', query: 'nwr["office"="government"]["name"~"Emergency Management|OEM|Emergency",i](around:30000,{lat},{lon});' },
  fuel:          { label: 'Gas Stations',                color: '#e6b800', query: 'nwr["amenity"="fuel"](around:5000,{lat},{lon});' },
  hotel:         { label: 'Hotels & Lodging',            color: '#6a8fb8', query: 'nwr["tourism"~"hotel|motel|hostel|guest_house"](around:8000,{lat},{lon});' },
  parking:       { label: 'Parking',                     color: '#607080', query: 'nwr["amenity"="parking"](around:3000,{lat},{lon});' },
  grocery:       { label: 'Grocery Stores',              color: '#4a9e6b', query: 'nwr["shop"~"supermarket|grocery|convenience"](around:5000,{lat},{lon});' },
  restaurant:    { label: 'Restaurants',                 color: '#b86060', query: 'nwr["amenity"~"restaurant|fast_food|cafe"](around:3000,{lat},{lon});' },
};

async function rpFindNearby(type) {
  if (!RP.map || RP._nearbyLoading) return;
  // Silently replace previous markers — no confirm needed when starting a new search
  RP._nearbyMarkers.forEach(m => m.remove());
  RP._nearbyMarkers = [];
  rpClosePickers();
  const cfg = NEARBY_CONFIG[type];
  if (!cfg) return;
  RP._nearbyLoading = true;
  const btn = document.getElementById('rp-nearby-btn');
  const badge = document.getElementById('rp-map-badge');
  if (btn) btn.classList.add('active');
  if (badge) badge.textContent = `Searching ${cfg.label.toLowerCase()}…`;
  try {
  // Priority: GPS location > selected pin > map center
  let c;
  if (RP._nearbyCenter) {
    c = { lat: RP._nearbyCenter.lat, lng: RP._nearbyCenter.lon };
  } else if (RP._locationMarker) {
    c = { lat: RP._locationMarker.lat, lng: RP._locationMarker.lon };
  } else {
    c = RP.map.getCenter();
  }
  rpUpdateNearbyCenterBar();
  const q = cfg.query.replace(/\{lat\}/g, c.lat.toFixed(5)).replace(/\{lon\}/g, c.lng.toFixed(5));
  // Encode the full Overpass query to avoid issues with special chars in the URL
  const encoded = encodeURIComponent(`[out:json][timeout:15];(${q});out center 50;`);
  // Race all three Overpass endpoints simultaneously — use whichever responds first
  const endpoints = [
    `https://overpass-api.de/api/interpreter?data=${encoded}`,
    `https://overpass.kumi.systems/api/interpreter?data=${encoded}`,
    `https://overpass.openstreetmap.ru/api/interpreter?data=${encoded}`,
  ];
  const _fetchOverpass = async (url) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 14000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error('not ok');
      const data = await res.json();
      if (!Array.isArray(data.elements)) throw new Error('bad data');
      return data.elements;
    } catch (e) { clearTimeout(t); throw e; }
  };
  let nodes = null;
  try { nodes = await Promise.any(endpoints.map(_fetchOverpass)); } catch (_) {}
  if (nodes === null) {
    if (badge) badge.textContent = 'Nearby search failed — check connection';
  } else {
    nodes.forEach(n => {
      const lat = n.lat ?? n.center?.lat;
      const lon = n.lon ?? n.center?.lon;
      if (lat == null || lon == null) return;
      const name = n.tags?.name || cfg.label;
      const addr = [n.tags?.['addr:street'], n.tags?.['addr:housenumber'], n.tags?.['addr:city']].filter(Boolean).join(', ');
      const phone = n.tags?.phone || n.tags?.['contact:phone'] || '';
      const safeName = name.replace(/'/g, "\\'");
      const dirBtn = `<div style="margin-top:6px;"><button onclick="this.style.display='none';this.nextElementSibling.style.display='flex';" style="width:100%;padding:5px 8px;border-radius:7px;border:1px solid #c5d4e8;background:#eef3f9;color:#1a3a5c;font-size:10.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;"><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' style='width:11px;height:11px;flex-shrink:0;'><path d='M3 12l18-9-9 18-2-7-7-2z'/></svg>Get Directions Here</button><div style="display:none;gap:4px;"><button onclick="rpSetDirFrom(${lat},${lon},'${safeName}');rpOpenDirections();rpClosePickers();" style="flex:1;padding:5px 6px;border-radius:7px;border:1px solid #b8d4f4;background:#eef3f9;color:#1a3a5c;font-size:10px;font-weight:600;cursor:pointer;">⬤ From</button><button onclick="rpSetDirTo(${lat},${lon},'${safeName}');rpOpenDirections();rpClosePickers();" style="flex:1;padding:5px 6px;border-radius:7px;border:1px solid #f0b8b0;background:#fdf0ee;color:#8b1a1a;font-size:10px;font-weight:600;cursor:pointer;">⬤ To</button></div></div>`;
      const marker = L.circleMarker([lat, lon], {
        radius: 9, fillColor: cfg.color, color: '#fff', weight: 2.5, fillOpacity: 0.9,
      }).bindPopup(`<div style="font-size:12px;min-width:150px;">
        <div style="font-weight:600;margin-bottom:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px;" title="${name}">${rpTruncateName(name, 22)}</div>
        <div style="display:inline-flex;align-items:center;gap:4px;background:${cfg.color}18;color:${cfg.color};border-radius:4px;padding:1px 7px;font-size:10px;font-weight:600;margin-bottom:5px;">${cfg.label}</div>
        ${addr ? `<div style="font-size:10px;color:#666;margin-top:2px;">${addr}</div>` : ''}
        ${phone ? `<div style="font-size:10px;color:#555;margin-top:2px;">📞 ${phone}</div>` : ''}
        <div style="font-size:10px;color:#aaa;margin-top:3px;">${lat.toFixed(5)}, ${lon.toFixed(5)}</div>
        ${dirBtn}
      </div>`, { maxWidth: 240 }).addTo(RP.map);
      RP._nearbyMarkers.push(marker);
    });
    const found = RP._nearbyMarkers.length;
    if (badge) badge.textContent = found
      ? `${found} ${cfg.label.toLowerCase()} found nearby`
      : `No ${cfg.label} found nearby`;
  }
  } catch (err) {
    console.error('rpFindNearby error:', err);
    if (badge) badge.textContent = 'Nearby search failed — check connection';
  } finally {
    RP._nearbyLoading = false;
    if (btn) btn.classList.remove('active');
  }
}

function rpClearNearby() {
  if (RP._nearbyMarkers.length && !confirm('Clear all nearby facility markers from the map?')) return;
  RP._nearbyMarkers.forEach(m => m.remove());
  RP._nearbyMarkers = [];
  return true;
}

// ── Directions / Routing ──────────────────────────────────
RP._dirFrom = null;  // { lat, lon, label }
RP._dirTo   = null;  // { lat, lon, label }
RP._dirMode = 'driving';
RP._routeLayer = null;
RP._routeCasing = null;
RP._dirMarkers = [];

function rpOpenDirections() {
  const panel = document.getElementById('rp-dir-panel');
  if (!panel) return;
  if (!panel.classList.contains('hidden')) { rpCloseDirections(); return; }
  panel.classList.remove('hidden');
  document.getElementById('rp-dir-btn')?.classList.add('active');
}

function rpCloseDirections() {
  document.getElementById('rp-dir-panel')?.classList.add('hidden');
  document.getElementById('rp-dir-btn')?.classList.remove('active');
  if (RP._routeLayer) { RP._routeLayer.remove(); RP._routeLayer = null; }
  if (RP._routeCasing) { RP._routeCasing.remove(); RP._routeCasing = null; }
  RP._dirMarkers.forEach(m => m.remove()); RP._dirMarkers = [];
  document.getElementById('rp-dir-result').style.display = 'none';
}

function rpResetDirections() {
  rpCloseDirections();
  RP._dirFrom = null; RP._dirTo = null;
  const fi = document.getElementById('rp-dir-from-input'), ti = document.getElementById('rp-dir-to-input');
  if (fi) fi.value = '';
  if (ti) ti.value = '';
  ['rp-dir-from-suggestions','rp-dir-to-suggestions'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
  document.getElementById('rp-dir-from-clear').style.display = 'none';
  document.getElementById('rp-dir-from-loc').style.display = '';
  document.getElementById('rp-dir-to-clear').style.display = 'none';
  document.getElementById('rp-dir-to-loc').style.display = '';
  rpDirUpdateGoBtn();
}

function rpSetDirFrom(lat, lon, label) {
  RP._dirFrom = { lat, lon, label };
  const inp = document.getElementById('rp-dir-from-input');
  if (inp) inp.value = label || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  document.getElementById('rp-dir-from-suggestions')?.classList.add('hidden');
  document.getElementById('rp-dir-from-clear').style.display = '';
  document.getElementById('rp-dir-from-loc').style.display = 'none';
  rpDirUpdateGoBtn();
}

function rpDirClearFrom() {
  RP._dirFrom = null;
  const inp = document.getElementById('rp-dir-from-input');
  if (inp) inp.value = '';
  document.getElementById('rp-dir-from-clear').style.display = 'none';
  document.getElementById('rp-dir-from-loc').style.display = '';
  document.getElementById('rp-dir-result').style.display = 'none';
  rpDirUpdateGoBtn();
}

function rpSetDirTo(lat, lon, label) {
  RP._dirTo = { lat, lon, label };
  const inp = document.getElementById('rp-dir-to-input');
  if (inp) inp.value = label || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  document.getElementById('rp-dir-to-suggestions')?.classList.add('hidden');
  document.getElementById('rp-dir-to-clear').style.display = '';
  document.getElementById('rp-dir-to-loc').style.display = 'none';
  rpDirUpdateGoBtn();
}

function rpDirClearTo() {
  RP._dirTo = null;
  const inp = document.getElementById('rp-dir-to-input');
  if (inp) inp.value = '';
  document.getElementById('rp-dir-to-clear').style.display = 'none';
  document.getElementById('rp-dir-to-loc').style.display = '';
  document.getElementById('rp-dir-result').style.display = 'none';
  rpDirUpdateGoBtn();
}

function rpDirToMyLocation() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(pos => {
    const { latitude: lat, longitude: lon } = pos.coords;
    rpSetDirTo(lat, lon, 'My Location');
    if (!RP._locationMarker) rpLocateMe();
  });
}

function rpSetDirAuto(lat, lon, label) {
  if (!RP._dirFrom) rpSetDirFrom(lat, lon, label);
  else rpSetDirTo(lat, lon, label);
  rpOpenDirections();
}

// ── Address geocoding via OpenStreetMap Nominatim ─────────
RP._geocodeTimers = {};
function rpDirInputChanged(which, val) {
  const sugId = `rp-dir-${which}-suggestions`;
  if (!val || val.length < 3) { document.getElementById(sugId)?.classList.add('hidden'); return; }
  clearTimeout(RP._geocodeTimers[which]);
  RP._geocodeTimers[which] = setTimeout(async () => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(val)}&format=json&limit=5&addressdetails=1`;
      const _gc = new AbortController(); const _gt = setTimeout(() => _gc.abort(), 5000);
      const data = await (await fetch(url, { headers: { 'Accept-Language': 'en-US' }, signal: _gc.signal })).json();
      clearTimeout(_gt);
      const sug = document.getElementById(sugId);
      if (!sug) return;
      sug.innerHTML = '';
      if (!data.length) { sug.classList.add('hidden'); return; }
      data.forEach(r => {
        const parts = r.display_name.split(', ');
        const name = parts.slice(0, 2).join(', ');
        const sub  = parts.slice(2, 5).join(', ');
        const div = document.createElement('div');
        div.className = 'map-dir-sug-item';
        div.innerHTML = `<div class="map-dir-sug-name">${name}</div>${sub ? `<div class="map-dir-sug-sub">${sub}</div>` : ''}`;
        div.onmousedown = (e) => {
          e.preventDefault();
          const lbl = r.display_name.length > 48 ? r.display_name.slice(0, 45) + '…' : r.display_name;
          if (which === 'from') rpSetDirFrom(parseFloat(r.lat), parseFloat(r.lon), lbl);
          else rpSetDirTo(parseFloat(r.lat), parseFloat(r.lon), lbl);
        };
        sug.appendChild(div);
      });
      sug.classList.remove('hidden');
    } catch(_) {}
  }, 380);
}

function rpDirFromMyLocation() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(pos => {
    const { latitude: lat, longitude: lon } = pos.coords;
    rpSetDirFrom(lat, lon, 'My Location');
    if (!RP._locationMarker) rpLocateMe();
  });
}

function rpDirSwap() {
  [RP._dirFrom, RP._dirTo] = [RP._dirTo, RP._dirFrom];
  const fi = document.getElementById('rp-dir-from-input'), ti = document.getElementById('rp-dir-to-input');
  if (fi) fi.value = RP._dirFrom?.label || '';
  if (ti) ti.value = RP._dirTo?.label   || '';
  document.getElementById('rp-dir-from-clear').style.display = RP._dirFrom ? '' : 'none';
  document.getElementById('rp-dir-from-loc').style.display   = RP._dirFrom ? 'none' : '';
  document.getElementById('rp-dir-to-clear').style.display   = RP._dirTo   ? '' : 'none';
  document.getElementById('rp-dir-to-loc').style.display     = RP._dirTo   ? 'none' : '';
  document.getElementById('rp-dir-result').style.display = 'none';
  rpDirUpdateGoBtn();
}

function rpDirMode(mode) {
  RP._dirMode = mode;
  ['driving','walking','cycling'].forEach(m => {
    document.getElementById(`rp-dm-${m}`)?.classList.toggle('active', m === mode);
  });
  if (RP._routeLayer) rpGetDirections();
}

function rpDirUpdateGoBtn() {
  const btn = document.getElementById('rp-dir-go');
  if (btn) btn.disabled = !(RP._dirFrom && RP._dirTo);
}

function rpDecodePolyline6(encoded) {
  const result = [];
  let idx = 0, lat = 0, lng = 0;
  while (idx < encoded.length) {
    let b, shift = 0, res = 0;
    do { b = encoded.charCodeAt(idx++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += (res & 1) ? ~(res >> 1) : (res >> 1);
    shift = res = 0;
    do { b = encoded.charCodeAt(idx++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += (res & 1) ? ~(res >> 1) : (res >> 1);
    result.push([lat / 1e6, lng / 1e6]);
  }
  return result;
}

async function rpGetDirections() {
  if (!RP._dirFrom || !RP._dirTo || !RP.map) return;
  const btn = document.getElementById('rp-dir-go');
  if (btn) { btn.disabled = true; btn.textContent = 'Routing…'; }
  const { lat: lat1, lon: lon1 } = RP._dirFrom;
  const { lat: lat2, lon: lon2 } = RP._dirTo;
  const profile = RP._dirMode;

  try {
    let coords, distM, durS;

    // Primary: Valhalla (supports driving, walking, cycling reliably)
    const valhallaOk = await (async () => {
      try {
        const costingMap = { driving: 'auto', walking: 'pedestrian', cycling: 'bicycle' };
        const body = JSON.stringify({
          locations: [{ lon: lon1, lat: lat1, type: 'break' }, { lon: lon2, lat: lat2, type: 'break' }],
          costing: costingMap[profile],
          directions_options: { units: 'kilometers' }
        });
        const ctrl = new AbortController();
        const _rt = setTimeout(() => ctrl.abort(), 12000);
        const res = await fetch('https://valhalla.openstreetmap.de/route', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal
        });
        clearTimeout(_rt);
        if (!res.ok) return false;
        const data = await res.json();
        if (!data.trip?.legs?.length) return false;
        distM = data.trip.summary.length * 1000;
        durS  = data.trip.summary.time;
        coords = rpDecodePolyline6(data.trip.legs[0].shape);
        return true;
      } catch (_) { return false; }
    })();

    // Fallback: OSRM — supports all three modes
    if (!valhallaOk) {
      const OSRM_EP = {
        driving: `https://router.project-osrm.org/route/v1/driving/${lon1},${lat1};${lon2},${lat2}`,
        walking: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${lon1},${lat1};${lon2},${lat2}`,
        cycling: `https://routing.openstreetmap.de/routed-bike/route/v1/bike/${lon1},${lat1};${lon2},${lat2}`,
      };
      const url = `${OSRM_EP[profile]}?overview=full&geometries=geojson&alternatives=false`;
      const ctrl = new AbortController();
      const _rt = setTimeout(() => ctrl.abort(), 10000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(_rt);
      const data = await res.json();
      if (!data.routes?.length) throw new Error('No route found');
      distM = data.routes[0].distance;
      durS  = data.routes[0].duration;
      coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
    }

    // Draw route on map — white casing under a clean blue line
    if (RP._routeLayer) RP._routeLayer.remove();
    if (RP._routeCasing) RP._routeCasing.remove();
    RP._dirMarkers.forEach(m => m.remove()); RP._dirMarkers = [];
    RP._routeCasing = L.polyline(coords, { color: '#fff', weight: 9, opacity: 0.55, lineCap: 'round', lineJoin: 'round' }).addTo(RP.map);
    RP._routeLayer  = L.polyline(coords, { color: '#4285f4', weight: 5, opacity: 0.92, lineCap: 'round', lineJoin: 'round' }).addTo(RP.map);
    RP._dirMarkers.push(L.circleMarker([lat1, lon1], { radius: 8, fillColor: '#4285f4', color: '#fff', weight: 3, fillOpacity: 1 }).bindTooltip(RP._dirFrom.label||'From',{permanent:false,direction:'top'}).addTo(RP.map));
    RP._dirMarkers.push(L.circleMarker([lat2, lon2], { radius: 8, fillColor: '#d44e2a', color: '#fff', weight: 3, fillOpacity: 1 }).bindTooltip(RP._dirTo.label||'To',{permanent:false,direction:'top'}).addTo(RP.map));
    RP.map.fitBounds(RP._routeLayer.getBounds(), { padding: [40, 40] });

    // Format results
    const fmtDist = m => m >= 1609 ? `${(m/1609.34).toFixed(1)} mi` : `${Math.round(m * 3.28084)} ft`;
    const totalMin = Math.round(durS / 60);
    let durStr;
    if (totalMin < 60) { durStr = `${totalMin} min`; }
    else { const d=Math.floor(totalMin/1440),h=Math.floor((totalMin%1440)/60),m=totalMin%60; durStr=d>0?`${d}d ${h}h${m?` ${m}m`:''}`:h>0&&m?`${h}h ${m}m`:`${h}h`; }
    const modeLabel = { driving:'drive', walking:'walk', cycling:'bike' }[profile];
    document.getElementById('rp-dir-dist').textContent = fmtDist(distM);
    document.getElementById('rp-dir-time').innerHTML = `<span class="map-dir-result-main">${durStr}</span><span class="map-dir-result-sub" style="margin-left:5px;">${modeLabel}</span>`;
    document.getElementById('rp-dir-result').style.display = '';
  } catch (err) {
    document.getElementById('rp-dir-result').style.display = '';
    document.getElementById('rp-dir-dist').textContent = 'Route not available';
    document.getElementById('rp-dir-time').textContent = 'Try a different mode or location';
  }
  if (btn) { btn.disabled = false; btn.textContent = 'Get Directions'; }
}

// ── Playback controls ──────────────────────────────────────
function rpTogglePlay() {
  const btn = document.getElementById('rp-play-btn');

  // During active SSE stream the button is disabled — this branch only runs in replay mode
  if (RP.isVideoMode) return;

  // ── Image frame mode ───────────────────────────────────────
  RP.playing = !RP.playing;
  btn.classList.toggle('playing', RP.playing);
  if (!RP.frames.length) { RP.playing = false; btn.classList.remove('playing'); return; }
  if (RP.playing) {
    if (RP.currentIdx >= RP.frames.length - 1) RP.currentIdx = -1;
    rpTick();
    RP.intervalId = setInterval(rpTick, RP.intervalMs);
  } else {
    clearInterval(RP.intervalId);
  }
}

function rpTick() {
  RP.currentIdx++;
  if (RP.currentIdx >= RP.frames.length) {
    clearInterval(RP.intervalId);
    RP.playing = false;
    document.getElementById('rp-play-btn').classList.remove('playing');
    return;
  }
  rpShowFrame(RP.currentIdx);
}

function rpScrub(val) {
  // Video mode: seeking handled by the input's oninput set in rpStartVideoMode
  if (RP.isVideoMode) return;
  const idx = parseInt(val);
  if (RP.playing) { clearInterval(RP.intervalId); RP.playing = false; document.getElementById('rp-play-btn').classList.remove('playing'); }
  rpShowFrame(idx);
}

function rpSetSpeed(ms) {
  // Speed selector only applies to image frame mode (SSE runs at model speed)
  if (RP.isVideoMode) return;
  RP.intervalMs = parseInt(ms);
  if (RP.playing) {
    clearInterval(RP.intervalId);
    RP.intervalId = setInterval(rpTick, RP.intervalMs);
  }
}

// ── Render a single frame to UI + map ─────────────────────
function rpShowFrame(idx) {
  RP.currentIdx = idx;
  const f = RP.frames[idx];
  if (!f) return;
  SR.results = (f.detections || []).map(d => ({ ds: d.ds, conf: d.conf, c: d.c || DSC[d.ds] || '#888' }));
  SR.currentFrameResults = [...SR.results];
  SR.buildings = SR.results.length;
  SR.currentFrameBuildings = SR.buildings;
  if (SR.imgs < 1) SR.imgs = 1; // don't overwrite total from batch processing
  const frameLbl = f.name || `Frame ${idx + 1}`;
  SR.frameLabel = frameLbl;
  setActiveContext('survey');
  // Update frame labels in AI panel
  document.getElementById('rp-vlm-frame').innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;flex-shrink:0;margin-top:1px;color:#2980b9;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Selected: <strong>${frameLbl}</strong></span>`;
  const lbl2 = document.getElementById('rp-vlm-frame-lbl');
  if (lbl2) lbl2.textContent = frameLbl;
  // Show VLM output card only if the assessment toggle is ON
  if (svVlmOn) document.getElementById('rp-vlm-card').classList.remove('hidden');
  refreshContextUI();

  // Update scrubber + counter + frame input
  const sc = document.getElementById('rp-scrubber');
  sc.value = idx;
  rpFillScrubber(sc);
  document.getElementById('rp-counter').textContent = `/ ${RP.frames.length}`;
  const fi = document.getElementById('rp-frame-input');
  if (fi) { fi.value = idx + 1; fi.max = RP.frames.length; }
  document.getElementById('rp-frame-badge').textContent = f.name;

  // Show annotated frame or original
  const imgEl = document.getElementById('rp-frame-el');
  const ph = document.getElementById('rp-frame-ph');
  if (f.annotatedB64) {
    imgEl.src = `data:image/jpeg;base64,${f.annotatedB64}`;
    imgEl.style.display = 'block';
    ph.style.display = 'none';
  } else if (f.originalB64) {
    imgEl.src = `data:image/jpeg;base64,${f.originalB64}`;
    imgEl.style.display = 'block';
    ph.style.display = 'none';
  } else if (f.file) {
    const url = URL.createObjectURL(f.file);
    imgEl.src = url;
    imgEl.style.display = 'block';
    ph.style.display = 'none';
  } else {
    imgEl.removeAttribute('src');
    imgEl.style.display = 'none';
    ph.style.display = 'flex';
  }

  // Detection summary strip
  const det = document.getElementById('rp-det-summary');
  if (f.detections.length) {
    det.innerHTML = f.detections.map(d =>
      `<span class="ds" style="--dsc:${d.c};background:${d.c}22;color:${d.c};margin-right:4px;">${d.ds} ${Math.round((d.conf||0)*100)}%</span>`
    ).join('');
  } else {
    det.textContent = 'No buildings detected in this frame';
  }

  // Move current-position marker on map
  if (f.hasGps && RP.currentMarker) {
    RP.currentMarker.setLatLng([f.lat, f.lon]);
    RP.map.panTo([f.lat, f.lon], { animate: true, duration: 0.5 });
    document.getElementById('rp-map-badge').textContent = `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}`;
  }
}

// ── Reset ──────────────────────────────────────────────────
function resetReplay() {
  RP.cancelled = true;
  clearInterval(RP.intervalId);
  if (RP._simInterval) { clearInterval(RP._simInterval); RP._simInterval = null; }
  if (RV.reader) { try { RV.reader.cancel(); } catch (_) {} RV.reader = null; }
  RP.isVideoMode = false;
  RP.frames = [];
  RP.currentIdx = -1;
  RP.playing = false;
  RP.pinIndex = new Map();
  if (RP.clusterGroup) RP.clusterGroup.clearLayers();
  RP.markers.forEach(m => m.remove()); RP.markers = [];
  RP.trackSegments.forEach(s => s.remove()); RP.trackSegments = [];
  RP.arrowMarkers.forEach(a => a.remove()); RP.arrowMarkers = [];
  if (RP.hullLayer) { RP.hullLayer.remove(); RP.hullLayer = null; document.getElementById('rp-hull-btn')?.classList.remove('active'); }
  if (RP.dsHidden.size > 0) {
    RP.dsHidden.clear();
    rpSetDSPreset?.('all');
    document.getElementById('rp-dsf-btn')?.classList.remove('active');
  }
  if (RP.trackLine) { RP.trackLine.remove(); RP.trackLine = null; }
  if (RP.currentMarker) { RP.currentMarker.remove(); RP.currentMarker = null; }
  rpResetDirections?.();
  if (RP._locationMarker) { RP._locationMarker.remove(); RP._locationMarker = null; }
  rpClearNearby?.();
  RP._nearbyCenter = null;
  // Restore upload hero, hide survey page
  document.getElementById('rp-upload-zone').style.display = '';
  document.getElementById('rp-survey-page').style.display = 'none';
  document.getElementById('rp-prog-detail').style.display = 'none';
  document.getElementById('rp-prog-bar-wrap').style.display = 'none';
  // Reset all stages to grayed-out default
  ['upload','gps','infer','ready'].forEach(s => { const el = document.getElementById(`rp-st-${s}`); if (el) el.className = 'sv-pipe-step'; });
  [1,2,3].forEach(n => { const c = document.getElementById(`rp-conn-${n}`); if (c) c.className = 'sv-pipe-connector'; });
  document.getElementById('rp-gps-warn').style.display = 'none';
  document.getElementById('rp-split').style.display = 'none';
  document.getElementById('rp-playbar').style.display = 'none';
  document.getElementById('rp-stats-row').style.display = 'none';
  document.getElementById('rp-reset-btn').style.display = 'none';
  document.getElementById('rp-upload-btn').style.display = 'none';
  rpSetResetEnabled(false);
  document.getElementById('rp-play-btn').classList.remove('playing');
  document.getElementById('rp-speed').style.display = '';
  document.getElementById('rp-video-badge').style.display = 'none';
  document.getElementById('rp-upload-btn').textContent = 'Upload Files';
  document.getElementById('rp-file-input').value = '';
  document.getElementById('rp-img-input').value = '';
  document.getElementById('rp-video-input').value = '';
  document.getElementById('rp-folder-input').value = '';
  RP.gpsTrack = [];
  SR.results = [];
  SR.buildings = 0;
  SR.imgs = 0;
  SR.aggregateResults = [];
  SR.totalBuildings = 0;
  SR.currentFrameResults = [];
  SR.currentFrameBuildings = 0;
  SR.chat = [];
  SR.chatThreads = {};
  SR.vlmHtml = '';
  SR.vlmParsed = [];
  SR.replay = null;
  SR.frameLabel = 'No survey frame selected';
  RV.storedFrames = [];
  rpClearDisplay();
  // Reset VLM output placeholder and toggle state
  document.getElementById('rp-vlm-card').classList.add('hidden');
  document.getElementById('rp-vlm-output').innerHTML = '<div class="sv-output-empty"><svg viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg>Click "Analyze Current Frame" to run T1–T5 structural assessment</div>';
  document.getElementById('rp-vlm-frame').innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;flex-shrink:0;margin-top:1px;color:#2980b9;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Select a frame to analyze</span>`;
  const lbl2 = document.getElementById('rp-vlm-frame-lbl');
  if (lbl2) lbl2.textContent = '';
  document.getElementById('rps-frames').textContent = '0';
  document.getElementById('rps-bldg').textContent = '0';
  document.getElementById('rps-crit').textContent = '0';
  document.getElementById('rps-gps').textContent = '0%';
  if (RP.map) {
    RP.map.setView([37, -95], 4);
    document.getElementById('rp-map-badge').textContent = 'Load imagery or start a live survey';
  }
  refreshContextUI();
}

// ══════════════════════════════════════════════════════════════
// LIVE CAMERA SURVEY
// ══════════════════════════════════════════════════════════════

const LIVE = {
  active:          false,
  stream:          null,      // MediaStream from getUserMedia
  ws:              null,      // WebSocket connection
  geoWatch:        null,      // geolocation watchPosition ID
  currentLat:      null,
  currentLng:      null,
  lastAnalysisPos: null,      // {lat, lng} of last analyzed capture
  frameSeq:        0,
  captureCanvas:   null,
  captureCtx:      null,
  analysing:       false,     // guard: one inference in-flight at a time
  _flashTimer:     null,
};

// Haversine distance between two {lat,lng} points in meters
function haversineMeters(a, b) {
  const R = 6371000;
  const φ1 = a.lat * Math.PI / 180, φ2 = b.lat * Math.PI / 180;
  const Δφ = (b.lat - a.lat) * Math.PI / 180;
  const Δλ = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(Δφ/2)**2 + Math.cos(φ1)*Math.cos(φ2)*Math.sin(Δλ/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1-s));
}

// ── 1. Entry point — called from "Live" topbar toggle ─────
async function liveSurveyInit() {
  if (!navigator.mediaDevices?.getUserMedia) {
    alert('Camera API not available. Use Chrome or Edge over HTTPS (or localhost).');
    svSetMode('replay');
    return;
  }

  // Single getUserMedia — grants permission AND starts the preview stream
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } }
    });
  } catch(e) {
    alert('Camera permission denied: ' + e.message);
    svSetMode('replay');
    return;
  }

  // Stop any existing stream before assigning the new one
  if (LIVE.stream) LIVE.stream.getTracks().forEach(t => t.stop());
  LIVE.stream = stream;

  // Populate camera selector (device labels are available after permission is granted)
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices.filter(d => d.kind === 'videoinput');
  const sel     = document.getElementById('live-cam-select');
  sel.innerHTML = cameras.map((cam, i) =>
    `<option value="${cam.deviceId}">${cam.label || 'Camera ' + (i+1)}</option>`
  ).join('');

  // Assign stream to video element
  document.getElementById('live-cam-video').srcObject = LIVE.stream;
  if (!LIVE.captureCanvas) {
    LIVE.captureCanvas = document.createElement('canvas');
    LIVE.captureCanvas.width  = 480; // 480×270 — 44% fewer pixels, faster encode+transfer
    LIVE.captureCanvas.height = 270;
    LIVE.captureCtx = LIVE.captureCanvas.getContext('2d');
  }

  // Reset live state
  LIVE.active = false; LIVE.frameSeq = 0; LIVE.analysing = false; LIVE.inFlight = 0;
  LIVE.currentLat = null; LIVE.currentLng = null; LIVE.lastAnalysisPos = null;
  RV.storedFrames = []; RV.peakDetections = 0; RV.criticalFrames = 0;
  RV.gpsFrames = 0; RV.frameCount = 0;
  RP.frames = []; RP.currentIdx = -1; RP.pinIndex = new Map();
  if (RP.clusterGroup) RP.clusterGroup.clearLayers();
  RP.markers.forEach(m => m.remove()); RP.markers = [];
  RP.trackSegments.forEach(s => s.remove()); RP.trackSegments = [];
  RP.arrowMarkers.forEach(a => a.remove()); RP.arrowMarkers = [];
  if (RP.hullLayer) { RP.hullLayer.remove(); RP.hullLayer = null; document.getElementById('rp-hull-btn')?.classList.remove('active'); }
  if (RP.trackLine) { RP.trackLine.remove(); RP.trackLine = null; }
  if (RP.currentMarker) { RP.currentMarker.remove(); RP.currentMarker = null; }
  SR.results = []; SR.buildings = 0; SR.imgs = 0;
  SR.aggregateResults = []; SR.totalBuildings = 0;
  SR.currentFrameResults = []; SR.currentFrameBuildings = 0;

  // Show survey page UI
  document.getElementById('rp-upload-zone').style.display = 'none';
  document.getElementById('rp-survey-page').style.display = 'block';
  document.getElementById('live-survey-bar').style.display = 'flex';
  document.getElementById('rp-stats-row').style.display = 'grid';
  document.getElementById('rp-split').style.display = 'grid';
  document.getElementById('rp-reset-btn').style.display = 'inline-flex';
  document.getElementById('rp-gps-warn').style.display = 'none';
  document.getElementById('rp-playbar').style.display = 'none';
  document.getElementById('live-start-btn').style.display = 'inline-flex';
  document.getElementById('live-stop-btn').style.display = 'none';
  document.getElementById('live-status-text').textContent = 'Ready';

  // Stats labels for live mode
  document.getElementById('rps-frames-lbl').textContent = 'Analyzed';
  document.getElementById('rps-bldg-lbl').textContent   = 'Buildings';
  document.getElementById('rps-crit-lbl').textContent   = 'DS3–DS4';
  document.getElementById('rps-frames').textContent = '0';
  document.getElementById('rps-bldg').textContent   = '0';
  document.getElementById('rps-crit').textContent   = '0';
  document.getElementById('rps-gps').textContent    = 'N/A';
  document.getElementById('rp-map-badge').textContent   = 'GPS: waiting...';
  document.getElementById('rp-frame-badge').textContent = 'Live Feed';
  _refreshDeviceBadges();

  // Show video element, hide static image & placeholder
  document.getElementById('live-cam-video').style.display = 'block';
  document.getElementById('rp-frame-el').style.display    = 'none';
  document.getElementById('rp-frame-ph').style.display    = 'none';

  initReplayMap();
  rpClearDisplay();
  setActiveContext('survey');
}

// ── 2. Switch to a specific camera device (called by camera dropdown only) ──────────────────────────────────
async function liveStartPreview(deviceId) {
  if (LIVE.stream) LIVE.stream.getTracks().forEach(t => t.stop());
  LIVE.stream = await navigator.mediaDevices.getUserMedia({
    video: { deviceId: deviceId ? { exact: deviceId } : undefined,
             width: { ideal: 1280 }, height: { ideal: 720 } }
  });
  document.getElementById('live-cam-video').srcObject = LIVE.stream;

  if (!LIVE.captureCanvas) {
    LIVE.captureCanvas = document.createElement('canvas');
    LIVE.captureCanvas.width  = 640;
    LIVE.captureCanvas.height = 360;
    LIVE.captureCtx = LIVE.captureCanvas.getContext('2d');
  }
}

// ── 3. Switch camera from dropdown ──────────────────────────
async function liveSwitchCamera(deviceId) {
  if (!LIVE.stream) return;
  await liveStartPreview(deviceId);
}

// ── 4. Start analysis (GPS watch + WS connection) ───────────
async function liveSurveyStart() {
  const apiUrl = document.getElementById('api-url').value.trim();

  // Connect WebSocket (falls back to HTTP /predict on failure)
  if (apiUrl) {
    const wsUrl = apiUrl.replace(/^https?/, m => m === 'https' ? 'wss' : 'ws') + '/ws/live-survey';
    await new Promise(resolve => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => { if (ws.readyState !== 1) { LIVE.ws = null; resolve(); } }, 3000);
      ws.onopen  = () => { clearTimeout(timer); LIVE.ws = ws; resolve(); };
      ws.onerror = () => { clearTimeout(timer); LIVE.ws = null; resolve(); };
      ws.onmessage = e => { try { liveOnResult(JSON.parse(e.data)); } catch(_) {} };
      ws.onclose = () => { if (LIVE.active) { LIVE.ws = null; LIVE.inFlight = 0; LIVE.analysing = false; } };
    });
  }

  // Start GPS watch
  if (navigator.geolocation) {
    LIVE.geoWatch = navigator.geolocation.watchPosition(
      liveGpsUpdate,
      err => console.warn('GPS:', err.message),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
  } else {
    document.getElementById('live-gps-status').textContent = 'GPS: not available in this browser';
  }

  LIVE.active = true;
  LIVE.lastAnalysisPos = null;

  // Re-show live video (may be hidden after a previous Stop)
  if (LIVE.stream) {
    const vidEl = document.getElementById('live-cam-video');
    vidEl.srcObject = LIVE.stream;
    vidEl.style.display = 'block';
    document.getElementById('rp-frame-el').style.display = 'none';
    document.getElementById('rp-frame-ph').style.display = 'none';
  }

  document.getElementById('live-dot').classList.add('active');
  document.getElementById('live-status-text').textContent = 'Live';
  document.getElementById('live-start-btn').style.display = 'none';
  document.getElementById('live-stop-btn').style.display  = 'inline-flex';
  document.getElementById('rp-frame-badge').textContent   = 'Live — waiting for GPS...';
  rpSetStage('infer');

  // If "Continuous" mode (0 m), use a time-based interval as fallback
  const distThresh = parseInt(document.getElementById('live-dist-select').value);
  if (distThresh === 0) {
    LIVE._contInterval = setInterval(() => {
      if (LIVE.active) liveCaptureAndSend(LIVE.currentLat, LIVE.currentLng);
    }, 200); // check every 200 ms; in-flight counter inside controls actual rate
  }
}

// ── 5. GPS update callback ───────────────────────────────────
function liveGpsUpdate(pos) {
  const lat = pos.coords.latitude;
  const lng = pos.coords.longitude;
  LIVE.currentLat = lat;
  LIVE.currentLng = lng;

  document.getElementById('live-gps-status').textContent =
    `GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)} ±${Math.round(pos.coords.accuracy)}m`;
  document.getElementById('rp-map-badge').textContent =
    `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

  // Move current position marker on map
  if (RP.map) {
    if (!RP.currentMarker) {
      RP.currentMarker = L.marker([lat, lng], {
        icon: rpMakePinIcon('#e8c84a', true), keyboard: false
      }).addTo(RP.map);
      RP.map.setView([lat, lng], 17);
    } else {
      RP.currentMarker.setLatLng([lat, lng]);
    }
  }

  if (!LIVE.active) return;

  const distThresh = parseInt(document.getElementById('live-dist-select').value);
  if (distThresh === 0) return; // handled by interval in continuous mode

  const moved = LIVE.lastAnalysisPos
    ? haversineMeters(LIVE.lastAnalysisPos, { lat, lng })
    : Infinity;

  if (!LIVE.analysing && moved >= distThresh) {
    LIVE.lastAnalysisPos = { lat, lng };
    liveCaptureAndSend(lat, lng);
  }
}

// ── 6. Capture frame + send for inference ───────────────────
// WebSocket mode: pipelines up to 2 frames concurrently — while the backend
//   processes frame N, frame N+1 is already in transit. This keeps the GPU
//   busy and doubles effective throughput over a single-threaded approach.
// HTTP fallback: stays serial (1 in-flight) to avoid connection saturation.
const _WS_MAX_IN_FLIGHT = 2;
async function liveCaptureAndSend(lat, lng) {
  if (!LIVE.stream) return;
  const useWS  = LIVE.ws && LIVE.ws.readyState === WebSocket.OPEN;
  const maxInF = useWS ? _WS_MAX_IN_FLIGHT : 1;
  if ((LIVE.inFlight || 0) >= maxInF) return;

  LIVE.inFlight = (LIVE.inFlight || 0) + 1;
  LIVE.analysing = true; // keep for GPS-triggered path compatibility

  const vid = document.getElementById('live-cam-video');
  LIVE.captureCtx.drawImage(vid, 0, 0, LIVE.captureCanvas.width, LIVE.captureCanvas.height);
  const frameB64 = LIVE.captureCanvas.toDataURL('image/jpeg', 0.72).split(',')[1];

  const { modelId, conf } = svGetSettings();
  const seq = ++LIVE.frameSeq;

  if (useWS) {
    LIVE.ws.send(JSON.stringify({
      frame_b64: frameB64, model_id: modelId, conf,
      lat, lng, timestamp: Date.now(), seq
    }));
    // liveOnResult called by ws.onmessage; decrements inFlight there
  } else {
    // HTTP fallback — serial, one request at a time
    try {
      const apiUrl = document.getElementById('api-url').value.trim();
      if (!apiUrl) { liveSimulateResult(lat, lng, seq); LIVE.inFlight = Math.max(0, (LIVE.inFlight||1)-1); LIVE.analysing = LIVE.inFlight > 0; return; }
      const blob = await new Promise(res => LIVE.captureCanvas.toBlob(res, 'image/jpeg', 0.72));
      const form = new FormData();
      form.append('file', blob, `live_${seq}.jpg`);
      const resp = await fetch(`${apiUrl}/predict?model_id=${modelId}&conf=${conf}`, {
        method: 'POST', body: form
      });
      const result = await resp.json();
      result.lat = lat; result.lng = lng; result.seq = seq;
      liveOnResult(result);
    } catch(e) {
      console.error('Live capture HTTP error:', e);
      LIVE.inFlight = Math.max(0, (LIVE.inFlight||1)-1);
      LIVE.analysing = LIVE.inFlight > 0;
    }
  }
}

// ── 7. Handle result from backend ───────────────────────────
function liveOnResult(result) {
  LIVE.inFlight  = Math.max(0, (LIVE.inFlight || 1) - 1);
  LIVE.analysing = LIVE.inFlight > 0;
  if (!result || result.error) {
    console.warn('Live inference error:', result?.error);
    return;
  }

  const lat   = result.lat;
  const lng   = result.lng;
  const gpsPt = (lat != null && lng != null) ? { lat, lon: lng } : null;

  // Feed into the existing render pipeline with a GPS override
  rpRenderStreamFrame({
    frame_idx:           LIVE.frameSeq - 1,
    timestamp_sec:       Date.now() / 1000,
    fps:                 0,
    detections:          result.detections || [],
    detection_count:     result.detection_count || 0,
    damage_distribution: result.damage_distribution || {},
    annotated_image_b64: result.annotated_image_b64 || null,
    original_image_b64:  result.original_image_b64  || null,
  }, gpsPt);

  // Show annotated frame over the live feed.
  // Continuous mode (distThresh=0): img overlays the video using z-index — video
  //   is NEVER hidden so drawImage() always captures live frames.
  // Distance mode: video is hidden while the still frame is shown, then restored.
  const imgEl = document.getElementById('rp-frame-el');
  const vidEl = document.getElementById('live-cam-video');
  const distThresh = parseInt(document.getElementById('live-dist-select').value);
  if (result.annotated_image_b64) {
    imgEl.style.display = 'block';
    clearTimeout(LIVE._flashTimer);
    if (distThresh !== 0) vidEl.style.display = 'none'; // distance mode: hide video
    LIVE._flashTimer = setTimeout(() => {
      imgEl.style.display = 'none';
      if (LIVE.active && distThresh !== 0) vidEl.style.display = 'block';
    }, distThresh === 0 ? 900 : 2000);
  }

  // Accumulate into SR for report / AI assistant
  SR.currentFrameResults = (result.detections || []).map(d => ({ ds: d.ds_id, conf: d.confidence, lat, lng }));
  SR.currentFrameBuildings = SR.currentFrameResults.length;
  SR.results = [...SR.currentFrameResults];
  (result.detections || []).forEach(d => {
    SR.aggregateResults.push({ ds: d.ds_id, conf: d.confidence, lat, lng });
    SR.totalBuildings++;
  });
  SR.buildings = SR.currentFrameBuildings;
  SR.imgs++;
}

// ── 8. Simulation fallback (no backend) ─────────────────────
function liveSimulateResult(lat, lng, seq) {
  const mockSet = MOCK[getSurveyModelKey()] || MOCK.yolo11n;
  const dets = mockSet.slice(0, Math.floor(Math.random() * 2) + 1);
  liveOnResult({
    lat, lng, seq,
    detections: dets.map(d => ({ ds_id: d.ds, ds_color: d.c, confidence: d.conf })),
    detection_count: dets.length,
    damage_distribution: {},
    annotated_image_b64: null,
    original_image_b64: null,
  });
}

// ── 9. Stop live survey ──────────────────────────────────────
function liveSurveyStop() {
  LIVE.active = false;

  clearInterval(LIVE._contInterval);
  LIVE._contInterval = null;

  if (LIVE.geoWatch != null) {
    navigator.geolocation.clearWatch(LIVE.geoWatch);
    LIVE.geoWatch = null;
  }
  if (LIVE.ws) { LIVE.ws.close(); LIVE.ws = null; }
  // Camera stream intentionally kept alive — allows pressing Start to resume analysis

  clearTimeout(LIVE._flashTimer);
  // Hide live video; show last annotated frame if one exists
  document.getElementById('live-cam-video').style.display = 'none';
  const imgEl = document.getElementById('rp-frame-el');
  if (imgEl.src && imgEl.src !== window.location.href) imgEl.style.display = 'block';

  document.getElementById('live-dot').classList.remove('active');
  document.getElementById('live-status-text').textContent = LIVE.frameSeq > 0 ? 'Stopped' : 'Ready';
  document.getElementById('live-start-btn').style.display  = 'inline-flex';
  document.getElementById('live-stop-btn').style.display   = 'none';
  document.getElementById('rp-frame-badge').textContent    = `${LIVE.frameSeq} frames analyzed`;
  refreshContextUI();

  // Build replay from stored frames (same as rpStreamComplete)
  if (RV.storedFrames.length) {
    RP.frames = RV.storedFrames.map((f, i) => ({
      file: null, name: `Live Frame ${i+1}`,
      detections: f.detections, annotatedB64: f.annotatedB64,
      originalB64: f.originalB64 || null,
      lat: f.lat, lon: f.lon, hasGps: f.hasGps, ts: f.timestampSec
    }));
    document.getElementById('rp-playbar').style.display = 'flex';
    rpSetResetEnabled(true);
    document.getElementById('rp-scrubber').max   = RV.storedFrames.length - 1;
    document.getElementById('rp-scrubber').value = 0;
    rpFillScrubber(document.getElementById('rp-scrubber'));
    rpSetStage('ready');
    if (RP.mapInited) rpBuildMapOverlays();
    document.getElementById('rp-prog-msg').textContent =
      `Live survey complete — ${RV.storedFrames.length} frames captured`;
    autoWriteReport(SR);
  }
}

// ── Mode toggle — switches between Replay and Live ───
function svSetMode(mode) {
  const rBtn = document.getElementById('sv-mode-replay');
  const lBtn = document.getElementById('sv-mode-live');
  if (!rBtn || !lBtn) return;
  const currentMode = lBtn.classList.contains('active') ? 'live' : 'replay';
  if (mode === currentMode) {
    const hasCurrentData = mode === 'live'
      ? (LIVE.stream || LIVE.active || LIVE.frameSeq > 0 || (RV.storedFrames && RV.storedFrames.length > 0))
      : (RP.frames.length > 0 || RP.currentIdx >= 0 || RP.isVideoMode);
    if (hasCurrentData) {
      const ok = confirm(
        mode === 'live'
          ? 'Restart the current Live session from the beginning?\n\nThis will clear the current live capture state.'
          : 'Restart the current Replay session from the beginning?\n\nThis will clear the current replay session.'
      );
      if (!ok) return;
    }
    if (mode === 'live') {
      liveReset();
      rBtn.classList.remove('active');
      lBtn.classList.add('active');
      liveSurveyInit();
    } else {
      resetReplay();
      rBtn.classList.add('active');
      lBtn.classList.remove('active');
    }
    return;
  }
  if (mode === 'live') {
    // Warn if a replay session has loaded frames that would be lost
    const hasReplayData = RP.frames.length > 0;
    if (hasReplayData) {
      const ok = confirm(
        'Switching to Live mode will close the current Replay session.\n\n' +
        RP.frames.length + ' processed frames will be cleared. Export your data first if needed.\n\nContinue?'
      );
      if (!ok) return;
      resetReplay();
    }
    rBtn.classList.remove('active');
    lBtn.classList.add('active');
    liveSurveyInit();
  } else {
    // Warn if there is an active or recently stopped live session with captured data
    const hasData = (RV.storedFrames && RV.storedFrames.length > 0) || LIVE.active || LIVE.frameSeq > 0;
    if (hasData) {
      const ok = confirm(
        'Switching to Replay mode will end the Live session.\n\n' +
        'All unsaved session data (' + (LIVE.frameSeq || (RV.storedFrames && RV.storedFrames.length) || 0) +
        ' frames) will be cleared. Continue?'
      );
      if (!ok) return;
    }
    lBtn.classList.remove('active');
    rBtn.classList.add('active');
    liveReset();
  }
}

// ── Unified survey reset (works in both Replay and Live modes) ──
function surveyReset() {
  const hasData = RP.frames.length > 0 || RV.storedFrames?.length > 0 || LIVE.frameSeq > 0;
  if (hasData) {
    const ok = confirm('Reset the current survey session?\n\nAll processed frames, map pins, and analysis results will be cleared. This cannot be undone.');
    if (!ok) return;
  }
  if (LIVE.stream || LIVE.active || LIVE.frameSeq > 0) {
    liveReset();
  } else {
    resetReplay();
  }
}

// ── Camera rename ────────────────────────────────────────────
function liveRenameCamera() {
  const sel = document.getElementById('live-cam-select');
  if (!sel || !sel.options.length) return;
  const current = sel.options[sel.selectedIndex].text;
  const name = prompt('Enter a label for this camera source:', current);
  if (name && name.trim()) sel.options[sel.selectedIndex].text = name.trim();
}

// ── 10. Reset — return to upload hero (full teardown) ────────
function liveReset() {
  liveSurveyStop();
  // Kill camera stream fully
  if (LIVE.stream) { LIVE.stream.getTracks().forEach(t => t.stop()); LIVE.stream = null; }
  document.getElementById('live-cam-video').srcObject = null;
  LIVE.frameSeq = 0;
  document.getElementById('live-survey-bar').style.display = 'none';
  document.getElementById('rp-reset-btn').style.display    = 'none';
  document.getElementById('rp-frame-ph').style.display     = 'flex';
  document.getElementById('rp-frame-el').style.display     = 'none';
  resetReplay();
  // Sync mode toggle back to Replay
  const rBtn = document.getElementById('sv-mode-replay');
  const lBtn = document.getElementById('sv-mode-live');
  if (rBtn) rBtn.classList.add('active');
  if (lBtn) lBtn.classList.remove('active');
}

refreshContextUI();
updAsst();

// Close floating map menus when clicking anywhere outside
document.addEventListener('click', (e) => {
  const inPicker = e.target.closest('#rp-layer-picker,#rp-export-menu,#rp-nearby-menu,#rp-dsf-pop,.map-layer-wrap,.map-menu-wrap,.map-fab-group');
  if (!inPicker) rpClosePickers?.();
});

// ── Voice Engine v3 ──────────────────────────────────────────────────────────
// Key improvements over v2:
//   1. Singleton SpeechRecognition — built once, reused forever → browser
//      grants mic permission exactly once per page load, never re-prompts.
//   2. Echo-loop prevention — mic is aborted before TTS starts, restarted
//      only after TTS finishes (+ 450 ms hardware settle delay).
//   3. 5-second silence debounce — final transcript is held for 5 s before
//      being sent to the chat assistant, matching natural speech pauses.
//   4. Chrome hard-timeout resilience — onend auto-reconnects unless the
//      user or TTS caused the stop.
const VoiceEngine = (() => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth     = window.speechSynthesis;

  let _rec        = null;       // SINGLETON — built once, never rebuilt
  let _recRunning = false;      // true while recognition session is active
  let _state      = 'idle';     // 'idle' | 'listening' | 'speaking' | 'processing'
  let _handsFree  = false;
  let _ttsEnabled = false;
  let _ctx        = 'global';   // 'global' | 'geosurvey'
  let _manualStop = false;
  let _audioEl    = null;
  let _sendTimer  = null;       // 5-second silence debounce
  let _micGranted   = false;
  let _micStream    = null;     // keep one live stream to anchor permission for the page session
  let _micDeviceId  = localStorage.getItem('voiceMicDeviceId') || '';
  let _echoUntil    = 0;        // suppress onresult until this timestamp (post-TTS buffer)
  let _keepAlive    = 0;        // timer: preemptive restart before Chrome's 60s hard timeout
  let _narration  = { host:null, spans:[], sentenceRanges:[], sentences:[], active:-1, rafId:0 };

  // ── render ──────────────────────────────────────────────────────────────
  function _setState(s) { _state = s; _render(); }

  function _render() {
    const micB  = document.getElementById('mic-btn');
    const ttsB  = document.getElementById('tts-btn');
    const hfB   = document.getElementById('hf-btn');
    const bar   = document.getElementById('voice-status-bar');
    const vdot  = document.getElementById('vdot');
    const vtxt  = document.getElementById('voice-status-txt');
    const svHfB = document.getElementById('sv-hf-btn');
    const svOvl = document.getElementById('sv-voice-overlay');
    const svWav = document.getElementById('sv-waveform');
    const svSt  = document.getElementById('sv-voice-state');
    const svCmd = document.getElementById('sv-voice-cmd');

    micB?.classList.toggle('recording', _state === 'listening');
    ttsB?.classList.toggle('tts-on', _ttsEnabled);

    const globalHF = _handsFree;
    hfB?.classList.toggle('hf-on', globalHF);
    const hfLbl = hfB?.querySelector('.hf-label');
    if (hfLbl) hfLbl.textContent = globalHF ? 'Voice Control ON' : 'Voice Control';

    const geoHF = _handsFree;
    svHfB?.classList.toggle('hf-on', geoHF);
    const svHfLbl = svHfB?.querySelector('.sv-hf-label');
    if (svHfLbl) svHfLbl.textContent = geoHF ? 'Voice Control ON' : 'Voice Control';

    if (svOvl) {
      svOvl.classList.toggle('hidden', !(geoHF && _ctx === 'geosurvey'));
      if (svWav) {
        svWav.classList.toggle('ve-waving',     _state === 'listening');
        svWav.classList.toggle('ve-processing', _state === 'processing');
      }
      if (svSt) {
        const labels = { idle:'Ready', listening:'Listening', speaking:'Speaking', processing:'Processing…' };
        const cls    = { idle:'vs-idle', listening:'vs-listen', speaking:'vs-speak', processing:'vs-process' };
        svSt.textContent = labels[_state] || 'Ready';
        svSt.className   = 'sv-voice-state ' + (cls[_state] || 'vs-idle');
      }
      if (svCmd && _state === 'idle' && svCmd.textContent.startsWith('"'))
        svCmd.textContent = 'Say a command…';
    }

    const showBar = (_ttsEnabled || _handsFree) && _state !== 'idle';
    if (bar) bar.style.display = showBar ? 'flex' : 'none';
    if (vdot) vdot.className = 'vdot' + (_state === 'listening' ? ' vd-listen' : _state === 'speaking' ? ' vd-speak' : '');
    if (vtxt) vtxt.textContent = { idle:'Ready', listening:'Listening…', speaking:'Speaking…' }[_state] || '';
  }

  function _clearNarration() {
    if (_narration.rafId) { cancelAnimationFrame(_narration.rafId); }
    _narration.spans.forEach(s => s.classList.remove('is-active'));
    _narration = { host:null, spans:[], sentenceRanges:[], sentences:[], active:-1, rafId:0 };
  }

  function _splitSentences(text) {
    const matches = text.match(/[^.!?]+[.!?]+[\])"'`]*\s*|[^.!?]+$/g);
    return (matches && matches.length ? matches : [text]).map(s => s.replace(/\s+/g, ' ')).filter(Boolean);
  }

  function _wrapNarrationSpans(container) {
    if (!container || container.dataset.narrationReady === '1') return;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement?.closest('code,pre,script,style')) return NodeFilter.FILTER_REJECT;
        if (node.parentElement?.classList.contains('asst-sentence')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(node => {
      const parts = _splitSentences(node.nodeValue);
      if (!parts.length) return;
      const frag = document.createDocumentFragment();
      parts.forEach(part => {
        const span = document.createElement('span');
        span.className = 'asst-sentence';
        span.textContent = part;
        frag.appendChild(span);
      });
      node.parentNode?.replaceChild(frag, node);
    });
    container.dataset.narrationReady = '1';
  }

  function _bindNarration(host, text) {
    _clearNarration();
    const bubble = host?.querySelector?.('.cb');
    if (!bubble) return;
    _wrapNarrationSpans(bubble);
    const spans = Array.from(bubble.querySelectorAll('.asst-sentence'));
    if (!spans.length) return;
    // Derive sentences from ACTUAL DOM spans so count always matches spans.length.
    // Then locate each sentence in the plain text for charIndex-based browser TTS.
    const plain = _stripMarkdown(text);
    const sentences = spans.map(s => (s.textContent || '').replace(/\s+/g, ' ').trim());
    let searchFrom = 0;
    const sentenceRanges = sentences.map(s => {
      if (!s) return { start: searchFrom, end: searchFrom };
      const probe = s.slice(0, Math.min(s.length, 25)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rel = plain.slice(searchFrom).search(new RegExp(probe, 'i'));
      const start = rel >= 0 ? searchFrom + rel : searchFrom;
      const end = start + s.length;
      searchFrom = end;
      return { start, end };
    });
    _narration = { host, spans, sentenceRanges, sentences, active:-1, rafId:0 };
  }

  function _activateSentence(index) {
    const { spans } = _narration;
    if (!spans.length || index === _narration.active) return;
    // Only the current sentence is highlighted — spoken text returns to normal
    spans.forEach((s, i) => s.classList.toggle('is-active', i === index));
    _narration.active = index;
    const el = spans[index];
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.bottom > window.innerHeight || r.top < 0) {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  function _completeNarration() {
    // TTS finished — remove all highlights, text stays fully visible
    if (_narration.rafId) { cancelAnimationFrame(_narration.rafId); _narration.rafId = 0; }
    _narration.spans.forEach(s => s.classList.remove('is-active'));
    _narration.active = -1;
  }

  // OpenAI TTS: rAF loop using actual audio.duration + word-count fractions
  // Uses real playback position — far more accurate than setTimeout estimation.
  function _startRafNarration(speed) {
    const { sentences, spans } = _narration;
    if (!sentences.length || !spans.length) return;
    // Word-count proportional fractions: each sentence's share of total speech time
    const words  = sentences.map(s => Math.max((s.match(/\S+/g) || []).length, 1));
    const total  = words.reduce((a, b) => a + b, 0);
    const fracs  = []; let cum = 0; // cumulative fraction at START of each sentence
    words.forEach(w => { fracs.push(cum / total); cum += w; });
    const tick = () => {
      if (!_audioEl || !spans.length) return;
      const dur = _audioEl.duration;
      if (!isNaN(dur) && dur > 0) {
        const frac = Math.min(_audioEl.currentTime / dur, 1);
        let idx = 0;
        for (let i = fracs.length - 1; i >= 0; i--) {
          if (frac >= fracs[i]) { idx = i; break; }
        }
        _activateSentence(Math.min(idx, spans.length - 1));
      }
      if (_audioEl && !_audioEl.paused && !_audioEl.ended) {
        _narration.rafId = requestAnimationFrame(tick);
      }
    };
    _narration.rafId = requestAnimationFrame(tick);
  }

  // ── recognition (SINGLETON) ─────────────────────────────────────────────
  function _buildRec() {
    if (_rec) return _rec; // reuse — NO new permission prompt
    if (!SpeechRec) return null;
    const r = new SpeechRec();
    r.continuous      = true;
    r.interimResults  = true;
    r.maxAlternatives = 1;

    r.onstart = () => {
      _micGranted = true; _recRunning = true; _setState('listening');
      // Preemptively soft-restart at 55s so we control the timing — Chrome's hard
      // timeout at 60s causes an ungraceful end that can trigger a macOS re-prompt.
      clearTimeout(_keepAlive);
      _keepAlive = setTimeout(() => {
        if (_recRunning && _handsFree && _state !== 'speaking') {
          _manualStop = false; // flag so onend knows to restart
          try { _rec.stop(); } catch(_) {}
        }
      }, 55000);
    };

    r.onresult = ev => {
      if (_state === 'speaking') return;           // hard gate during TTS
      if (Date.now() < _echoUntil) return;         // post-TTS echo flush buffer
      let final = '', interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        ev.results[i].isFinal
          ? (final   += ev.results[i][0].transcript)
          : (interim += ev.results[i][0].transcript);
      }
      // Re-derive current page context at result time, not mic-start time.
      // Prevents stale _ctx routing echo to the wrong page handler when user navigates.
      const liveCtx = document.getElementById('v-replay')?.classList.contains('hidden') ? 'global' : 'geosurvey';
      const inp = document.getElementById('chat-in');
      if (inp && (final || interim) && liveCtx === 'global') { inp.value = final || interim; autoResizeChatInput(inp); }
      const svCmd = document.getElementById('sv-voice-cmd');
      if (svCmd && (final || interim))
        svCmd.textContent = '"' + (final || interim).trim() + '"';

      if (final) {
        _setState('processing');
        if (liveCtx === 'geosurvey') {
          Promise.resolve(GeoVoice.handle(final.trim())).then(() => {
            if (_state === 'processing') _setState('listening');
          });
        } else if (_handsFree) {
          Promise.resolve(GeoVoice.route(final.trim(), { allowAssistant: true })).then((routed) => {
            if (routed !== 'none') {
              if (_state === 'processing') _setState('listening');
              return;
            }
            // 5-second silence debounce — send only after user stops talking.
            // Guard at fire time: don't send if TTS is speaking or echo window is active.
            clearTimeout(_sendTimer);
            _sendTimer = setTimeout(() => {
              if (_state === 'speaking' || Date.now() < _echoUntil) return;
              const i2 = document.getElementById('chat-in');
              if (i2?.value.trim()) sendMsg();
              if (_state === 'processing') _setState('listening');
            }, 5000);
          });
        }
      }
    };

    r.onerror = ev => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return; // silent
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        _micGranted = false;
        _handsFree = false;
        _ttsEnabled = false;
      }
      _recRunning = false;
      _setState('idle');
      _render();
    };

    // onend fires on Chrome's hard timeout or explicit stop() — NOT on abort anymore
    // (we no longer abort during TTS, so this only fires on timeout or manual stop)
    r.onend = () => {
      _recRunning = false;
      if (_manualStop) { _setState('idle'); return; }
      if (_state === 'speaking') return; // TTS active — _afterSpeak will restart
      if (_handsFree) setTimeout(_safeStart, 300); // silent timeout reconnect
      else _setState('idle');
    };

    _rec = r;
    return r;
  }

  function _safeStart() {
    if (_recRunning || !_rec) return;
    try {
      _rec.lang = document.getElementById('voice-lang')?.value || 'en-US';
      _rec.start();
    } catch(e) { _recRunning = false; }
  }

  function _releaseMicStream() {
    if (_micStream) {
      _micStream.getTracks().forEach(t => t.stop());
      _micStream = null;
    }
    _micGranted = false;
  }

  function _getMicConstraints() {
    const base = { echoCancellation:true, noiseSuppression:true, autoGainControl:true };
    return _micDeviceId ? { ...base, deviceId:{ exact:_micDeviceId } } : base;
  }

  async function _populateMicrophones() {
    const sel  = document.getElementById('voice-mic');
    const note = document.getElementById('voice-mic-note');
    if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter(d => d.kind === 'audioinput');
      sel.innerHTML = '<option value="">Default microphone</option>' +
        mics.map((mic, i) => `<option value="${mic.deviceId}">${mic.label || 'Microphone ' + (i + 1)}</option>`).join('');
      if (_micDeviceId && mics.some(m => m.deviceId === _micDeviceId)) sel.value = _micDeviceId;
      if (note) {
        note.textContent = mics.length
          ? 'Voice control will remember the selected microphone in this browser.'
          : 'Grant microphone access once to load your available microphones.';
      }
    } catch (_) {}
  }

  async function _ensureMicPermission() {
    if (_micStream?.active) {
      _micGranted = true;
      return true;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not support microphone access for voice control.');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio:_getMicConstraints() });
      if (_micStream && _micStream !== stream) _micStream.getTracks().forEach(t => t.stop());
      _micStream = stream;
      _micGranted = true;
      // Watch each track — if the OS or browser ends it externally (hardware disconnect,
      // tab backgrounded on mobile, permission revoked), clear the stale reference.
      // The next voice toggle will then re-acquire silently (no prompt if still granted).
      stream.getTracks().forEach(t => {
        t.onended = () => { if (_micStream === stream) { _micStream = null; _micGranted = false; } };
      });
      const picked = stream.getAudioTracks?.()[0]?.getSettings?.().deviceId;
      if (picked) {
        _micDeviceId = picked;
        localStorage.setItem('voiceMicDeviceId', picked);
      }
      await _populateMicrophones();
    } catch (e) {
      if (e?.name === 'NotAllowedError') throw new Error('Microphone access was denied. Allow it in your browser settings.');
      if (e?.name === 'NotFoundError') throw new Error('No microphone was found on this device.');
      if (e?.name === 'OverconstrainedError') {
        _micDeviceId = '';
        localStorage.removeItem('voiceMicDeviceId');
        throw new Error('The selected microphone is no longer available. Choose another microphone and try again.');
      }
      throw e;
    }
    return true;
  }

  // Proactively acquire the stream if permission is already granted so the first
  // voice button press is instant with no permission delay or dialog.
  async function _warmMicPermission() {
    try {
      const status = await navigator.permissions?.query({ name: 'microphone' });
      if (!status) return;
      if (status.state === 'granted') {
        await _ensureMicPermission().catch(() => {});
      }
      // Keep UI in sync if the user revokes permission in browser settings mid-session.
      status.onchange = () => {
        if (status.state === 'denied') {
          _micGranted = false;
          _releaseMicStream();
          if (_handsFree || _ttsEnabled) {
            _handsFree = false; _ttsEnabled = false;
            _stopListening(true);
            _render();
          }
        } else if (status.state === 'granted' && (_handsFree || _ttsEnabled)) {
          // Permission re-granted — silently re-acquire so voice resumes
          void _ensureMicPermission().catch(() => {});
        }
      };
    } catch (_) {} // permissions API not available in this browser — safe to ignore
  }

  async function _startListening() {
    if (!SpeechRec) { alert('Speech recognition requires Chrome or Edge.'); return; }
    _manualStop = false;
    try {
      await _ensureMicPermission();
    } catch (e) {
      alert('Microphone permission denied: ' + (e?.message || 'Unable to access microphone.'));
      _handsFree = false;
      _ttsEnabled = false;
      _setState('idle');
      _render();
      return;
    }
    _buildRec(); // ensure singleton exists
    _safeStart();
  }

  function _stopListening(manual = true) {
    _manualStop = manual;
    clearTimeout(_sendTimer);
    clearTimeout(_keepAlive);
    try {
      if (manual) _rec?.stop();
      else _rec?.abort();
    } catch(e) {}
    _recRunning = false;
    _setState('idle');
  }

  // ── TTS ─────────────────────────────────────────────────────────────────
  function _stripMarkdown(md) {
    return md
      .replace(/#{1,6}\s/g,         '')
      .replace(/\*\*(.+?)\*\*/gs,   '$1')
      .replace(/\*(.+?)\*/gs,       '$1')
      .replace(/`(.+?)`/gs,         '$1')
      .replace(/\[(.+?)\]\(.+?\)/g, '$1')
      .replace(/<[^>]+>/g,          '')
      .replace(/\n+/g,              ' ')
      .trim();
  }

  function _afterSpeak() {
    _completeNarration();
    // In hands-free mode: cancel any pending auto-send and clear the input so
    // echo text that slips past the guard cannot become the next prompt.
    if (_handsFree) {
      clearTimeout(_sendTimer);
      _sendTimer = null;
      const inp = document.getElementById('chat-in');
      if (inp) { inp.value = ''; autoResizeChatInput(inp); }
    }
    // Block onresult for 2.5s after TTS ends — Chrome's speech pipeline can
    // buffer TTS audio for up to ~2s after playback stops and fire it as a final
    // result, causing the read-aloud text to become the next user message.
    _echoUntil = Date.now() + 2500;
    _setState(_handsFree ? 'listening' : 'idle');
    if (_handsFree && !_recRunning) setTimeout(_safeStart, 200);
  }

  async function _speak(text, messageEl = null) {
    if (!_ttsEnabled && !_handsFree) return;
    const plain = _stripMarkdown(text);
    if (!plain) { _afterSpeak(); return; }
    if (messageEl) _bindNarration(messageEl, text);

    // Set speaking state FIRST — this gates onresult so no TTS echo is processed.
    // We do NOT abort recognition: aborting + restarting is what causes repeated
    // permission prompts. Chrome's hardware AEC prevents mic capture of speaker audio.
    _setState('speaking');

    const engine = document.getElementById('tts-engine')?.value || 'browser';
    const oaKey  = S.keys?.openai || document.getElementById('k-openai')?.value?.trim() || '';
    if (engine === 'openai' && oaKey) {
      const ok = await _speakOpenAI(plain, oaKey);
      if (ok) return;
    }
    _speakBrowser(plain);
  }

  async function _speakOpenAI(text, key) {
    let url;
    try {
      const voice = document.getElementById('tts-voice-openai')?.value || 'nova';
      const speed = parseFloat(document.getElementById('tts-rate')?.value || '1.0');
      const resp  = await fetch('https://api.openai.com/v1/audio/speech', {
        method:  'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'tts-1', input: text, voice, speed }),
      });
      if (!resp.ok) return false;
      url = URL.createObjectURL(await resp.blob());
      _audioEl = new Audio(url);
      _audioEl.onplay = () => _startRafNarration(speed);
      _audioEl.onended = _audioEl.onerror = () => {
        URL.revokeObjectURL(url); _audioEl = null; _afterSpeak();
      };
      await _audioEl.play();
      return true;
    } catch {
      // play() was rejected or fetch failed — detach handlers so _afterSpeak
      // cannot fire from the orphaned audio element while browser TTS takes over.
      if (_audioEl) { _audioEl.onended = _audioEl.onerror = null; _audioEl = null; }
      if (url) URL.revokeObjectURL(url);
      return false;
    }
  }

  function _speakBrowser(text) {
    if (!synth) { _afterSpeak(); return; }
    synth.cancel();
    const utt   = new SpeechSynthesisUtterance(text);
    utt.rate    = parseFloat(document.getElementById('tts-rate')?.value  || '1.0');
    utt.pitch   = parseFloat(document.getElementById('tts-pitch')?.value || '1.0');
    const vName = document.getElementById('tts-voice')?.value;
    if (vName) { const v = synth.getVoices().find(v => v.name === vName); if (v) utt.voice = v; }
    utt.onstart = () => _activateSentence(0);
    utt.onboundary = ev => {
      if (ev.charIndex == null || !_narration.sentenceRanges.length) return;
      // Map charIndex (position in plain text) to sentence span index
      const ci = ev.charIndex;
      let idx = 0;
      for (let i = _narration.sentenceRanges.length - 1; i >= 0; i--) {
        if (ci >= _narration.sentenceRanges[i].start) { idx = i; break; }
      }
      _activateSentence(Math.min(idx, _narration.spans.length - 1));
    };
    utt.onend = utt.onerror = _afterSpeak;
    synth.speak(utt);
  }

  function _populateVoices() {
    const sel = document.getElementById('tts-voice');
    if (!sel || !synth) return;
    sel.innerHTML = '<option value="">System default</option>' +
      synth.getVoices().filter(v => v.lang.startsWith('en'))
           .map(v => `<option value="${v.name}">${v.name} (${v.lang})</option>`).join('');
  }

  // ── public API ───────────────────────────────────────────────────────────
  return {
    toggleMic() {
      if (_state === 'listening') _stopListening(true);
      else {
        _ctx = document.getElementById('v-replay')?.classList.contains('hidden') ? 'global' : 'geosurvey';
        void _startListening();
      }
    },
    toggleTTS()  { _ttsEnabled = !_ttsEnabled; _render(); },
    toggleHandsFree(ctx = 'global') {
      const prevCtx = _ctx;
      const switchingContext = _handsFree && prevCtx !== ctx;
      const turningOff = _handsFree && prevCtx === ctx;
      _handsFree  = !turningOff;
      _ttsEnabled = _handsFree;
      _ctx        = ctx;
      if (_handsFree) {
        if (switchingContext) {
          _render();
          if (!_recRunning && _state !== 'speaking') void _startListening();
        } else {
          void _startListening();
        }
      } else {
        _stopListening(true);
        if (_audioEl) { _audioEl.pause(); _audioEl = null; }
        synth?.cancel();
      }
      _render();
    },
    async changeMicrophone(deviceId = '') {
      if (deviceId === _micDeviceId) return;
      _micDeviceId = deviceId || '';
      if (_micDeviceId) localStorage.setItem('voiceMicDeviceId', _micDeviceId);
      else localStorage.removeItem('voiceMicDeviceId');
      _releaseMicStream();
      if (_recRunning) _stopListening(false);
      if (_handsFree) await _startListening();
      else await _populateMicrophones();
    },
    onAssistantReply(text, messageEl = null) {
      if (_ttsEnabled || (_handsFree && _ctx === 'global')) _speak(text, messageEl);
      else if (_state !== 'idle') _setState('idle');
    },
    speakConfirm(text) { if (_handsFree || _ttsEnabled) _speak(text); },
    stop() {
      _handsFree = false; _ttsEnabled = false;
      _stopListening(true);
      _audioEl?.pause(); _audioEl = null;
      synth?.cancel();
      _setState('idle');
    },
    init() {
      if (synth) { synth.onvoiceschanged = _populateVoices; _populateVoices(); }
      void _populateMicrophones();
      navigator.mediaDevices?.addEventListener?.('devicechange', () => { void _populateMicrophones(); });
      window.addEventListener('pagehide', _releaseMicStream);
      // Pre-warm: acquire stream silently if permission already granted so first
      // voice button press needs no permission delay or dialog in this session.
      void _warmMicPermission();
      _render();
      // Voice overlay drag-to-reposition (mouse + touch)
      // On first drag we pin to pixel coords so transform doesn't fight the CSS centering.
      // Double-click resets to default (bottom:36px, centered).
      (function() {
        const overlay = document.getElementById('sv-voice-overlay');
        const pill    = document.getElementById('sv-voice-pill-drag');
        if (!overlay || !pill) return;
        let sx, sy, dragging = false, pinned = false;
        function pin() {
          if (pinned) return;
          const r = overlay.getBoundingClientRect();
          overlay.style.left      = r.left + 'px';
          overlay.style.top       = r.top  + 'px';
          overlay.style.bottom    = 'auto';
          overlay.style.transform = 'none';
          pinned = true;
        }
        function onMove(e) {
          if (!dragging) return;
          const cx = e.touches ? e.touches[0].clientX : e.clientX;
          const cy = e.touches ? e.touches[0].clientY : e.clientY;
          overlay.style.left = (parseFloat(overlay.style.left) + cx - sx) + 'px';
          overlay.style.top  = (parseFloat(overlay.style.top)  + cy - sy) + 'px';
          sx = cx; sy = cy;
        }
        function onUp() {
          dragging = false;
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup',   onUp);
          document.removeEventListener('touchmove', onMove);
          document.removeEventListener('touchend',  onUp);
        }
        function start(e) {
          if (e.target.closest('.sv-voice-close,.sv-chip,.sv-help-item,.sv-help-close,.sv-cmd-chips,.sv-help-sheet')) return;
          pin();
          dragging = true;
          sx = e.touches ? e.touches[0].clientX : e.clientX;
          sy = e.touches ? e.touches[0].clientY : e.clientY;
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup',   onUp);
          document.addEventListener('touchmove', onMove, { passive: false });
          document.addEventListener('touchend',  onUp);
          e.preventDefault();
        }
        pill.addEventListener('mousedown',  start);
        pill.addEventListener('touchstart', start, { passive: false });
        pill.addEventListener('dblclick', e => {
          if (e.target.closest('.sv-voice-close')) return;
          overlay.style.cssText = ''; // wipe inline styles → CSS defaults restore
          pinned = false;
        });
      })();
    },
  };
})();

const VoiceCommandRegistry = (() => {
  const commands = new Map();
  const STOP = new Set(['the','a','an','to','for','please','me','my','this','that','page','view']);

  function normalize(text = '') {
    return text.toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokens(text = '') {
    return normalize(text).split(' ').filter(Boolean).filter(t => !STOP.has(t));
  }

  function toList(value) {
    if (Array.isArray(value)) return value.filter(Boolean);
    if (typeof value === 'string') return value.split('|').map(v => v.trim()).filter(Boolean);
    return [];
  }

  function deriveSpeak(el, aliases = []) {
    const explicit = el.getAttribute('data-voice-confirm');
    if (explicit) return explicit.trim();
    const title = (el.getAttribute('title') || '').trim();
    const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
    const fallback = aliases[0] || '';
    const candidate = title || text || fallback;
    if (candidate.split(/\s+/).length <= 1 || candidate.length < 8) return fallback || candidate;
    return candidate;
  }

  function mergeCommand(existing, incoming) {
    const aliases = [...new Set([...(existing.aliases || []), ...(incoming.aliases || [])])];
    return {
      ...existing,
      ...incoming,
      aliases,
      contexts: incoming.contexts || existing.contexts,
      category: incoming.category || existing.category,
      speak: incoming.speak || existing.speak,
      handler: incoming.handler || existing.handler,
      pattern: incoming.pattern || existing.pattern,
      parse: incoming.parse || existing.parse,
      canRun: incoming.canRun || existing.canRun,
      isActive: incoming.isActive || existing.isActive,
      llm: incoming.llm === false ? false : existing.llm !== false,
      priority: Math.max(existing.priority || 0, incoming.priority || 0),
    };
  }

  function register(command) {
    if (!command?.id) return;
    const normalized = {
      ...command,
      aliases: toList(command.aliases),
      contexts: toList(command.contexts).length ? toList(command.contexts) : ['global', 'geosurvey'],
      canRun: command.canRun,
      isActive: command.isActive,
      llm: command.llm !== false,
      priority: command.priority || 0,
    };
    commands.set(command.id, commands.has(command.id) ? mergeCommand(commands.get(command.id), normalized) : normalized);
  }

  function registerMany(list = []) { list.forEach(register); }

  function inContext(command, context) {
    return !context || !command.contexts?.length || command.contexts.includes(context) || command.contexts.includes('any');
  }

  function scoreAlias(inputNorm, inputTokens, alias) {
    const aliasNorm = normalize(alias);
    if (!aliasNorm) return 0;
    if (inputNorm === aliasNorm) return 1200 + aliasNorm.length;
    if (inputNorm.includes(aliasNorm)) return 1000 + aliasNorm.length;
    const aliasTokens = tokens(aliasNorm);
    if (!aliasTokens.length || !inputTokens.length) return 0;
    const shared = aliasTokens.filter(token => inputTokens.includes(token)).length;
    if (!shared) return 0;
    const containsAll = aliasTokens.every(token => inputTokens.includes(token));
    if (containsAll) return 820 + aliasTokens.length * 20;
    const ratio = shared / Math.max(aliasTokens.length, inputTokens.length);
    return ratio >= 0.6 ? Math.round(700 + ratio * 100) : 0;
  }

  function match(transcript, opts = {}) {
    const text = transcript.trim();
    if (!text) return null;
    const context = opts.context || 'global';
    const inputNorm = normalize(text);
    const inputTokens = tokens(text);
    let best = null;

    for (const command of commands.values()) {
      if (!inContext(command, context)) continue;

      if (command.pattern) {
        const m = text.match(command.pattern);
        if (m) {
          const score = 1500 + (command.priority || 0);
          if (!best || score > best.score) {
            best = {
              intent: command.id,
              params: command.parse ? command.parse(m) : {},
              speak: command.speak || '',
              score,
              command,
            };
          }
        }
      }

      for (const alias of command.aliases || []) {
        const aliasScore = scoreAlias(inputNorm, inputTokens, alias);
        const score = aliasScore > 0 ? aliasScore + (command.priority || 0) : 0;
        if (score && (!best || score > best.score)) {
          best = {
            intent: command.id,
            params: {},
            speak: command.speak || '',
            score,
            command,
          };
        }
      }
    }
    return best;
  }

  function syncFromDOM(root = document) {
    root.querySelectorAll('[data-voice]').forEach((el, index) => {
      const aliases = toList(el.getAttribute('data-voice'));
      if (!aliases.length) return;
      const contexts = toList(el.getAttribute('data-voice-context'));
      const id = el.getAttribute('data-voice-id') || el.id || `voice-dom-${index}`;
      const speak = deriveSpeak(el, aliases);
      const category = el.getAttribute('data-voice-category') || 'DOM';
      const existing = commands.get(id);
      register({
        id,
        aliases,
        contexts,
        category: existing?.category || category,
        speak,
        llm: true,
        canRun: existing?.canRun || (() => !el.disabled),
        isActive: existing?.isActive || (() => {
          if ('value' in el && (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'radio')) {
            return !!el.checked;
          }
          return el.classList.contains('active')
            || el.classList.contains('on')
            || el.classList.contains('playing')
            || el.getAttribute('aria-pressed') === 'true';
        }),
        handler: existing?.handler || (() => {
          if (typeof el.click === 'function') el.click();
          return speak;
        })
      });
    });
  }

  function llmCatalog(context = 'geosurvey') {
    const groups = new Map();
    for (const command of commands.values()) {
      if (!command.llm || !inContext(command, context)) continue;
      const group = command.category || 'GENERAL';
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(command.id);
    }
    return [...groups.entries()].map(([group, ids]) => `${group}: ${ids.join(', ')}`).join('\n');
  }

  function examples(context = 'geosurvey', limit = 8) {
    const out = [];
    for (const command of commands.values()) {
      if (!inContext(command, context)) continue;
      const sample = command.aliases?.[0];
      if (sample) out.push(sample);
      if (out.length >= limit) break;
    }
    return out;
  }

  function grouped(context = 'geosurvey', perGroup = Infinity) {
    const groups = new Map();
    const seenSamples = new Set();
    for (const command of commands.values()) {
      if (!inContext(command, context)) continue;
      const group = command.category || 'GENERAL';
      if (!groups.has(group)) groups.set(group, []);
      const sample = command.aliases?.[0];
      if (!sample) continue;
      const sampleKey = normalize(sample);
      if (seenSamples.has(sampleKey)) continue;
      if (groups.get(group).some(item => item.sample === sample)) continue;
      if (groups.get(group).length >= perGroup) continue;
      seenSamples.add(sampleKey);
      groups.get(group).push({ id: command.id, sample });
    }
    return [...groups.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([group, items]) => ({ group, items }));
  }

  function get(id) { return commands.get(id) || null; }

  return { register, registerMany, match, syncFromDOM, llmCatalog, examples, grouped, get };
})();

// ── GeoVoice – reusable command bus with DOM command discovery ─────────────
const GeoVoice = (() => {
  const MISS_KEY = 'voiceCommandMisses';
  const MAX_MISSES = 8;
  let _missStreak = 0;
  const QUESTION_PATTERNS = [
    /^(what|why|how|when|who|explain|compare|describe|tell me|summarize|analyze|list|show me|is (there|it)|are there|does|did)\b/i,
    /\b(what|why|how)\s+(is|are|does|do|was|were)\s+/i,
    /^can you\s+(explain|compare|summarize|analyze|describe|list|tell me)\b/i,
  ];
  const NON_COMMAND_CHECKS = [
    /^can you hear me\b/i,
    /^do you hear me\b/i,
    /^are you there\b/i,
    /^hello\b/i,
    /^hi\b/i,
    /^testing\b/i,
    /^test\b/i,
  ];

  const ACTIONS = {
    nav_next:         () => { rpJumpFrame('next'); return 'Next frame'; },
    nav_prev:         () => { rpJumpFrame('prev'); return 'Previous frame'; },
    nav_first:        () => { rpJumpFrame('first'); return 'First frame'; },
    nav_last:         () => { rpJumpFrame('last'); return 'Last frame'; },
    nav_goto:         (p) => { const n = Math.max(0, (p.frame || 1) - 1); rpShowFrame?.(n); return `Frame ${n + 1}`; },
    nav_play:         () => {
      if (!RP.playing) rpTogglePlay?.();
      return 'Playback started';
    },
    nav_pause:        () => {
      if (RP.playing) rpTogglePlay?.();
      return 'Playback paused';
    },
    nav_speed_up:     () => {
      const sel = document.getElementById('rp-speed');
      if (!sel) return 'Playback speed unavailable';
      const next = Math.min(sel.selectedIndex + 1, sel.options.length - 1);
      sel.selectedIndex = next;
      rpSetSpeed?.(sel.value);
      return `Playback speed increased to ${sel.options[next].text}`;
    },
    nav_speed_down:   () => {
      const sel = document.getElementById('rp-speed');
      if (!sel) return 'Playback speed unavailable';
      const next = Math.max(sel.selectedIndex - 1, 0);
      sel.selectedIndex = next;
      rpSetSpeed?.(sel.value);
      return `Playback speed decreased to ${sel.options[next].text}`;
    },
    analyze:          () => { rpRunVLM?.(); return 'Analyzing the current frame'; },
    map_satellite:    () => { rpSetTileLayer?.('satellite'); return 'Satellite view'; },
    map_standard:     () => { rpSetTileLayer?.('street'); return 'Standard view'; },
    map_hybrid:       () => { rpSetTileLayer?.('hybrid'); return 'Hybrid view'; },
    map_zoom_in:      () => { RP.map?.zoomIn(); return 'Zoomed in'; },
    map_zoom_out:     () => { RP.map?.zoomOut(); return 'Zoomed out'; },
    map_zoom_in2:     () => { RP.map?.zoomIn(); RP.map?.zoomIn(); return 'Zoomed in'; },
    map_zoom_out2:    () => { RP.map?.zoomOut(); RP.map?.zoomOut(); return 'Zoomed out'; },
    map_my_location:  () => { navigator.geolocation?.getCurrentPosition(p => RP.map?.setView([p.coords.latitude, p.coords.longitude], 16)); return 'Showing your location'; },
    map_fit_all:      () => { const pins = RP.markers; if (pins?.length) { const g = L.featureGroup(pins); RP.map?.fitBounds(g.getBounds().pad(.1)); } return 'Showing all damage sites'; },
    map_layer_menu:   () => {
      rpToggleLayerPicker?.(null);
      return document.getElementById('rp-layer-picker')?.classList.contains('hidden') ? 'Map layers closed' : 'Map layers opened';
    },
    map_dsfilter:     () => {
      rpToggleDSFilterMenu?.(null);
      return document.getElementById('rp-dsf-pop')?.classList.contains('hidden') ? 'Damage filter closed' : 'Damage filter opened';
    },
    map_hull:         () => { document.getElementById('rp-hull-btn')?.click(); return 'Perimeter toggled'; },
    map_export:       () => {
      rpToggleExportMenu?.(null);
      return document.getElementById('rp-export-menu')?.classList.contains('hidden') ? 'Export options closed' : 'Export options opened';
    },
    map_fullscreen:   () => { rpToggleFullscreen?.(); return 'Fullscreen toggled'; },
    filter_critical:  () => {
      document.getElementById('rp-dsf-pop')?.classList.remove('hidden');
      rpSetDSPreset?.('crit');
      return 'Showing critical damage';
    },
    filter_all:       () => {
      document.getElementById('rp-dsf-pop')?.classList.remove('hidden');
      rpSetDSPreset?.('all');
      return 'Showing all damage states';
    },
    nearby_hospitals: () => { rpFindNearby?.('hospital'); return 'Searching hospitals nearby'; },
    nearby_shelters:  () => { rpFindNearby?.('shelter'); return 'Searching shelters nearby'; },
    nearby_schools:   () => { rpFindNearby?.('emergency_mgmt'); return 'Searching emergency management'; },
    nearby_police:    () => { rpFindNearby?.('police'); return 'Searching police stations'; },
    nearby_fire:      () => { rpFindNearby?.('fire_station'); return 'Searching fire stations'; },
    nearby_pharmacies:() => { rpFindNearby?.('grocery'); return 'Searching supply stores'; },
    nearby_fema:      () => { rpFindNearby?.('fema'); return 'Searching FEMA offices'; },
    nearby_fuel:      () => { rpFindNearby?.('fuel'); return 'Searching gas stations'; },
    nearby_hotel:     () => { rpFindNearby?.('hotel'); return 'Searching hotels'; },
    nearby_parking:   () => { rpFindNearby?.('parking'); return 'Searching parking'; },
    nearby_grocery:   () => { rpFindNearby?.('grocery'); return 'Searching grocery stores'; },
    nearby_restaurant:() => { rpFindNearby?.('restaurant'); return 'Searching restaurants'; },
    nearby_open:      () => { rpToggleNearbyMenu?.(null); return 'Nearby search'; },
    nearby_clear:     () => rpClearNearby?.() ? 'Nearby results cleared' : 'Nearby results unchanged',
    dir_open:         () => {
      const panel = document.getElementById('rp-dir-panel');
      if (panel?.classList.contains('hidden')) {
        rpOpenDirections?.();
        return 'Directions opened';
      }
      rpCloseDirections?.();
      return 'Directions closed';
    },
    dir_from_gps:     () => { rpDirFromMyLocation?.(); return 'Start set to your location'; },
    dir_to_gps:       () => { rpDirToMyLocation?.(); return 'Destination set to your location'; },
    dir_clear:        () => { rpResetDirections?.(); return 'Route cleared'; },
    dir_to_hospital:  () => { rpFindNearby?.('hospital'); setTimeout(() => rpOpenDirections?.(), 600); return 'Finding nearest hospital'; },
    dir_to_shelter:   () => { rpFindNearby?.('shelter'); setTimeout(() => rpOpenDirections?.(), 600); return 'Finding nearest shelter'; },
    dir_mode_driving: () => { rpOpenDirections?.(); rpDirMode?.('driving'); return 'Directions set to driving mode'; },
    dir_mode_walking: () => { rpOpenDirections?.(); rpDirMode?.('walking'); return 'Directions set to walking mode'; },
    dir_mode_cycling: () => { rpOpenDirections?.(); rpDirMode?.('cycling'); return 'Directions set to cycling mode'; },
    mode_replay:      () => { svSetMode?.('replay'); return 'Switched to replay mode'; },
    mode_live:        () => { svSetMode?.('live'); return 'Switched to live mode'; },
    live_start:       async () => {
      if (!document.getElementById('sv-mode-live')?.classList.contains('active')) {
        const hasReplayData = RP.frames.length > 0;
        if (hasReplayData) {
          const ok = confirm(
            'Switching to Live mode will close the current Replay session.\n\n' +
            RP.frames.length + ' processed frames will be cleared. Export your data first if needed.\n\nContinue?'
          );
          if (!ok) return '';
          resetReplay();
        }
        document.getElementById('sv-mode-replay')?.classList.remove('active');
        document.getElementById('sv-mode-live')?.classList.add('active');
        await liveSurveyInit?.();
      }
      if (!LIVE.active) liveSurveyStart?.();
      return 'Live survey started';
    },
    live_stop:        () => { liveSurveyStop?.(); return 'Live survey stopped'; },
    vlm_toggle:       () => {
      svToggleVLM?.();
      return svVlmOn ? 'Multimodal AI on' : 'Multimodal AI off';
    },
    ai_panel_expand:  () => {
      if (document.getElementById('rp-ai-col')?.classList.contains('ai-collapsed')) rpToggleAIPanel?.();
      return 'AI panel expanded';
    },
    ai_panel_collapse:() => {
      if (!document.getElementById('rp-ai-col')?.classList.contains('ai-collapsed')) rpToggleAIPanel?.();
      return 'AI panel collapsed';
    },
    asst_claude:      () => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'claude'; updAsst?.(); } return 'Assistant switched to Claude'; },
    asst_gpt:         () => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'gpt4o'; updAsst?.(); } return 'Assistant switched to GPT-4o'; },
    asst_gemini:      () => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'gemini'; updAsst?.(); } return 'Assistant switched to Gemini'; },
    asst_grok:        () => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'grok'; updAsst?.(); } return 'Assistant switched to Grok'; },
    asst_ollama:      () => { const s = document.getElementById('asst-sel'); if (s) { s.value = `ollama:${OLLAMA_MODEL_DEFAULT}`; updAsst?.(); } return 'Assistant switched to Ollama'; },
    asst_llava:       () => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'ollama:llava:13b'; updAsst?.(); } return 'Assistant switched to LLaVA 13B'; },
    asst_llama_vision:() => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'ollama:llava:13b'; updAsst?.(); } return 'Assistant switched to Llama 3.2 Vision 11B'; },
    asst_qwen:        () => { const s = document.getElementById('asst-sel'); if (s) { s.value = 'ollama:qwen3.5:9b'; updAsst?.(); } return 'Assistant switched to Qwen 3.5 9B'; },
    voice_help_on:    (p) => { _showHelp(p?.context || 'geosurvey'); return 'Voice help is open. Say any command or tap one below.'; },
    voice_help_off:   () => { _hideHelp(); return 'Voice help closed'; },
    voice_off:        () => { VoiceEngine.stop(); return ''; },
    assistant_question: () => null,
  };

  function define(id, aliases, extra = {}) {
    return {
      id,
      aliases,
      contexts: extra.contexts || ['geosurvey'],
      category: extra.category || 'GENERAL',
      speak: extra.speak || '',
      llm: extra.llm !== false,
      pattern: extra.pattern,
      parse: extra.parse,
      canRun: extra.canRun,
      isActive: extra.isActive,
      priority: extra.priority || 0,
      handler: extra.handler || ((params) => ACTIONS[id]?.(params))
    };
  }

  const hasMap = () => !!RP.map;
  const hasSurveyFrames = () => !!RP.map && RP.frames.length > 0;

  VoiceCommandRegistry.registerMany([
    define('nav_next', ['next frame', 'forward frame', 'advance frame'], { category: 'NAVIGATION' }),
    define('nav_prev', ['previous frame', 'go back', 'back frame'], { category: 'NAVIGATION' }),
    define('nav_first', ['first frame', 'start frame', 'beginning'], { category: 'NAVIGATION' }),
    define('nav_last', ['last frame', 'final frame', 'end frame'], { category: 'NAVIGATION' }),
    define('nav_goto', ['go to frame', 'jump to frame', 'show frame'], { category: 'NAVIGATION', pattern: /\b(?:go to|jump to|show|frame)\s+(\d+)\b/i, parse: m => ({ frame: parseInt(m[1], 10) }), priority: 120 }),
    define('nav_play', ['start playback', 'resume playback', 'play'], { category: 'NAVIGATION' }),
    define('nav_pause', ['pause playback', 'pause', 'stop playing'], { category: 'NAVIGATION' }),
    define('nav_speed_up', ['increase playback speed', 'speed up playback', 'faster playback'], { category: 'NAVIGATION', canRun: hasSurveyFrames }),
    define('nav_speed_down', ['decrease playback speed', 'slow down playback', 'slower playback'], { category: 'NAVIGATION', canRun: hasSurveyFrames }),
    define('analyze', ['analyze current frame', 'run ai assessment', 'analyze frame', 'run inference'], {
      category: 'ANALYSIS',
      canRun: () => svVlmOn,
      isActive: () => svVlmOn
    }),
    define('map_layer_menu', ['change map layer', 'open map layers', 'map layers'], { category: 'MAP', canRun: hasMap, isActive: () => !document.getElementById('rp-layer-picker')?.classList.contains('hidden') }),
    define('map_satellite', ['satellite view', 'satellite map'], { category: 'MAP', canRun: hasMap, isActive: () => RP.activeTile === 'satellite' }),
    define('map_standard', ['standard view', 'standard map', 'street map'], { category: 'MAP', canRun: hasMap, isActive: () => RP.activeTile === 'street' }),
    define('map_hybrid', ['hybrid view', 'hybrid map'], { category: 'MAP', canRun: hasMap, isActive: () => RP.activeTile === 'hybrid' }),
    define('map_zoom_in2', ['zoom in more', 'zoom in twice'], { category: 'MAP', canRun: hasMap, priority: 40 }),
    define('map_zoom_out2', ['zoom out more', 'zoom out twice'], { category: 'MAP', canRun: hasMap, priority: 40 }),
    define('map_zoom_in', ['zoom in', 'zoom closer'], { category: 'MAP', canRun: hasMap }),
    define('map_zoom_out', ['zoom out', 'pull back'], { category: 'MAP', canRun: hasMap }),
    define('map_my_location', ['my location', 'use my location', 'show my location', 'find me'], { category: 'MAP', canRun: hasMap }),
    define('map_fit_all', ['show all damage', 'show everything', 'fit all', 'overview'], { category: 'MAP', canRun: hasSurveyFrames }),
    define('map_dsfilter', ['damage filter', 'filter by damage', 'severity filter'], { category: 'FILTERS', canRun: hasSurveyFrames, isActive: () => !document.getElementById('rp-dsf-pop')?.classList.contains('hidden') || RP.dsHidden.size > 0 }),
    define('map_hull', ['show perimeter', 'survey boundary', 'affected area'], { category: 'MAP', canRun: hasSurveyFrames, isActive: () => !!RP.hullLayer }),
    define('map_export', ['export map', 'export data', 'open export menu'], { category: 'EXPORT', canRun: hasSurveyFrames, isActive: () => !document.getElementById('rp-export-menu')?.classList.contains('hidden') }),
    define('map_fullscreen', ['fullscreen map', 'expand map', 'maximize map'], { category: 'MAP', canRun: hasMap, isActive: () => document.getElementById('rp-map-panel')?.classList.contains('fullscreen') }),
    define('filter_critical', ['show critical damage', 'critical only', 'show ds3 and ds4'], { category: 'FILTERS', canRun: hasSurveyFrames, isActive: () => rpFilterIsCriticalOnly() }),
    define('filter_all', ['show all damage states', 'show all damage'], { category: 'FILTERS', canRun: hasSurveyFrames, isActive: () => RP.dsHidden.size === 0 }),
    define('nearby_hospitals', ['find hospitals nearby', 'nearby hospitals', 'medical nearby'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_shelters', ['find shelters nearby', 'nearby shelters'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_schools', ['find emergency management nearby', 'nearby schools'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_police', ['find police nearby', 'nearby police'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_fire', ['find fire stations nearby', 'nearby fire stations'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_pharmacies', ['find pharmacies nearby', 'nearby pharmacies'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_fema', ['find fema nearby', 'find nist nearby'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_fuel', ['find fuel nearby', 'nearby gas stations'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_hotel', ['find hotels nearby', 'nearby lodging'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_parking', ['find parking nearby', 'nearby parking'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_grocery', ['find grocery nearby', 'nearby grocery stores'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_restaurant', ['find restaurants nearby', 'nearby food'], { category: 'NEARBY', canRun: hasMap }),
    define('nearby_open', ['nearby search', 'open nearby'], { category: 'NEARBY', canRun: hasMap, isActive: () => !document.getElementById('rp-nearby-menu')?.classList.contains('hidden') }),
    define('nearby_clear', ['clear nearby results', 'remove nearby results'], { category: 'NEARBY', canRun: hasMap }),
    define('dir_to_hospital', ['directions to hospital', 'navigate to hospital'], { category: 'DIRECTIONS', canRun: hasMap }),
    define('dir_to_shelter', ['directions to shelter', 'navigate to shelter'], { category: 'DIRECTIONS', canRun: hasMap }),
    define('dir_open', ['get directions', 'open directions'], { category: 'DIRECTIONS', canRun: hasMap, isActive: () => !document.getElementById('rp-dir-panel')?.classList.contains('hidden') }),
    define('dir_from_gps', ['use my location as start', 'start from my location'], { category: 'DIRECTIONS', canRun: hasMap }),
    define('dir_to_gps', ['use my location as destination', 'destination is my location'], { category: 'DIRECTIONS', canRun: hasMap }),
    define('dir_clear', ['clear route', 'reset directions'], { category: 'DIRECTIONS', canRun: hasMap }),
    define('dir_mode_driving', ['driving mode', 'drive mode'], { category: 'DIRECTIONS', canRun: hasMap, isActive: () => RP._dirMode === 'driving' }),
    define('dir_mode_walking', ['walking mode', 'walk mode'], { category: 'DIRECTIONS', canRun: hasMap, isActive: () => RP._dirMode === 'walking' }),
    define('dir_mode_cycling', ['cycling mode', 'bike mode'], { category: 'DIRECTIONS', canRun: hasMap, isActive: () => RP._dirMode === 'cycling' }),
    define('mode_replay', ['replay mode', 'switch to replay mode'], { category: 'MODE', isActive: () => document.getElementById('sv-mode-replay')?.classList.contains('active') }),
    define('mode_live', ['live mode', 'switch to live mode'], { category: 'MODE', isActive: () => document.getElementById('sv-mode-live')?.classList.contains('active') }),
    define('live_start', ['start live survey', 'start survey', 'begin live capture'], { category: 'MODE', canRun: () => !LIVE.active, isActive: () => LIVE.active }),
    define('live_stop', ['stop live survey', 'stop survey', 'stop live capture'], { category: 'MODE', canRun: () => LIVE.active, isActive: () => LIVE.active }),
    define('vlm_toggle', ['turn on multimodal ai', 'turn off multimodal ai', 'toggle multimodal ai'], { category: 'ANALYSIS', isActive: () => svVlmOn }),
    define('ai_panel_expand', ['expand ai panel'], { category: 'ANALYSIS', canRun: () => document.getElementById('rp-ai-col')?.classList.contains('ai-collapsed'), isActive: () => !document.getElementById('rp-ai-col')?.classList.contains('ai-collapsed') }),
    define('ai_panel_collapse', ['collapse ai panel'], { category: 'ANALYSIS', canRun: () => !document.getElementById('rp-ai-col')?.classList.contains('ai-collapsed'), isActive: () => document.getElementById('rp-ai-col')?.classList.contains('ai-collapsed') }),
    define('asst_claude', ['use claude', 'switch to claude'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_gpt', ['use gpt', 'switch to openai', 'switch to gpt 4o'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_gemini', ['use gemini', 'switch to gemini'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_grok', ['use grok', 'switch to grok'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_ollama', ['use ollama', 'switch to ollama'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_llava', ['use llava', 'switch to llava', 'use llava 13b', 'switch to llava 13b'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_llama_vision', ['use llama', 'switch to llama', 'use llama vision', 'switch to llama vision'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('asst_qwen', ['use qwen', 'switch to qwen', 'use qwen 3.5', 'switch to qwen 3.5'], { contexts: ['global', 'geosurvey'], category: 'ASSISTANT' }),
    define('voice_help_on', ['voice help on', 'voice help', 'what can i say', 'help with voice commands'], { contexts: ['global', 'geosurvey'], category: 'VOICE', llm: false, priority: 200, isActive: () => !document.getElementById('sv-help-sheet')?.classList.contains('hidden') }),
    define('voice_help_off', ['voice help off', 'close voice help', 'hide voice help'], { contexts: ['global', 'geosurvey'], category: 'VOICE', llm: false, priority: 200, canRun: () => !document.getElementById('sv-help-sheet')?.classList.contains('hidden') }),
    define('voice_off', ['stop voice control', 'turn off voice control', 'disable voice'], { contexts: ['global', 'geosurvey'], category: 'VOICE', llm: false, priority: 200 }),
  ]);
  VoiceCommandRegistry.syncFromDOM();

  function _looksLikeQuestion(text) {
    if (NON_COMMAND_CHECKS.some(re => re.test(text))) return false;
    return QUESTION_PATTERNS.some(re => re.test(text));
  }

  function _currentContext() {
    return document.getElementById('v-replay')?.classList.contains('hidden') ? 'global' : 'geosurvey';
  }

  function _overlay(msg) {
    const el = document.getElementById('sv-voice-cmd');
    if (el) el.textContent = msg || 'Say a command…';
  }

  function _readMisses() {
    try { return JSON.parse(localStorage.getItem(MISS_KEY) || '[]'); } catch { return []; }
  }

  function _writeMisses(items) {
    try { localStorage.setItem(MISS_KEY, JSON.stringify(items)); } catch (_) {}
  }

  function _logMiss(text, context) {
    const clean = text.trim();
    if (!clean) return;
    _missStreak += 1;
    const current = _readMisses().filter(item => item?.text);
    current.unshift({ text: clean, context, at: Date.now() });
    _writeMisses(current.slice(0, MAX_MISSES));
    console.warn('Voice command miss:', { text: clean, context });
    _renderMisses();
  }

  function _renderMisses() {
    const host = document.getElementById('sv-help-miss-list');
    if (!host) return;
    const misses = _readMisses();
    const esc = (value = '') => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    if (!misses.length) {
      host.innerHTML = '<div class="sv-help-miss-empty">No missed commands yet.</div>';
      return;
    }
    host.innerHTML = misses.map(item => `<div class="sv-help-miss-item">"${esc(item.text)}"<div style="margin-top:4px;font-size:9.5px;opacity:.72;text-transform:capitalize;">${esc(item.context || 'geosurvey')}</div></div>`).join('');
  }

  function _renderHelp(context = 'geosurvey') {
    const grid = document.getElementById('sv-help-grid');
    if (!grid) return;
    const groups = VoiceCommandRegistry.grouped(context);
    const esc = (value = '') => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    grid.innerHTML = groups.map(({ group, items }) => `
      <div class="sv-help-sec">
        <h4>${group}</h4>
        <div class="sv-help-list">
          ${items.map(item => `<button type="button" class="sv-help-item" data-intent="${esc(item.id)}" data-phrase="${esc(item.sample)}" onclick="GeoVoice.runHelpPhrase(this.dataset.phrase)">${esc(item.sample)}<\/button>`).join('')}
        </div>
      </div>
    `).join('');
    _renderMisses();
    _syncHelpButtonStates();
  }

  function _syncHelpButtonStates() {
    document.querySelectorAll('#sv-help-grid .sv-help-item').forEach(btn => {
      const command = VoiceCommandRegistry.get(btn.dataset.intent);
      const active = !!command?.isActive?.();
      const enabled = command?.canRun ? !!command.canRun() : true;
      btn.classList.toggle('is-active', active);
      btn.disabled = !enabled;
      btn.title = !enabled
        ? ({
            analyze: 'Turn on Multimodal AI Assessment first',
            live_stop: 'Live survey is not running',
            live_start: 'Live survey is already running',
            voice_help_off: 'Voice help is already hidden',
            ai_panel_expand: 'AI panel is already expanded',
            ai_panel_collapse: 'AI panel is already collapsed'
          }[btn.dataset.intent] || 'This command is not available right now')
        : '';
    });
  }

  function _showHelp(context = 'geosurvey', options = {}) {
    _renderHelp(context);
    document.getElementById('sv-cmd-chips')?.classList.add('hidden');
    document.getElementById('sv-help-sheet')?.classList.remove('hidden');
  }

  function _hideHelp() {
    document.getElementById('sv-help-sheet')?.classList.add('hidden');
    document.getElementById('sv-cmd-chips')?.classList.remove('hidden');
  }

  function _buildLLMSystem(context) {
    return `You are a voice command router for TORAL.\nClassify the user's voice command into ONE intent ID from this catalog:\n\n${VoiceCommandRegistry.llmCatalog(context)}\nAI HANDOFF: assistant_question — ONLY for genuine questions requiring AI reasoning. DO NOT use for UI commands.\n\nRespond ONLY with compact JSON: {"intent":"<id>","params":{},"speak":"<2-4 word confirmation>"}`;
  }

  function _extractJSON(raw) {
    const m = raw.match(/\{[\s\S]*?\}/);
    try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
  }

  async function _llmGroq(text, system) {
    const key = S.keys?.groq || document.getElementById('k-groq')?.value?.trim() || '';
    if (!key) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'llama-3.1-8b-instant', max_tokens: 80, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const data = await resp.json();
      return _extractJSON(data.choices?.[0]?.message?.content || '');
    } catch (e) { clearTimeout(t); console.warn('GeoVoice LLM (groq) failed:', e?.message || e); return null; }
  }

  async function _llmOllama(text, system) {
    const base  = document.getElementById('ollama-url')?.value?.trim() || 'http://localhost:11434';
    const model = document.getElementById('ollama-model')?.value?.trim() || 'llama3.1';
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const resp = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const data = await resp.json();
      return _extractJSON(data.message?.content || '');
    } catch (e) { clearTimeout(t); console.warn('GeoVoice LLM (ollama) failed:', e?.message || e); return null; }
  }

  async function _llmHaiku(text, system) {
    const apiUrl = document.getElementById('api-url')?.value.trim() || 'http://localhost:8000';
    const key    = S.keys?.claude || document.getElementById('k-claude')?.value?.trim() || '';
    if (!key) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    try {
      const fd = new FormData();
      fd.append('payload', JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 80, system, messages: [{ role: 'user', content: text }] }));
      fd.append('api_key', key);
      const resp = await fetch(`${apiUrl}/chat`, { method: 'POST', body: fd, signal: ctrl.signal });
      clearTimeout(t);
      const data = await resp.json();
      return _extractJSON(data.content?.[0]?.text || '');
    } catch (e) { clearTimeout(t); console.warn('GeoVoice LLM (haiku) failed:', e?.message || e); return null; }
  }

  async function _llmClassify(text, context) {
    const system = _buildLLMSystem(context);
    const engine = document.getElementById('voice-llm-engine')?.value || 'groq';
    if (engine === 'groq') return _llmGroq(text, system);
    if (engine === 'ollama') return _llmOllama(text, system);
    if (engine === 'haiku') return _llmHaiku(text, system);
    return null;
  }

  async function _dispatch(intentId, params = {}, speakText = '', transcript = '') {
    if (intentId === 'assistant_question') {
      _missStreak = 0;
      const inp = document.getElementById('chat-in');
      const question = (params?.query || params?.text || transcript || '').trim();
      if (inp && question) {
        inp.value = question;
        autoResizeChatInput?.(inp);
      }
      if (inp?.value.trim()) {
        if (S?.activeContext) setActiveContext?.(S.activeContext);
        nav?.('assistant');
        sendMsg?.();
        _overlay('Asking assistant…');
      } else {
        _overlay('No question heard');
      }
      return;
    }
    const command = VoiceCommandRegistry.get(intentId);
    const fn = command?.handler || ACTIONS[intentId];
    if (!fn) return;
    if (command?.canRun && !command.canRun()) {
      const unavailable = intentId === 'analyze'
        ? 'Turn on Multimodal AI first'
        : "That command isn't available right now. Say or check \"voice help\" to browse commands you can use.";
      _overlay(unavailable);
      _syncHelpButtonStates();
      if (intentId !== 'voice_help_off') VoiceEngine.speakConfirm("That command isn't available right now. Say or check voice help to see what you can do.");
      return;
    }
    let confirm = speakText;
    let handlerFailed = false;
    try { confirm = await Promise.resolve(fn(params)) ?? speakText; } catch (e) {
      console.warn('GeoVoice command error:', intentId, e);
      handlerFailed = true;
    }
    _missStreak = 0;
    _syncHelpButtonStates();
    if (handlerFailed) {
      _overlay('Command error. Please try again.');
      VoiceEngine.speakConfirm('Command error. Please try again.');
    } else {
      _overlay(confirm || 'Done');
      if (confirm) VoiceEngine.speakConfirm(confirm);
    }
  }

  return {
    async classify(transcript, opts = {}) {
      const text = transcript.trim();
      if (!text) return null;
      const context = opts.context || _currentContext();
      const local = VoiceCommandRegistry.match(text, { context });
      if (local) return local;
      if (opts.allowLLM === false) return _looksLikeQuestion(text) ? { intent: 'assistant_question', params: { text }, speak: '' } : null;
      const llm = await _llmClassify(text, context);
      if (llm?.intent) return llm;
      return _looksLikeQuestion(text) ? { intent: 'assistant_question', params: { text }, speak: '' } : null;
    },
    async route(transcript, opts = {}) {
      const text = transcript.trim();
      if (!text) return 'none';
      const match = await this.classify(text, { ...opts, context: opts.context || _currentContext() });
      if (!match?.intent) return 'none';
      if (match.intent === 'assistant_question' && opts.allowAssistant === false) return 'none';
      await _dispatch(match.intent, match.params || {}, match.speak || '', text);
      return match.intent === 'assistant_question' ? 'assistant' : 'command';
    },
    async handle(transcript) {
      const text = transcript.trim();
      if (!text) return;
      const local = await this.classify(text, { allowLLM: false, context: 'geosurvey' });
      if (local?.intent && local.intent !== 'assistant_question') {
        await _dispatch(local.intent, local.params || {}, local.speak || '', text);
        return;
      }
      _overlay('Processing…');
      const routed = await this.route(text, { allowAssistant: true, context: 'geosurvey' });
      if (routed === 'none') {
        if (!_looksLikeQuestion(text)) {
          _logMiss(text, 'geosurvey');
          const shouldOpenHelp = _missStreak >= 3;
          if (shouldOpenHelp) _showHelp('geosurvey');
          const overlayMsg = shouldOpenHelp
            ? "Not a recognized command. Voice Help is now open — browse or tap an example below."
            : "Not a recognized command. Say \u201cvoice help\u201d to see available commands.";
          const speakMsg = shouldOpenHelp
            ? 'Command not recognized. Voice help is now open.'
            : 'Command not recognized. Say: voice help, for examples.';
          _overlay(overlayMsg);
          VoiceEngine.speakConfirm(speakMsg);
          return;
        }
        await _dispatch('assistant_question', { text }, '', text);
      }
    },
    activate() { _missStreak = 0; VoiceEngine.toggleHandsFree('geosurvey'); },
    deactivate() { VoiceEngine.stop(); },
    hideHelp() { _hideHelp(); },
    help(context = _currentContext()) { return VoiceCommandRegistry.examples(context, 12); },
    runHelpPhrase(phrase) { return this.handle(phrase); },
    refreshHelpState() { _syncHelpButtonStates(); },
  };
})();

window.addEventListener('beforeunload', e => {
  const hasData = (S.results && S.results.length > 0) ||
                  (S.vlmAssessments && S.vlmAssessments.length > 0) ||
                  (SR.results && SR.results.length > 0) ||
                  (SR.aggregateResults && SR.aggregateResults.length > 0);
  if (hasData) {
    e.preventDefault();
    e.returnValue = '';
  }
});

VoiceEngine.init();
bootOpsPersistence().then(() => {
  updAsst();
  refreshContextUI();
  updateAuthUI();
  refreshCasework();
  createManagedUser();
  saveUiPrefs();
}).catch(err => console.warn('Ops persistence bootstrap failed:', err));
