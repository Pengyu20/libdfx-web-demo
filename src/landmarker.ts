import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';

// ---------------------------------------------------------------------------
// MPEG-4 point-id → MediaPipe landmark index mapping
// Ported from dfx-demo-py/dfxutils/mp_tasksvision_tracker.py
// Each entry: [mpeg4Id, ...landmarkIndices]
// The point coordinate is the average of all listed landmark positions.
// ---------------------------------------------------------------------------
const MPEG4_MAP: [string, ...number[]][] = [
  // Outline
  ['13.1',  356, 368],
  ['13.2',  162, 127],
  ['13.3',  454, 447],
  ['13.4',  234],
  ['13.5',  366, 323, 361],
  ['13.6',  137, 93, 132],
  ['13.7',  435, 288],
  ['13.8',  215, 58],
  ['13.9',  397, 367],
  ['13.10', 172],
  ['13.11', 394, 365],
  ['13.12', 136, 150],
  ['13.13', 378],
  ['13.14', 149],
  ['13.15', 377],
  ['13.16', 148],
  ['13.17', 152],
  // Eyebrow (right)
  ['4.2',   107],
  ['4.4',   105],
  ['4.6',   70],
  // Eyebrow (left)
  ['14.2',  66],
  ['14.4',  63],
  ['14.1',  336],
  ['14.3',  334],
  ['14.5',  409, 270],
  ['4.1',   336],
  ['4.3',   334],
  ['4.5',   300],
  // Nose
  ['12.1',  196, 197],
  ['9.4',   240, 75],
  ['9.2',   64, 219],
  ['9.3',   4],
  ['9.12',  195, 197],
  ['9.1',   294],
  ['9.5',   290],
  ['9.15',  2, 370],
  // Eye (right)
  ['3.12',  130],
  ['12.10', 160, 161],
  ['3.2',   159],
  ['12.6',  469],
  ['3.8',   173],
  ['12.8',  153],
  ['3.4',   472, 144],
  ['12.12', 163],
  // Eye (left)
  ['3.11',  398],
  ['12.9',  476, 384],
  ['3.1',   386],
  ['12.5',  387],
  ['3.7',   263],
  ['12.7',  390],
  ['3.3',   374],
  ['12.11', 380],
  // Lips outer
  ['8.4',   202, 61],
  ['8.6',   73, 39],
  ['8.9',   72, 37],
  ['8.1',   11],
  ['8.10',  302, 267],
  ['8.5',   269, 303],
  ['8.3',   273, 422, 291],
  ['8.7',   405, 418],
  ['8.2',   17, 200],
  ['8.8',   194, 181],
  // Lips inner
  ['2.5',   61, 202],
  ['2.7',   179],
  ['2.2',   15, 13, 14],
  ['2.6',   403, 402],
  ['2.4',   291, 273],
  ['2.8',   403, 311],
  ['2.3',   15, 13, 14],
  ['2.9',   179, 81, 178],
  // Forehead
  ['11.1',  10],
  ['11.2',  67],
  ['11.3',  297],
  // Other
  ['2.1',   152],
  ['2.10',  152, 124, 117],
  ['2.11',  378],
  ['2.12',  149],
  ['2.13',  397],
  ['2.14',  172],
  ['3.5',   473],
  ['3.6',   468],
  ['3.9',   253],
  ['3.10',  23, 24],
  ['3.13',  257, 475],
  ['3.14',  26, 470],
  ['5.1',   185, 156],
  ['5.2',   213, 187, 192],
  ['5.3',   280, 266, 330],
  ['5.4',   50, 205, 101],
  ['9.6',   188],
  ['9.7',   317],
  ['9.13',  437, 466],
  ['9.14',  217, 236],
  ['14.6',  185],
  ['14.7',  321],
  ['14.8',  91],
  ['14.9',  73],
  ['14.10', 303, 302],
  ['14.11', 314, 421],
  ['14.12', 201, 84],
  ['14.13', 89],
  ['14.14', 319],
  ['14.15', 89, 88],
  ['14.16', 319, 310],
  ['14.17', 86],
  ['14.18', 316, 312],
  ['14.19', 86],
  ['14.20', 316],
  ['14.21', 4],
  ['14.22', 5],
  ['14.23', 195],
  ['14.24', 357],
  ['14.25', 375],
  ['15.1',  356, 368],
  ['15.2',  296],
  ['15.3',  454],
  ['15.4',  234],
  ['15.5',  352, 366],
  ['15.6',  137],
  ['15.7',  288],
  ['15.8',  215],
  ['15.9',  397],
  ['15.10', 172],
  ['15.11', 394, 365],
  ['15.12', 136],
  ['15.13', 378],
  ['15.14', 149],
  ['15.15', 377],
  ['15.16', 148],
  ['15.17', 152],
];

