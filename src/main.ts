import { startCamera, stopCamera, captureFrame, CAMERA_WIDTH, CAMERA_HEIGHT } from './camera.js';
import { initLandmarker, detectFaces, warmupLandmarker } from './landmarker.js';
import {
  initDFX,
  startCollection,
  cancelCollection,
  feedFrame,
  isChunkReady,
  getChunk,
  getCollectorState,
  getLastCollectorError,
  getLastStarRating,
  destroyDFX,
} from './dfxCollector.js';
import {
  configureApi,
  registerLicense,
  retrieveSdkStudyConfig,
  createMeasurement,
  restAddData,
  getIntermediateResults,
  type IntermediateResult,
} from './dfxApi.js';
import {
  initUI,
  renderOverlay,
  showResults,
  showError,
  setProgress,
  showInitProgress,
  hideInitProgress,
  startCountdown,
  clearCountdown,
  clearSignals,
  type AppState,
} from './ui.js';

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------
const videoEl    = document.getElementById('video')    as HTMLVideoElement;
const overlayEl  = document.getElementById('overlay')  as HTMLCanvasElement;
const offscreenEl = document.createElement('canvas');
offscreenEl.width  = CAMERA_WIDTH;
offscreenEl.height = CAMERA_HEIGHT;
const offCtx = offscreenEl.getContext('2d', { willReadFrequently: true })!;
overlayEl.width  = CAMERA_WIDTH;
overlayEl.height = CAMERA_HEIGHT;

const stateEl       = document.getElementById('state')!;
const constraintsEl = document.getElementById('constraints')!;
const progressEl    = document.getElementById('progress')!;

const licenseKeyInput = document.getElementById('licenseKey') as HTMLInputElement;
const studyIdInput    = document.getElementById('studyId')    as HTMLInputElement;
const regionSelect    = document.getElementById('region')     as HTMLSelectElement;
const prepareBtn      = document.getElementById('prepareBtn') as HTMLButtonElement;
const startBtn        = document.getElementById('startBtn')   as HTMLButtonElement;

// Restore saved values from localStorage
const LS_LICENSE = 'dfx_license_key';
const LS_STUDY   = 'dfx_study_id';
const LS_REGION  = 'dfx_region';
licenseKeyInput.value = localStorage.getItem(LS_LICENSE) ?? '';
studyIdInput.value    = localStorage.getItem(LS_STUDY)   ?? '';
// Restore region; default to the first option if not saved
const savedRegion = localStorage.getItem(LS_REGION);
if (savedRegion) {
  const opt = Array.from(regionSelect.options).find(o => o.value === savedRegion);
  if (opt) regionSelect.value = savedRegion;
}

// Persist on change
licenseKeyInput.addEventListener('input', () => localStorage.setItem(LS_LICENSE, licenseKeyInput.value));
studyIdInput.addEventListener('input',    () => localStorage.setItem(LS_STUDY,   studyIdInput.value));
regionSelect.addEventListener('change',   () => localStorage.setItem(LS_REGION,  regionSelect.value));

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let appState: AppState = 'IDLE';
let rafId: number | null = null;
let frameNumber = 0;
let startTime = 0;
let currentMeasurementId = '';
let chunksTotal = 0;
let chunksSent = 0;
let collecting = false;
let uploading = false;
let pollIntervalId: ReturnType<typeof setInterval> | null = null;
let nextResultChunkOrder = 0;

const NUMBER_CHUNKS      = 6;
const CHUNK_DURATION_SEC = 5;
const TARGET_FPS         = 30;

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------
initUI(overlayEl, stateEl, constraintsEl, progressEl);

// ---------------------------------------------------------------------------
// Button handlers
// ---------------------------------------------------------------------------
prepareBtn.addEventListener('click', handlePrepare);
startBtn.addEventListener('click', handleStartMeasurement);

