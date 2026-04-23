import CreateDFXModule from '../dfx.js';
import type { DFXModule, DFXFactory, Collector, ChunkPayload, FaceObject, PosePoint, ConstraintCheckResult } from './types/dfx.js';
import type { FaceData } from './landmarker.js';

export interface CollectorOptions {
  studyCfgBase64: string;   // base64-encoded study config from API
  numberChunks: number;     // e.g. 6 for 30-second at 5s chunks
  chunkDurationSecs: number; // e.g. 5
  targetFPS: number;         // e.g. 30
  onProgress?: (label: string, pct: number) => void;
}

export interface ConstraintResult {
  id: string;
  passed: boolean;
  value: unknown;
}

let dfxModule: DFXModule | null = null;
let factory: DFXFactory | null = null;
let collector: Collector | null = null;
let lastStarRating = 0;

export async function initDFX(opts: CollectorOptions): Promise<void> {
  const onProgress = opts.onProgress;
  onProgress?.('Downloading DFX WASM…', 0);

  // Load the WASM module — dfx.wasm must be in /public
  dfxModule = await CreateDFXModule({
    locateFile: (url: string) => `./${url}`,
    // Emscripten progress hook — fired as the .wasm binary streams in
    onProgress: (loaded: number, total: number) => {
      if (total > 0) {
        onProgress?.('Loading DFX WASM…', (loaded / total) * 90);
      } else {
        // total unknown — show indeterminate pulse at 30%
        onProgress?.('Loading DFX WASM…', 30);
      }
    },
  });

  onProgress?.('Initializing DFX study…', 92);

  // Decode study config
  const studyCfgBytes = Uint8Array.from(
    atob(opts.studyCfgBase64),
    (c) => c.charCodeAt(0)
  );

  // Create factory and initialize study
  factory = new dfxModule.DFXFactory();
  console.log('DFX Factory version:', factory.getVersion(), 'SDK ID:', factory.getSdkID());

  const modeSuccess = factory.setMode('discrete');
  console.log('Mode set:', modeSuccess);

  factory.initializeStudy(studyCfgBytes);

  // Create collector
  collector = factory.createCollector();
  console.log('[dfxCollector] createCollector lastError:', collector.getLastErrorMessage());
  collector.setFrameOrder('RGBA'); // canvas ImageData is RGBA
  collector.setTargetFPS(opts.targetFPS);
  collector.setChunkDurationSeconds(opts.chunkDurationSecs);
  collector.setNumberChunks(opts.numberChunks);

  // Enable measurement constraints individually (avoids overwriting the full config)
  const constraintsToEnable = [
    'checkDistance',
    'checkMaxDistance',
    'checkFaceDirection',
    'checkMovement',
    'checkCentered',
  ];
  for (const id of constraintsToEnable) {
    collector.enableConstraint(id);
  }
  console.log('[dfxCollector] available constraints:', collector.getAvailableConstraints());
  console.log('[dfxCollector] enabled constraints:', collector.getEnabledConstraints());

  // Set face attributes (uncomment and adjust as needed)
  // const faceId = '1';
  // const faceAttributes = {
  //   SEX_ASSIGNED_AT_BIRTH: 1,
  //   AGE_YEARS: 2,
  //   HEIGHT_CM: 3,
  //   WEIGHT_KG: 4,
  //   SMOKER: 5,
  //   BLOOD_PRESSURE_MEDICATION: 7,
  //   DIABETES: 8,
  // };
  // const faceAttributeValue = {
  //   SEX_NOT_PROVIDED: 1,
  //   SEX_ASSIGNED_MALE_AT_BIRTH: 2,
  //   SEX_ASSIGNED_FEMALE_AT_BIRTH: 3,
  //   DIABETES_NONE: 4,
  //   DIABETES_TYPE1: 5,
  //   DIABETES_TYPE2: 6,
  //   SMOKER_TRUE: 0,
  //   SMOKER_FALSE: 1,
  //   BLOOD_PRESSURE_MEDICATION_TRUE: 1,
  //   BLOOD_PRESSURE_MEDICATION_FALSE: 0,
  // };
  // collector.setFaceAttribute(faceId, faceAttributes.SEX_ASSIGNED_AT_BIRTH, faceAttributeValue.SEX_ASSIGNED_MALE_AT_BIRTH);
  // collector.setFaceAttribute(faceId, faceAttributes.AGE_YEARS, 30);
  // collector.setFaceAttribute(faceId, faceAttributes.HEIGHT_CM, 180);
  // collector.setFaceAttribute(faceId, faceAttributes.WEIGHT_KG, 75);
  // collector.setFaceAttribute(faceId, faceAttributes.SMOKER, faceAttributeValue.SMOKER_FALSE);
  // collector.setFaceAttribute(faceId, faceAttributes.BLOOD_PRESSURE_MEDICATION, faceAttributeValue.BLOOD_PRESSURE_MEDICATION_FALSE);
  // collector.setFaceAttribute(faceId, faceAttributes.DIABETES, faceAttributeValue.DIABETES_NONE);

  onProgress?.('DFX Collector ready', 100);
}

