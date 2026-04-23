import type { FaceData } from './landmarker.js';

export type AppState =
  | 'IDLE'
  | 'INITIALIZING'
  | 'READY'
  | 'COLLECTING'
  | 'ANALYZING'
  | 'COMPLETED'
  | 'ERROR';

const CANVAS_FACE_COLOR = '#00ff88';
const CANVAS_WARN_COLOR = '#ff4040';

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let stateEl: HTMLElement | null = null;
let constraintsEl: HTMLElement | null = null;
let progressEl: HTMLElement | null = null;

// Init-progress overlay elements
const initOverlayEl  = document.getElementById('init-overlay')!;
const initLabelEl    = document.getElementById('init-label')!;
const initFillEl     = document.getElementById('init-fill') as HTMLElement;
const initPctEl      = document.getElementById('init-pct')!;

// Countdown elements
const countdownWrap  = document.getElementById('countdown-wrap')!;
const countdownRing  = document.getElementById('countdown-ring') as unknown as SVGCircleElement;
const countdownText  = document.getElementById('countdown-text')!;
const RING_R = 22; // must match r="" in SVG
const RING_CIRC = 2 * Math.PI * RING_R;
let countdownTimerId: ReturnType<typeof setInterval> | null = null;

// Constraint violations overlay (above start button)
const constraintBarEl = document.getElementById('constraint-bar')!;

// Start Measurement button — visibility controlled reactively by renderOverlay
const startBtnEl = document.getElementById('startBtn') as HTMLButtonElement;

// Star quality rating widget
const starRatingEl = document.getElementById('star-rating')!;
const starIconEls = Array.from(starRatingEl.querySelectorAll<HTMLElement>('.star-icon'));;

const CONSTRAINT_LABELS: Record<string, string> = {
  checkDistance:      'Too Far',
  checkMaxDistance:   'Too Close',
  checkFaceDirection: 'Looking Away',
  checkMovement:      'Moving',
  checkCentered:      'Off Center',
  NO_FACE_DETECTED:   'No Face',
};

export function initUI(
  overlayCanvas: HTMLCanvasElement,
  stateElement: HTMLElement,
  constraintsElement: HTMLElement,
  progressElement: HTMLElement
): void {
  canvas = overlayCanvas;
  ctx = canvas.getContext('2d');
  stateEl = stateElement;
  constraintsEl = constraintsElement;
  progressEl = progressElement;
}

// ---------------------------------------------------------------------------
// Init progress overlay
// ---------------------------------------------------------------------------
export function showInitProgress(label: string, pct: number): void {
  initOverlayEl.classList.add('visible');
  initLabelEl.textContent = label;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  initFillEl.style.width = clamped + '%';
  initPctEl.textContent = clamped + '%';
}

export function hideInitProgress(): void {
  initOverlayEl.classList.remove('visible');
}

// ---------------------------------------------------------------------------
// Countdown
// ---------------------------------------------------------------------------
export function startCountdown(totalSecs: number): void {
  clearCountdown();
  countdownRing.style.strokeDasharray = String(RING_CIRC);
  let remaining = totalSecs;
  const update = () => {
    const frac = remaining / totalSecs;
    countdownRing.style.strokeDashoffset = String(RING_CIRC * (1 - frac));
    countdownText.textContent = String(remaining);
  };
  update();
  countdownWrap.classList.add('visible');
  countdownTimerId = setInterval(() => {
    remaining--;
    update();
    if (remaining <= 0) clearCountdown();
  }, 1000);
}

export function clearCountdown(): void {
  if (countdownTimerId !== null) {
    clearInterval(countdownTimerId);
    countdownTimerId = null;
  }
  countdownWrap.classList.remove('visible');
}