/** Steps 1–6: register license, fetch config, start camera, init ML & DFX, create measurement. */
async function handlePrepare() {
  const licenseKey = licenseKeyInput.value.trim();
  const studyId    = studyIdInput.value.trim();

  if (!licenseKey || !studyId) {
    alert('Please fill in License Key and Study ID.');
    return;
  }

  prepareBtn.disabled = true;
  startBtn.disabled = true;
  clearSignals();

  try {
    setAppState('INITIALIZING');

    // Step 1: Register license → get device token
    const restUrl = regionSelect.value;
    showInitProgress('Registering license…', 5);
    console.log('[main] Step 1: registerLicense… restUrl:', restUrl);
    const { deviceToken, deviceId } = await registerLicense(licenseKey, restUrl);
    console.log('[main] Step 1 ✓ deviceId:', deviceId, '| token preview:', deviceToken.slice(0, 20) + '…');
    configureApi({ deviceToken, restUrl });

    // Step 2: Fetch study SDK config from cloud
    showInitProgress('Fetching study config…', 10);
    console.log('[main] Step 2: retrieveSdkStudyConfig, studyId:', studyId);
    const studyCfgB64 = await retrieveSdkStudyConfig(studyId);
    console.log('[main] Step 2 ✓ configLength:', studyCfgB64.length);

    // Step 3: Init camera
    showInitProgress('Starting camera…', 15);
    console.log('[main] Step 3: startCamera…');
    await startCamera(videoEl);
    console.log('[main] Step 3 ✓ camera started');

    // Step 4: Init MediaPipe (with per-file download progress)
    console.log('[main] Step 4: initLandmarker…');
    await initLandmarker((label, pct) => {
      // MediaPipe progress: map 0–100 → overall 18–55%
      showInitProgress(label, 18 + pct * 0.37);
    });
    // Warm up XNNPACK / GPU delegate NOW (during setup) so the first rAF frame
    // does not pay the 1-2 s initialisation cost and trip the 500ms threshold.
    warmupLandmarker(videoEl);
    console.log('[main] Step 4 ✓ landmarker ready');

    // Step 5: Init DFX WASM (with download progress)
    showInitProgress('Preparing DFX WASM…', 55);
    console.log('[main] Step 5: initDFX…');
    await initDFX({
      studyCfgBase64: studyCfgB64,
      numberChunks: NUMBER_CHUNKS,
      chunkDurationSecs: CHUNK_DURATION_SEC,
      targetFPS: TARGET_FPS,
      onProgress: (label, pct) => {
        // DFX progress: map 0–100 → overall 55–100%
        showInitProgress(label, 55 + pct * 0.45);
      },
    });
    console.log('[main] Step 5 ✓ DFX collector ready');

    hideInitProgress();
    setAppState('READY');
    prepareBtn.disabled = false; // allow re-prepare

    // Start preview loop now so face detection + constraint badges are live
    // before the user clicks Start. extractChannels only fires once collecting.
    startTime = performance.now();
    frameNumber = 0;
    rafId = requestAnimationFrame(loop);

  } catch (e) {
    hideInitProgress();
    const msg = e instanceof Error ? e.message : String(e);
    showError(msg);
    setAppState('ERROR');
    prepareBtn.disabled = false;
  }
}

