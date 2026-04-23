// TypeScript declarations for the DFX WASM Emscripten module (dfx.js)
// Methods are added to class prototypes via addOnPostRun in dfx.js.

// ---------------------------------------------------------------------------
// Emscripten embind enum value wrapper
// Each enum value is a JS object with a numeric `.value` property.
// ---------------------------------------------------------------------------
export interface EmbindEnumVal {
  readonly value: number;
}

// ---------------------------------------------------------------------------
// ChannelOrder enum  (Module.ChannelOrder)
// Controls the color / channel layout of raw image data fed to the collector.
// ---------------------------------------------------------------------------
export interface ChannelOrderEnum {
  readonly BGR:          EmbindEnumVal; // 1
  readonly RGB:          EmbindEnumVal; // 2
  readonly BGRA:         EmbindEnumVal; // 3
  readonly RGBA:         EmbindEnumVal; // 4  (canvas ImageData default)
  readonly Infrared:     EmbindEnumVal; // 5
  readonly Infrared888:  EmbindEnumVal; // 6
  readonly BGR_Infrared: EmbindEnumVal; // 7
  readonly RGB_Infrared: EmbindEnumVal; // 8
  readonly Gray:         EmbindEnumVal; // 9
  readonly values: Record<number, EmbindEnumVal>;
}

// ---------------------------------------------------------------------------
// FaceAttribute enum  (Module.FaceAttribute)
// Keys used with Collector.setFaceAttribute().
// ---------------------------------------------------------------------------
export interface FaceAttributeEnum {
  readonly SEX_ASSIGNED_AT_BIRTH:     EmbindEnumVal; // 1
  readonly AGE_YEARS:                 EmbindEnumVal; // 2
  readonly HEIGHT_CM:                 EmbindEnumVal; // 3
  readonly WEIGHT_KG:                 EmbindEnumVal; // 4
  readonly SMOKER:                    EmbindEnumVal; // 5
  readonly BLOOD_PRESSURE_MEDICATION: EmbindEnumVal; // 7
  readonly DIABETES:                  EmbindEnumVal; // 8
  readonly values: Record<number, EmbindEnumVal>;
}

// ---------------------------------------------------------------------------
// FaceAttributeValue enum  (Module.FaceAttributeValue)
// Categorical values used with Collector.setFaceAttribute().
// Numeric attributes (age, height, weight) are passed as plain numbers.
// ---------------------------------------------------------------------------
export interface FaceAttributeValueEnum {
  readonly SEX_NOT_PROVIDED:             EmbindEnumVal;
  readonly SEX_ASSIGNED_MALE_AT_BIRTH:   EmbindEnumVal;
  readonly SEX_ASSIGNED_FEMALE_AT_BIRTH: EmbindEnumVal;
  readonly DIABETES_NONE:                EmbindEnumVal;
  readonly DIABETES_TYPE1:               EmbindEnumVal;
  readonly DIABETES_TYPE2:               EmbindEnumVal;
  readonly values: Record<number, EmbindEnumVal>;
}

// ---------------------------------------------------------------------------
// ChunkPayload — returned by ChunkData.getChunkPayload()
// ---------------------------------------------------------------------------
export interface ChunkPayload {
  valid: boolean;
  payload: Uint8Array;
  metadata: Uint8Array;
  chunk_number: number;
  number_chunks: number;
  start_time_s: number;
  end_time_s: number;
  duration_s: number;
}

// ---------------------------------------------------------------------------
// Options for Collector.createFrame()
// ---------------------------------------------------------------------------
export interface CreateFrameOptions {
  image: ImageData | Uint8Array;
  timestamp_ms: number; // MUST be non-zero
  number: number;       // MUST be non-zero
  rows?: number;        // required when image is Uint8Array
  cols?: number;        // required when image is Uint8Array
}

// ---------------------------------------------------------------------------
// Pose point inside a face object
// ---------------------------------------------------------------------------
export interface PosePoint {
  x: number;
  y: number;
  z: number;
  valid: boolean;
  estimated: boolean;
  quality: number;
}

// ---------------------------------------------------------------------------
// Face data object passed to DFXFrame.addFace()
// addFace accepts emscripten::val, so this is a plain JS object.
// ---------------------------------------------------------------------------
export interface FaceObject {
  id: string;
  detected: boolean;
  poseValid: boolean;
  faceRect: { x: number; y: number; width: number; height: number };
  posePoints: Record<string, PosePoint>;
  attributes: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// DFXFrame — returned by Collector.createFrame()
// ---------------------------------------------------------------------------
export interface DFXFrame {
  addFace(faceData: FaceObject): void;
  addMarker(data: Record<string, unknown>): void;
  /** Computes optical quality metrics — must be called before getOpticalQualityRating(). */
  getOpticalQualityMetrics(): Record<string, unknown>;
  /** Returns { rating } where rating is a 0–5 float (round to int for display). */
  getOpticalQualityRating(): { rating: number };
  $$ : { ptr: number };
  delete(): void;
}

// ---------------------------------------------------------------------------
// ChunkData — returned by Collector.getChunkData()
// ---------------------------------------------------------------------------
export interface ChunkData {
  getChunkPayload(): ChunkPayload;
  delete(): void;
}

// ---------------------------------------------------------------------------
// Result returned by Collector.checkConstraints()
// status:      overall pass/fail string (e.g. 'PASS' / 'FAIL')
// constraints: array of violated constraint objects; each element is a
//              single-key map  { constraintId: errorMessage }
// ---------------------------------------------------------------------------
export interface ConstraintCheckResult {
  status: string;
  constraints: Array<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------
export interface Collector {
  // Frame order (color channel layout of input images)
  setFrameOrder(order: string | number | EmbindEnumVal): void;
  getFrameOrder(): string;