export interface FaceData {
  id: string;
  detected: boolean;
  poseValid: boolean;
  rect: { x: number; y: number; w: number; h: number };
  points: Record<string, { x: number; y: number; z: number; valid: boolean; estimated: boolean; quality: number }>;
}

let landmarker: FaceLandmarker | null = null;

// Throttle: reuse last detection result to avoid running the ML model every
// frame.  On slow machines a single inference can take >500 ms which starves
// the DFX collector of frames.  10 fps detection is plenty for face tracking.
const FACE_DETECT_INTERVAL_MS = 100;
let lastDetectTimestamp = -Infinity;
let cachedFaces: FaceData[] = [];

export async function initLandmarker(onProgress?: (label: string, pct: number) => void): Promise<void> {
  // Reset cache so a fresh session always starts with a new detection.
  lastDetectTimestamp = -Infinity;
  cachedFaces = [];

  // Step 1: load WASM runtime (~30% of total wait time)
  onProgress?.('Downloading MediaPipe WASM…', 0);
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm'
  );
  onProgress?.('MediaPipe WASM ready', 30);

  // Step 2: download face_landmarker.task model with progress tracking
  const MODEL_URL =
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';
  onProgress?.('Downloading face landmark model…', 32);
  const modelBuffer = await fetchWithProgress(MODEL_URL, (loaded, total) => {
    // Map to 32–95% of total progress
    const pct = total > 0 ? 32 + (loaded / total) * 63 : 50;
    onProgress?.('Downloading face landmark model…', pct);
  });
  onProgress?.('Loading face landmark model…', 96);

  // Step 3: create landmarker from the pre-downloaded buffer
  landmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetBuffer: new Uint8Array(modelBuffer),
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numFaces: 1,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputFacialTransformationMatrixes: false,
  });
  onProgress?.('Face landmarker ready', 100);
}

async function fetchWithProgress(
  url: string,
  onChunk: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  const contentLength = Number(resp.headers.get('content-length') ?? '0');
  const reader = resp.body!.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onChunk(loaded, contentLength);
  }
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result.buffer;
}

/**
 * Run MediaPipe face detection at most every FACE_DETECT_INTERVAL_MS ms.
 * Between calls the last result is returned immediately without hitting the
 * ML model, keeping the rAF loop fast on slow / integrated-GPU machines.
 */
export function detectFaces(
  videoEl: HTMLVideoElement,
  timestamp_ms: number
): FaceData[] {
  if (!landmarker) return [];

  if (timestamp_ms - lastDetectTimestamp < FACE_DETECT_INTERVAL_MS) {
    return cachedFaces;
  }
  lastDetectTimestamp = timestamp_ms;

  const result: FaceLandmarkerResult = landmarker.detectForVideo(
    videoEl,
    timestamp_ms
  );

  if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
    cachedFaces = [];
    return cachedFaces;
  }

  const W = videoEl.videoWidth;
  const H = videoEl.videoHeight;

  cachedFaces = result.faceLandmarks.map((landmarks, idx) => {
    // Bounding box
    let tlx = W, tly = H, brx = 0, bry = 0;
    for (const lm of landmarks) {
      const sx = lm.x * W;
      const sy = lm.y * H;
      if (sx < tlx) tlx = sx;
      if (sy < tly) tly = sy;
      if (sx > brx) brx = sx;
      if (sy > bry) bry = sy;
    }
    // Expand bounding box by 5%
    const dw = (brx - tlx) * 0.05;
    const dh = (bry - tly) * 0.05;
    tlx = Math.max(0, tlx - dw);
    tly = Math.max(0, tly - 2 * dh);
    brx = Math.min(W, brx + dw);

    // MPEG-4 pose points
    const points: FaceData['points'] = {};
    for (const [id, ...indices] of MPEG4_MAP) {
      let x = 0, y = 0, z = 0;
      for (const i of indices) {
        x += landmarks[i].x * W;
        y += landmarks[i].y * H;
        z += landmarks[i].z;
      }
      const L = indices.length;
      points[id] = { x: x / L, y: y / L, z: z / L, valid: true, estimated: true, quality: 1.0 };
    }

    return {
      id: String(idx + 1),
      detected: true,
      poseValid: true,
      rect: { x: tlx, y: tly, w: brx - tlx, h: bry - tly },
      points,
    };
  });
  return cachedFaces;
}

/**
 * Run one dummy inference to force XNNPACK / GPU delegate initialisation
 * before collection starts, so the cost is paid during setup, not in the
 * rAF loop.  Call this once after initLandmarker() and startCamera().
 */
export function warmupLandmarker(videoEl: HTMLVideoElement): void {
  if (!landmarker) return;
  try {
    landmarker.detectForVideo(videoEl, 1);
    // Do NOT update lastDetectTimestamp — first collection frame must be fresh.
  } catch {
    // Warmup failures are non-fatal (e.g. video not yet ready).
  }
}