/** Step 6+7: Create measurement, then start collection and result polling. */
async function handleStartMeasurement() {
  startBtn.disabled = true;  // immediate guard against double-click
  prepareBtn.disabled = true;

  try {
    // Step 6: Create measurement on cloud
    const studyId = studyIdInput.value.trim();
    console.log('[main] Step 6: createMeasurement, studyId:', studyId);
    currentMeasurementId = await createMeasurement(studyId);
    console.log('[main] Step 6 ✓ measurementId:', currentMeasurementId);
    chunksTotal = NUMBER_CHUNKS;
    chunksSent = 0;
    nextResultChunkOrder = 0;
    setProgress(0, chunksTotal);

    // Step 7: Start collection and result polling
    console.log('[main] Step 7: startCollection…');
    startCollection();
    collecting = true;
    frameNumber = 0;
    startTime = performance.now();
    startPolling();
    console.log('[main] Step 7 ✓ collection started, polling started');

    setAppState('COLLECTING');
    // Countdown: total measurement time = chunks × chunk duration
    startCountdown(NUMBER_CHUNKS * CHUNK_DURATION_SEC);
    // Loop is already running from handlePrepare; collecting=true enables the chunk path.
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    showError(msg);
    setAppState('ERROR');
    prepareBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Main rAF loop
// ---------------------------------------------------------------------------
async function loop() {
  // Loop runs whenever rafId is live — from READY through COLLECTING.
  // extractChannels (inside feedFrame) is gated by collector state, so it
  // only fires after startCollection() is called.

  const now = performance.now();
  const timestamp_ms = now - startTime + 1; // +1 ensures non-zero
  frameNumber++;

  // Capture frame from video
  const imageData = captureFrame(videoEl, offscreenEl, offCtx);

  if (imageData) {
    // Detect faces
    const t0 = performance.now();
    const faces = detectFaces(videoEl, timestamp_ms);
    const t1 = performance.now();

    // Feed into DFX collector (constraints always checked; extractChannels only when collecting)
    const violations = feedFrame(imageData, faces, timestamp_ms, frameNumber) ?? [];
    const starRating = getLastStarRating();
    const t2 = performance.now();

    if (t1 - t0 > 50) console.warn('[main] slow detectFaces:', Math.round(t1 - t0) + 'ms');
    if (t2 - t1 > 20) console.warn('[main] slow feedFrame:', Math.round(t2 - t1) + 'ms');

    // Draw overlay
    renderOverlay(faces, violations, appState, starRating);

    if (collecting) {
      // Check if a chunk is ready to upload — fire-and-forget so the rAF loop
      // is never blocked by the network request.
      const collectorState = getCollectorState();
      console.log('[main] loop: collectorState =', collectorState, '| chunksSent =', chunksSent, '/', chunksTotal, '| isChunkReady =', isChunkReady());
      if (isChunkReady() && !uploading) {
        uploading = true;
        uploadChunk().finally(() => { uploading = false; });
      }

      // Check if we've finished all chunks
      if (chunksSent >= chunksTotal) {
        await finalize();
        return;
      }
    }
  }

  if (collecting) {
    const state = getCollectorState();
    if (state === 'Completed' || state === 'Failed' || state === 'Error') {
      const lastError = getLastCollectorError();
      console.log('[main] loop: terminal collector state =', state, '| lastError:', lastError);
      if (state !== 'Completed') {
        const errMsg = lastError
          ? `DFX ${state}: ${lastError}`
          : `DFX state: ${state}`;
        showError(errMsg);
        clearCountdown();
        stopPolling();
        cleanup();
        prepareBtn.disabled = false;
        setAppState('ERROR');
        return;
      }
      await finalize();
      return;
    }
  }

  rafId = requestAnimationFrame(loop);
}

// ---------------------------------------------------------------------------
// Chunk upload
// ---------------------------------------------------------------------------
async function uploadChunk() {
  const chunk = getChunk();
  if (!chunk) {
    console.warn('[main] uploadChunk: getChunk() returned null — skipping');
    return;
  }

  const chunkNumber = chunk.chunk_number ?? chunksSent;
  const total = chunk.number_chunks ?? chunksTotal;

  let action: string;
  if (chunkNumber === 0 && total > 1) {
    action = 'FIRST::PROCESS';
  } else if (chunkNumber >= total - 1) {
    action = 'LAST::PROCESS';
  } else {
    action = 'CHUNK::PROCESS';
  }

  console.log('[main] uploadChunk: chunkNumber =', chunkNumber, '/', total - 1,
    '| action =', action,
    '| payloadBytes =', chunk.payload?.byteLength ?? 0,
    '| start_time_s =', chunk.start_time_s,
    '| end_time_s =', chunk.end_time_s,
    '| duration_s =', chunk.duration_s);

  try {
    const addResult = await restAddData(currentMeasurementId, action, chunk.payload);
    chunksSent++;
    console.log('[main] uploadChunk ✓ chunksSent:', chunksSent, '/', chunksTotal, '| serverChunkOrder:', addResult.chunkOrder);
    setProgress(chunksSent, chunksTotal);
  } catch (e) {
    console.error('[main] uploadChunk ✗ chunk', chunkNumber, 'action', action, e);
  }
}

// ---------------------------------------------------------------------------
// Finalize measurement
// ---------------------------------------------------------------------------
async function finalize() {
  console.log('[main] finalize: all chunks sent, waiting for final results via polling');
  clearCountdown();
  setAppState('ANALYZING');
  collecting = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  // Polling continues independently until the final chunk result arrives.
}

// ---------------------------------------------------------------------------
// Result polling (every 1 s)
// ---------------------------------------------------------------------------
function startPolling(): void {
  if (pollIntervalId !== null) return;
  console.log('[main] startPolling: interval started (1 s)');
  const intervalSnapshot = pollIntervalId = setInterval(async () => {
    // Discard responses that arrive after stopPolling() was called
    // (in-flight fetch requests cannot be cancelled retroactively).
    if (pollIntervalId !== intervalSnapshot) return;
    if (!currentMeasurementId) return;
    try {
      const result: IntermediateResult | null =
        await getIntermediateResults(currentMeasurementId, nextResultChunkOrder);
      if (result !== null) {
        // Derive actual chunkOrder from MeasurementDataID (format: "<measurementId>:<chunkOrder>")
        const returnedOrder = parseInt(result.MeasurementDataID?.split(':').pop() ?? String(nextResultChunkOrder), 10);
        console.log('[main] poll: got result for chunkOrder', returnedOrder, result);
        showResults(result as unknown);
        nextResultChunkOrder = returnedOrder + 1;
        const isFinal = returnedOrder >= chunksTotal - 1;
        if (isFinal) {
          console.log('[main] poll: final result received, finishing');
          stopPolling();
          clearCountdown();
          setAppState('COMPLETED');
          cleanup();
          prepareBtn.disabled = false;
        }
      }
    } catch (e) {
      console.warn('[main] poll error at chunkOrder', nextResultChunkOrder, e);
    }
  }, 1000);
}

function stopPolling(): void {
  if (pollIntervalId !== null) {
    clearInterval(pollIntervalId);
    pollIntervalId = null;
    console.log('[main] stopPolling: interval cleared');
  }
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------
function cleanup() {
  collecting = false;
  uploading = false;
  stopPolling();
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  cancelCollection();
  destroyDFX();
  stopCamera(videoEl);
  frameNumber = 0;
}

// ---------------------------------------------------------------------------
// State helper
// ---------------------------------------------------------------------------
function setAppState(s: AppState) {
  appState = s;
  stateEl.textContent = s;
  stateEl.className = `state state-${s.toLowerCase()}`;
}