  // Measurement lifecycle
  startCollection(): void;
  stopCollection(): void;
  cancelCollection(): void;
  forceComplete(): void;
  resetCollection(): void;
  getCollectorState(): string;
  getLastErrorMessage(): string;

  // Configuration
  setTargetFPS(fps: number): void;
  setChunkDurationSeconds(secs: number): void;
  getChunkDurationSeconds(): number;
  setNumberChunks(n: number): void;
  getNumberChunks(): number;

  // Frame processing
  createFrame(options: CreateFrameOptions): DFXFrame;
  defineRegions(frame: DFXFrame): void;
  extractChannels(frame: DFXFrame): void;

  // Chunk management
  isChunkReady(): boolean;
  getChunkData(): ChunkData;

  // Constraints
  checkConstraints(frame: DFXFrame): ConstraintCheckResult;
  /** Returns parsed JSON config object, or null when key yields no data. */
  getConstraintsConfig(key?: string): Record<string, unknown> | null;
  /** One-argument form: pass a JSON object as the full constraint config. */
  setConstraintsConfig(json: Record<string, unknown>): number;
  /** Two-argument form: set a named sub-key of the constraint config. */
  setConstraintsConfig(key: string, value: unknown): number;
  getEnabledConstraints(): string[];
  getAvailableConstraints(): string[];
  enableConstraint(id: string): void;
  disableConstraint(id: string): void;
  getConstraintErrorMessage(id: string): string;

  // Measurement
  /** Returns 0 on success, non-zero on error. */
  prepareMeasurement(buffer: Uint8Array): number;
  /** Returns JSON-encoded result string, or null on failure. */
  decodeMeasurementResult(buffer: Uint8Array): string | null;

  // Model
  /** modelType is a numeric model-type identifier; returns 0 on success. */
  initializeModel(modelType: number, buffer: Uint8Array): number;

  // Face / subject attributes
  setFaceAttribute(faceId: string, attribute: number | EmbindEnumVal, value: number | EmbindEnumVal): void;
  getFaceIdentifiers(): string[];
  getDesiredFaceAttributes(): Record<string, unknown>;

  // Device attributes
  setDeviceAttribute(key: number | string, value: number): void;
  getDeviceAttribute(key: number | string): number;
  getDesiredDeviceAttributes(): Record<string, unknown>;

  // Regions
  getRegionNames(): string[];
  getRegionPolygon(name: string): number[][];
  getRegionHistogram(name: string): Record<string, unknown>;
  getRegionIntProperty(name: string, key: string): number;
  getRequiredPosePointIDs(): string[];

  // Quality metrics and star ratings
  getOpticalQualityMetrics(): Record<string, unknown>;
  getOpticalQualityRating(): number;
  getQualityMetrics(): Record<string, unknown>;
  getStarRating(): number;
  setStarRating(rating: number): void;
  clearStarRegions(): void;
  addStarRegion(data: Record<string, unknown>): void;
  setCloudResultsFeedback(data: Record<string, unknown>): void;
  getMarkers(): Record<string, unknown>[];

  // Debug / visualisation
  enableDebugLog(enabled?: boolean): void;
  enableFigures(enabled?: boolean): void;

  delete(): void;
}

// ---------------------------------------------------------------------------
// DFXFactory
// ---------------------------------------------------------------------------
export interface DFXFactory {
  getVersion(): string;
  getSdkID(): string;
  /** Returns true on success. */
  setMode(mode: string): boolean;
  getMode(): string;
  getLastErrorMessage(): string;
  /** Returns 0 on success, non-zero on error. */
  initializeStudy(studyCfgData: Uint8Array): number;
  createCollector(): Collector;
  delete(): void;
}

// ---------------------------------------------------------------------------
// DFXModule — the resolved WASM module object
// ---------------------------------------------------------------------------
export interface DFXModule extends EmscriptenModule {
  // Embind class constructors
  DFXFactory: new () => DFXFactory;
  Collector:  new () => Collector;
  ChunkData:  new () => ChunkData;
  Frame:      new () => DFXFrame;

  // Embind enums
  ChannelOrder:       ChannelOrderEnum;
  FaceAttribute:      FaceAttributeEnum;
  FaceAttributeValue: FaceAttributeValueEnum;

  // Internal WASM heap helpers (used by post-load wrappers; avoid direct use)
  _copyBufferToLocalHeap(buffer: Uint8Array | Uint8ClampedArray): Uint8Array & { byteOffset: number };
  _freeLocalHeapBytes(heapBytes: { byteOffset: number }): void;
}

declare function CreateDFXModule(overrides?: Partial<EmscriptenModule>): Promise<DFXModule>;
export default CreateDFXModule;

// Minimal EmscriptenModule interface for our use-case
interface EmscriptenModule {
  locateFile?: (url: string, scriptDirectory: string) => string;
  onProgress?: (loaded: number, total: number) => void;
}