// ---------------------------------------------------------------------------
// Overlay rendering
// ---------------------------------------------------------------------------
export function renderOverlay(
  faces: FaceData[],
  violations: string[],
  appState: AppState,
  starRating = 0,
): void {
  if (!ctx || !canvas) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const color = violations.length === 0 ? CANVAS_FACE_COLOR : CANVAS_WARN_COLOR;

  for (const face of faces) {
    const { x, y, w, h } = face.rect;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    // Label
    ctx.fillStyle = color;
    ctx.font = '14px monospace';
    ctx.fillText(`Face ${face.id}`, x + 4, y - 4);
  }

  if (stateEl) {
    stateEl.textContent = appState;
    stateEl.className = `state state-${appState.toLowerCase()}`;
  }

  if (constraintsEl) {
    if (violations.length === 0) {
      constraintsEl.textContent = faces.length > 0 ? '✓ All constraints OK' : 'No face detected';
      constraintsEl.className = 'constraints ok';
    } else {
      constraintsEl.textContent = `⚠ ${violations.join(', ')}`;
      constraintsEl.className = 'constraints warn';
    }
  }

  // Constraint violation badge pills above the start button
  if (violations.length === 0) {
    constraintBarEl.innerHTML = '';
  } else {
    constraintBarEl.innerHTML = violations
      .map(v => `<span class="constraint-badge">${CONSTRAINT_LABELS[v] ?? v}</span>`)
      .join('');
  }

  // Show Start button only when READY + face detected + all constraints pass.
  // In every other state (COLLECTING, ANALYZING, COMPLETED, ERROR) it stays hidden.
  if (startBtnEl) {
    const canStart = appState === 'READY' && faces.length > 0 && violations.length === 0;
    startBtnEl.style.display = canStart ? '' : 'none';
    startBtnEl.disabled = !canStart;
  }

  // Star quality rating: visible whenever a face is being fed (READY or COLLECTING)
  const showStars = faces.length > 0 &&
    (appState === 'READY' || appState === 'COLLECTING');
  starRatingEl.style.display = showStars ? 'flex' : 'none';
  const clampedRating = Math.max(0, Math.min(5, Math.round(starRating)));
  starIconEls.forEach((el, i) => {
    el.classList.toggle('filled', i < clampedRating);
  });
}

export function setProgress(chunksComplete: number, totalChunks: number): void {
  if (!progressEl) return;
  const pct = Math.round((chunksComplete / totalChunks) * 100);
  progressEl.textContent = `${chunksComplete}/${totalChunks} chunks (${pct}%)`;
  (progressEl as HTMLElement & { style: CSSStyleDeclaration }).style.setProperty('--pct', `${pct}%`);
}

// ---------------------------------------------------------------------------
// Signals panel
// ---------------------------------------------------------------------------
const signalsListEl = document.getElementById('signals-list');

const SIGNAL_ICONS: Record<string, string> = {
  SNR:                         '📶',
  HR_BPM:                      '❤️',
  BP_SYSTOLIC:                 '🩸',
  BP_DIASTOLIC:                '💧',
  BR_BPM:                      '💨',
  HRV_SDNN:                    '📈',
  MSI:                         '🔬',
  IHB_COUNT:                   '💓',
  PHYSIO_SCORE:                '🏃',
  HEALTH_SCORE:                '🏥',
  VITAL_SCORE:                 '⚡',
  VITALITY:                    '✨',
  MENTAL_SCORE:                '🧠',
  PHYSICAL_SCORE:              '💪',
  RISKS_SCORE:                 '⚠️',
  SLEEP_QUALITY:               '😴',
  ANXIETY_INDEX:               '😰',
  AGE:                         '🎂',
  GENDER:                      '👤',
  HEIGHT:                      '📏',
  WEIGHT:                      '⚖️',
  BMI_CALC:                    '📊',
  WAIST_CIRCUM:                '📐',
  WAIST_TO_HEIGHT:             '📐',
  ABSI:                        '🔲',
  BP_CVD:                      '🫀',
  BP_STROKE:                   '🧠',
  BP_HEART_ATTACK:             '❤️‍🩹',
  BP_RPP:                      '❤️',
  BP_TAU:                      '⏱️',
  HPT_RISK_PROB:               '🩺',
  DBT_RISK_PROB:               '💉',
  HBA1C_RISK_PROB:             '🩸',
  TG_RISK_PROB:                '🧪',
  HDLTC_RISK_PROB:             '🧪',
  MFBG_RISK_PROB:              '🍬',
  FLD_RISK_PROB:               '🫀',
  OVERALL_METABOLIC_RISK_PROB: '⚕️',
};