export function startCollection(): void {
  if (!collector) throw new Error('DFX collector not initialized');
  collector.startCollection();
  const state = collector.getCollectorState();
  console.log('[dfxCollector] startCollection state:', state);
  if (state === 'Error') {
    console.error('[dfxCollector] startCollection Error lastError:', collector.getLastErrorMessage());
  }
}

export function stopCollection(): void {
  collector?.stopCollection();
}

export function cancelCollection(): void {
  collector?.cancelCollection();
}

export function getCollectorState(): string {
  if (!collector) return 'Uninitialized';
  return collector.getCollectorState();
}

export function getLastCollectorError(): string {
  return collector?.getLastErrorMessage() ?? '';
}

/**
 * Feed a frame + detected faces into the DFX collector.
 * @returns constraint violations string array (empty = OK), or null if not collecting
 */
export function feedFrame(
  imageData: ImageData,
  faces: FaceData[],
  timestamp_ms: number,
  frameNumber: number
): string[] | null {
  if (!collector || !dfxModule) return null;

  if (faces.length === 0) return ['NO_FACE_DETECTED'];

  const face0 = faces[0];

  // Create DFX frame (timestamp_ms and number MUST be non-zero)
  const dfxFrame = collector.createFrame({
    image: imageData,
    timestamp_ms: timestamp_ms || 1,
    number: frameNumber || 1,
  });

  try {
    dfxFrame.addFace(createFaceObject(face0));

    // checkConstraints returns { status, constraints } where constraints is an array
    // of violated constraint objects: each element is { constraintId: errorMessage }.
    // Order matches the reference implementation: addFace → checkConstraints →
    // defineRegions → extractChannels.
    const { constraints, status } = collector.checkConstraints(dfxFrame) as ConstraintCheckResult;

    // Collect violation IDs from the result array.
    // Each element is a single-key object; the key is the constraint ID.
    const violations: string[] = status !== 'PASS'
      ? constraints
          .map(c => Object.keys(c)[0])
          .filter((id): id is string => Boolean(id))
      : [];

    collector.defineRegions(dfxFrame);

    // Compute optical quality rating every frame for the stars UI.
    const ratingResult = dfxFrame.getOpticalQualityRating();
    // console.log('[dfxCollector] feedFrame optical quality rating:', ratingResult?.rating);
    lastStarRating = Math.round(ratingResult?.rating ?? 0);

    // Extract channels (only while collecting)
    const state = collector.getCollectorState();
    if (state === 'Collecting' || state === 'Starting') {
      collector.extractChannels(dfxFrame);

      const stateAfter = collector.getCollectorState();
      if (stateAfter === 'Error') {
        const lastError = collector.getLastErrorMessage();
        console.error('[dfxCollector] extractChannels → Error:', lastError);
        const msg = lastError.includes('Chunk contained insufficient frames')
          ? 'Measurement stop, Low Fps'
          : `Measurement stop: ${lastError}`;
        return [msg];
      }
    }

    return violations;
  } finally {
    dfxFrame.delete();
  }
}

// Build a plain JS object that Frame.addFace() accepts (it takes emscripten::val)
// Field names must match what the C++ sol/Lua binding reads:
//   faceRect: { x, y, width, height }  (cv::Rect uses width/height not w/h)
//   posePoints: { [id]: { x, y, z, valid, estimated, quality } }
function createFaceObject(faceData: FaceData): FaceObject {
  const { x, y, w, h } = faceData.rect;
  const posePoints: Record<string, PosePoint> = {};
  for (const [id, pt] of Object.entries(faceData.points)) {
    posePoints[id] = { x: pt.x, y: pt.y, z: pt.z, valid: pt.valid, estimated: pt.estimated, quality: pt.quality };
  }
  return {
    id: faceData.id,
    detected: faceData.detected,
    poseValid: faceData.poseValid,
    faceRect: { x, y, width: w, height: h },
    posePoints,
    attributes: {},
  };
}

export function isChunkReady(): boolean {
  if (!collector) return false;
  const state = collector.getCollectorState();
  return state === 'ChunkReady' || state === 'Completed';
}

export function getChunk(): ChunkPayload | null {
  if (!collector) return null;
  const state = collector.getCollectorState();
  console.log('[dfxCollector] getChunk: state =', state, '| calling getChunkData…');
  const chunkData = collector.getChunkData();
  try {
    const payload = chunkData.getChunkPayload();
    console.log('[dfxCollector] getChunk: payload.valid =', payload.valid,
      '| chunk_number =', payload.chunk_number,
      '| number_chunks =', payload.number_chunks,
      '| start_time_s =', payload.start_time_s,
      '| end_time_s =', payload.end_time_s,
      '| duration_s =', payload.duration_s,
      '| payloadBytes =', payload.payload?.byteLength ?? 0,
      '| metadataBytes =', payload.metadata?.byteLength ?? 0);
    return payload.valid ? payload : null;
  } finally {
    chunkData.delete();
  }
}

export function destroyDFX(): void {
  collector?.delete();
  factory?.delete();
  collector = null;
  factory = null;
  dfxModule = null;
  lastStarRating = 0;
}

export function getLastStarRating(): number {
  return lastStarRating;
}