const SIGNAL_LABELS: Record<string, string> = {
  SNR:                         'SNR',
  HR_BPM:                      'Heart Rate',
  BP_SYSTOLIC:                 'Systolic BP',
  BP_DIASTOLIC:                'Diastolic BP',
  BR_BPM:                      'Resp. Rate',
  HRV_SDNN:                    'HRV (SDNN)',
  MSI:                         'MSI',
  IHB_COUNT:                   'Irreg. Heartbeat',
  PHYSIO_SCORE:                'Physio Score',
  HEALTH_SCORE:                'Health Score',
  VITAL_SCORE:                 'Vital Score',
  VITALITY:                    'Vitality',
  MENTAL_SCORE:                'Mental Score',
  PHYSICAL_SCORE:              'Physical Score',
  RISKS_SCORE:                 'Risk Score',
  SLEEP_QUALITY:               'Sleep Quality',
  ANXIETY_INDEX:               'Anxiety Index',
  AGE:                         'Est. Age',
  GENDER:                      'Gender',
  HEIGHT:                      'Height (mm)',
  WEIGHT:                      'Weight (g)',
  BMI_CALC:                    'BMI',
  WAIST_CIRCUM:                'Waist (mm)',
  WAIST_TO_HEIGHT:             'Waist/Height',
  ABSI:                        'ABSI',
  BP_CVD:                      'CVD Risk',
  BP_STROKE:                   'Stroke Risk',
  BP_HEART_ATTACK:             'Heart Atk Risk',
  BP_RPP:                      'Rate Pressure',
  BP_TAU:                      'BP Tau',
  HPT_RISK_PROB:               'Hypert. Risk',
  DBT_RISK_PROB:               'Diabetes Risk',
  HBA1C_RISK_PROB:             'HbA1c Risk',
  TG_RISK_PROB:                'Trigly. Risk',
  HDLTC_RISK_PROB:             'HDL-TC Risk',
  MFBG_RISK_PROB:              'Blood Glucose Risk',
  FLD_RISK_PROB:               'Fatty Liver Risk',
  OVERALL_METABOLIC_RISK_PROB: 'Metabolic Risk',
};

// Signals present in all chunks (interim & final)
const INTERIM_KEYS = new Set(['SNR', 'HR_BPM']);

export function showResults(results: unknown): void {
  if (!signalsListEl) return;

  const data = results as { Channels?: Record<string, { Data: number[] }> };
  const channels = data?.Channels;
  if (!channels) return;

  // Determine if this is the final chunk: final has channels beyond SNR/HR_BPM
  const keys = Object.keys(channels);
  const isFinal = keys.some(k => !INTERIM_KEYS.has(k));

  for (const key of keys) {
    const ch = channels[key];
    if (!ch || !Array.isArray(ch.Data) || ch.Data.length === 0) continue;

    // avg(Data) / 10000, 2 decimal places
    const avg = ch.Data.reduce((s, v) => s + v, 0) / ch.Data.length;
    const value = (avg / 10000).toFixed(2);

    let card = document.getElementById(`signal-${key}`);
    if (!card) {
      card = document.createElement('div');
      card.id = `signal-${key}`;
      signalsListEl.appendChild(card);
    }
    card.className = isFinal ? 'signal-card signal-final' : 'signal-card';

    const icon  = SIGNAL_ICONS[key]  ?? '📊';
    const label = SIGNAL_LABELS[key] ?? key.replace(/_/g, ' ');
    card.innerHTML =
      `<span class="signal-icon">${icon}</span>` +
      `<span class="signal-label">${label}</span>` +
      `<span class="signal-value">${value}</span>`;
  }
}

export function clearSignals(): void {
  if (signalsListEl) signalsListEl.innerHTML = '';
  const signalsHeader = document.querySelector('.signals-header') as HTMLElement | null;
  if (signalsHeader) {
    signalsHeader.textContent = 'Live Signals';
    signalsHeader.style.color = '';
    signalsHeader.style.whiteSpace = '';
  }
}

export function showError(msg: string): void {
  if (stateEl) {
    stateEl.textContent = 'ERROR';
    stateEl.className = 'state state-error';
  }
  // Show error in the signals panel header area
  const signalsHeader = document.querySelector('.signals-header');
  if (signalsHeader) {
    signalsHeader.textContent = '⚠ ' + msg;
    (signalsHeader as HTMLElement).style.color = '#ff4040';
    (signalsHeader as HTMLElement).style.whiteSpace = 'normal';
  }
  console.error('DFX error:', msg);
}
