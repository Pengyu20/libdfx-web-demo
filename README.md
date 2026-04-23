# DeepAffex Extraction Library — Web Demo

This project is a complete browser-based demo showing how to integrate the **DeepAffex™ Extraction Library (DFX ExtLib)** on the Web.  
The core purpose of DFX ExtLib is to convert a series of face-tracked images into blood-flow signals (Blood-flow Extraction) — the first stage of the Transdermal Optical Imaging (TOI) pipeline. The SDK distils video frames into data chunks that are then forwarded to the DeepAffex Cloud for physiological signal analysis.

---

## Table of Contents

- [Project Structure](#project-structure)
- [Module Overview](#module-overview)
  - [dfx.js / dfx.wasm](#dfxjs--dfxwasm)
  - [src/dfxCollector.ts](#srcdfxcollectorts)
  - [src/dfxApi.ts](#srcdfxapits)
  - [src/landmarker.ts](#srclandmarkerts)
  - [src/camera.ts](#srccamerats)
  - [src/ui.ts](#srcuits)
  - [src/main.ts](#srcmaints)
  - [src/types/dfx.d.ts](#srctypesdfxdts)
- [End-to-End Measurement Flow](#end-to-end-measurement-flow)
- [dfx.js API Guide](#dfxjs-api-guide)
  - [1. Load the WASM Module](#1-load-the-wasm-module)
  - [2. Create a Factory and Initialize the Study](#2-create-a-factory-and-initialize-the-study)
  - [3. Create a Collector and Configure Parameters](#3-create-a-collector-and-configure-parameters)
  - [4. Enable Measurement Constraints](#4-enable-measurement-constraints)
  - [5. Per-Frame Processing: createFrame / addFace / defineRegions / extractChannels](#5-per-frame-processing-createframe--addface--defineregions--extractchannels)
  - [6. Retrieving a Chunk](#6-retrieving-a-chunk)
  - [7. Constraint Check API](#7-constraint-check-api)
  - [8. Collector Lifecycle Methods](#8-collector-lifecycle-methods)
- [Face Object Structure](#face-object-structure)
- [DFX Cloud REST API](#dfx-cloud-rest-api)
- [Development](#development)

---

## Project Structure

```
libdfx-web-demo/
├── dfx.js              # ES Module loader for dfx.wasm (Emscripten-generated)
├── dfx.wasm            # DFX Extraction Library WebAssembly binary
├── index.html          # Single-page app entry point with all UI layout and styles
├── package.json        # Dependencies: @mediapipe/tasks-vision, vite, typescript
├── tsconfig.json       # TypeScript compiler configuration
├── vite.config.ts      # Vite config (dev proxy, COOP/COEP headers, publicDir)
├── nginx.conf          # Production Nginx config (COOP/COEP headers + API reverse proxy)
└── src/
    ├── main.ts         # App entry point: flow orchestration, rAF loop
    ├── dfxCollector.ts # DFX WASM wrapper: init, per-frame processing, chunk management
    ├── dfxApi.ts       # DFX Cloud REST API client
    ├── camera.ts       # Camera capture and frame grabbing
    ├── landmarker.ts   # MediaPipe face landmark detection (MPEG-4 mapping)
    ├── ui.ts           # UI state management, overlay rendering, constraint badges
    └── types/
        └── dfx.d.ts    # Full TypeScript declarations for dfx.js
```

---

## Module Overview

### dfx.js / dfx.wasm

- `dfx.js`: Emscripten-generated ES Module glue code responsible for loading `dfx.wasm`.  
  The `WasmWrapperPost.js` section attaches high-level APIs (`createFrame`, `addFace`, etc.) to class prototypes after the module is ready.
- `dfx.wasm`: WebAssembly binary of the DFX Extraction Library, embedding sol2/Lua bindings and exposing C++ classes via Embind.

> **Note**: The server must set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` response headers to enable SharedArrayBuffer / WASM streaming.

---

### src/dfxCollector.ts

A complete wrapper layer over the DFX WASM module. Exposes a plain-function interface and hides all WASM internals.

| Export | Description |
|---|---|
| `initDFX(opts)` | Loads WASM, creates Factory, initialises Study, creates Collector, enables constraints |
| `startCollection()` | Calls `collector.startCollection()` to begin data collection |
| `stopCollection()` | Stops collection |
| `cancelCollection()` | Cancels collection |
| `feedFrame(imageData, faces, timestamp_ms, frameNumber)` | Called every frame: creates frame, adds face, checks constraints, extracts channels; returns list of violated constraints |
| `isChunkReady()` | Returns whether a complete chunk is ready to upload |
| `getChunk()` | Retrieves the current `ChunkPayload` |
| `getCollectorState()` | Returns the Collector's current state string |
| `getLastCollectorError()` | Returns the last error message |
| `getLastStarRating()` | Returns the most recent optical quality star rating (0–5, integer) |
| `destroyDFX()` | Releases all WASM resources |

---

### src/dfxApi.ts

TypeScript client for the DFX Cloud REST API v2. All requests are forwarded through a same-origin reverse proxy (Vite proxy in development).

| Function | HTTP | Description |
|---|---|---|
| `registerLicense(key, restUrl)` | `POST /organizations/licenses` | Exchange a License Key for a Device Token |
| `retrieveSdkStudyConfig(studyId)` | `POST /studies/sdkconfig` | Fetch the Base64-encoded Study config file |
| `createMeasurement(studyId)` | `POST /measurements` | Create a new measurement, returns Measurement ID |
| `restAddData(measurementId, action, payload)` | `POST /measurements/{ID}/data` | Upload a data chunk (`FIRST::PROCESS` / `CHUNK::PROCESS` / `LAST::PROCESS`) |
| `getIntermediateResults(measurementId, chunkOrder)` | `GET /measurements/{ID}/results/{n}` | Poll intermediate results for a given chunk |
| `configureApi(config)` | — | Set the global Device Token and API Base URL |

---

### src/landmarker.ts

Face landmark detection module based on **MediaPipe FaceLandmarker** (VIDEO mode).

Key features:
- Maps MediaPipe's 478 raw landmarks to **MPEG-4 standard keypoints** (~100 named points such as `'9.3'`, `'3.2'`, etc.) required by the DFX SDK
- Throttled at **100 ms** (`FACE_DETECT_INTERVAL_MS = 100`) to avoid redundant inference; cached results are reused between calls
- Outputs `FaceData` objects containing: face bounding rect, MPEG-4 keypoint coordinates, validity flags

| Export | Description |
|---|---|
| `initLandmarker(onProgress?)` | Downloads and initialises the FaceLandmarker model (float16) |
| `warmupLandmarker(videoEl)` | Warms up the XNNPACK/GPU delegate to avoid first-frame latency |
| `detectFaces(videoEl, timestamp_ms)` | Runs detection (throttled), returns `FaceData[]` |

---

### src/camera.ts

Camera utility functions targeting 640×480 @ 30fps.

| Export | Description |
|---|---|
| `startCamera(videoEl)` | Requests `getUserMedia` and attaches the stream to the `<video>` element |
| `stopCamera(videoEl)` | Stops all media tracks |
| `captureFrame(videoEl, canvas, ctx)` | Draws the current frame to an offscreen canvas, returns RGBA `ImageData` |
| `CAMERA_WIDTH / HEIGHT / FPS` | Camera resolution constants (640 / 480 / 30) |

---

### src/ui.ts

UI state management and visual feedback module.

| Export | Description |
|---|---|
| `AppState` | State enum: `IDLE` → `INITIALIZING` → `READY` → `COLLECTING` → `ANALYZING` → `COMPLETED` / `ERROR` |
| `initUI(...)` | Binds DOM elements |
| `renderOverlay(faces, violations, appState, starRating?)` | Draws face rect, state label, constraint badges, star rating widget, and controls Start button visibility |
| `showInitProgress(label, pct)` | Shows the initialisation progress bar overlay |
| `showResults(result)` | Renders signal charts (HR, HRV, etc.) |
| `startCountdown(totalSecs)` | Starts the SVG ring countdown timer |
| `showError(msg)` | Displays an error message |

Constraint badge label mapping:

| Constraint ID | Badge Label |
|---|---|
| `checkDistance` | Too Far |
| `checkMaxDistance` | Too Close |
| `checkFaceDirection` | Looking Away |
| `checkMovement` | Moving |
| `checkCentered` | Off Center |
| `NO_FACE_DETECTED` | No Face |

**Star rating widget**: a 5-star `★` row overlay (bottom-right of video) is visible whenever a face is present (`READY` or `COLLECTING` state). Filled stars (gold) reflect the current optical quality rating rounded to the nearest integer.

---

### src/main.ts

The main application controller, wiring all modules together across two phases:

- **Prepare phase** (Prepare button): Register License → Fetch Study Config → Start camera → Init MediaPipe → Init DFX WASM → Start preview rAF loop
- **Collecting phase** (Start button): Create Measurement → Start DFX collection → rAF loop begins extracting channels → Upload chunks → Poll results → Display physiological signals

Each rAF iteration: `captureFrame` → `detectFaces` → `feedFrame` (constraint check + optical quality rating) → `renderOverlay` (star rating + Start button visibility) → (when collecting) detect chunk ready and upload.

The **Start Measurement** button is controlled entirely by `renderOverlay`: it is visible only when `appState === 'READY'`, a face is detected, and all constraints pass.

---

### src/types/dfx.d.ts

Complete TypeScript declaration file for `dfx.js`, covering:

- `EmbindEnumVal`, `ChannelOrderEnum`, `FaceAttributeEnum`, `FaceAttributeValueEnum`
- `ChunkPayload`, `CreateFrameOptions`, `PosePoint`, `FaceObject`
- `ConstraintCheckResult` — `{ status: string; constraints: Array<Record<string, string>> }`
- `DFXFrame` (`addFace`, `addMarker`, `getOpticalQualityRating`, `delete`)
- `ChunkData` (`getChunkPayload`, `delete`)
- `Collector` (30+ methods covering lifecycle, configuration, frame processing, constraints, attributes)
- `DFXFactory` (`createCollector`, `initializeStudy`, `getVersion`, `getSdkID`)
- `DFXModule` (top-level module entry point)

---

## End-to-End Measurement Flow

```
User enters License Key + Study ID + Region
         │
         ▼
[Step 1] registerLicense()          POST /organizations/licenses
         │ → deviceToken
         ▼
[Step 2] retrieveSdkStudyConfig()   POST /studies/sdkconfig
         │ → studyCfgBase64
         ▼
[Step 3] startCamera()              getUserMedia (640×480 @ 30fps)
         │
         ▼
[Step 4] initLandmarker()           Download MediaPipe face_landmarker.task
         │ warmupLandmarker()
         ▼
[Step 5] initDFX(studyCfgBase64)    Load dfx.wasm
         │ factory = new DFXFactory()
         │ factory.initializeStudy(studyCfgBytes)
         │ collector = factory.createCollector()
         │ collector.setFrameOrder('RGBA')
         │ collector.setTargetFPS(30)
         │ collector.setChunkDurationSeconds(5)
         │ collector.setNumberChunks(6)
         │ collector.enableConstraint(id)  × 5
         ▼
[Preview Loop starts — rAF]
         │ detectFaces() + checkConstraints() + renderOverlay()
         │ (extractChannels not yet called)
         ▼
[Step 6] createMeasurement()        POST /measurements
         │ → measurementId
         ▼
[Step 7] collector.startCollection()
         │
         ▼
[Collecting Loop — rAF, every frame]
       captureFrame()
       → detectFaces(videoEl, timestamp_ms)
       → collector.createFrame({ image, timestamp_ms, number })
       → dfxFrame.addFace(faceObject)
       → collector.checkConstraints(dfxFrame)  ← returns { status, constraints[] }
       → collector.defineRegions(dfxFrame)
       → dfxFrame.getOpticalQualityRating()    ← { rating: 0–5 float }
       → collector.extractChannels(dfxFrame)   ← actual blood-flow extraction
       → dfxFrame.delete()
       │
       ├─ isChunkReady() → uploadChunk()
       │    getChunkData() → chunk.getChunkPayload()
       │    restAddData(measurementId, action, payload)
       │         action: FIRST::PROCESS / CHUNK::PROCESS / LAST::PROCESS
       │
       └─ Poll getIntermediateResults() every 1 s
            → showResults()
         ▼
[All chunks uploaded]
  setAppState('ANALYZING') → wait for final poll result
         ▼
[setAppState('COMPLETED')]
```

---

## dfx.js API Guide

### 1. Load the WASM Module

```typescript
import CreateDFXModule from '../dfx.js';

const dfxModule = await CreateDFXModule({
  locateFile: (url: string) => `./${url}`,  // tell the loader where dfx.wasm lives
});
```

### 2. Create a Factory and Initialize the Study

```typescript
const factory = new dfxModule.DFXFactory();
console.log(factory.getVersion(), factory.getSdkID());

factory.setMode('discrete');  // 'discrete' or 'continuous'

// studyCfgBytes comes from the REST API: POST /studies/sdkconfig → ConfigFile (base64-decoded)
factory.initializeStudy(studyCfgBytes);  // studyCfgBytes: Uint8Array
```

### 3. Create a Collector and Configure Parameters

```typescript
const collector = factory.createCollector();

collector.setFrameOrder('RGBA');          // canvas ImageData is in RGBA format
collector.setTargetFPS(30);               // target frame rate
collector.setChunkDurationSeconds(5);     // duration of each chunk in seconds
collector.setNumberChunks(6);             // total chunks (6 × 5 s = 30 s measurement)
```

### 4. Enable Measurement Constraints

```typescript
// Enable individually to avoid setConstraintsConfig() overwriting the entire config schema
collector.enableConstraint('checkDistance');      // subject too far
collector.enableConstraint('checkMaxDistance');   // subject too close
collector.enableConstraint('checkFaceDirection'); // face not facing camera
collector.enableConstraint('checkMovement');      // excessive movement
collector.enableConstraint('checkCentered');      // face not centred

// Query available / enabled constraint lists
collector.getAvailableConstraints(); // → string[]
collector.getEnabledConstraints();   // → string[]
```

### 5. Per-Frame Processing: createFrame / addFace / checkConstraints / defineRegions / extractChannels

```typescript
// timestamp_ms must be monotonically increasing — use performance.now(), never reset it
const dfxFrame = collector.createFrame({
  image: imageData,          // ImageData from canvas.getImageData()
  timestamp_ms: performance.now(),
  number: frameNumber,       // 1-based frame counter
});

// 1. Add face data (see Face Object Structure below)
dfxFrame.addFace(faceObject);

// 2. Check constraints immediately after addFace
const { status, constraints } = collector.checkConstraints(dfxFrame);
// status === 'PASS' means all constraints are satisfied
// constraints is an array of violated constraint objects: [{ checkDistance: 'Too Far' }, ...]

// 3. Define ROI regions
collector.defineRegions(dfxFrame);

// 4. Get rating (always, for live display)
const { rating } = dfxFrame.getOpticalQualityRating(); // 0.0–5.0 float

// 5. Only call after startCollection() — performs the actual channel extraction
collector.extractChannels(dfxFrame);

// Must be released manually — Emscripten does not GC WASM objects
dfxFrame.delete();
```

### 6. Retrieving a Chunk

```typescript
const state = collector.getCollectorState();
// Possible states: 'Idle' | 'Ready' | 'Collecting' | 'ChunkReady' | 'Completed' | 'Error'

if (state === 'ChunkReady' || state === 'Completed') {
  const chunkData = collector.getChunkData();
  const payload = chunkData.getChunkPayload();
  // payload.payload      → Uint8Array  binary data to upload to the cloud
  // payload.metadata     → Uint8Array
  // payload.chunk_number / number_chunks / start_time_s / end_time_s / duration_s
  chunkData.delete();
}
```

### 7. Constraint Check API

`checkConstraints()` returns a `ConstraintCheckResult` directly — no need to poll `getConstraintErrorMessage` per-constraint.

```typescript
// Call after addFace (before or after defineRegions)
const { status, constraints } = collector.checkConstraints(dfxFrame);
// status:      'PASS' | 'FAIL'
// constraints: array of violated constraint objects, each { constraintId: errorMessage }

// Extract violated IDs:
const violations: string[] = status !== 'PASS'
  ? constraints.map(c => Object.keys(c)[0]).filter(Boolean)
  : [];
// e.g. violations = ['checkDistance', 'checkCentered']
```

### 8. Collector Lifecycle Methods

```typescript
collector.startCollection();   // begin collection (enters Collecting state)
collector.stopCollection();    // normal stop
collector.cancelCollection();  // cancel and reset
collector.forceComplete();     // force completion (skips remaining frames)
collector.resetCollection();   // reset to initial state

collector.getCollectorState();      // → current state string
collector.getLastErrorMessage();    // → last error message
```

### 9. Optical Quality Rating

An optical quality star rating (0–5) is computed every frame from the face ROI histograms and displayed as a `★★★★★` widget overlaid on the video (bottom-right corner).

```typescript

// Then retrieve the rating — returned as { rating: number } (0.0–5.0 float)
const { rating } = dfxFrame.getOpticalQualityRating();
const stars = Math.round(rating); // 0–5 integer for display
```

The widget is shown whenever a face is detected (states `READY` / `COLLECTING`) and hidden otherwise. Each `★` turns gold when its index is less than the rounded integer rating.

---

## Face Object Structure

`dfxFrame.addFace()` accepts a plain JS object (`emscripten::val`). Field names must exactly match what the WASM binding expects:

```typescript
const faceObject = {
  id: '1',                          // string type, starting from '1'
  detected: true,
  poseValid: true,
  faceRect: {
    x: 120, y: 80,
    width: 200, height: 250,        // use width/height, not w/h
  },
  posePoints: {
    '9.3': {                        // MPEG-4 keypoint ID
      point: { x: 320, y: 240, z: 0.01 },  // nested point object — NOT flat { x, y, z }
      valid: true,
      estimated: true,
      quality: 1.0,
    },
    // ... ~100 MPEG-4 keypoints
  },
  attributes: {},                   // optional face attributes
};
```

> **Important**: Each keypoint's coordinates must use a **nested `point: { x, y, z }` object**, not a flat `{ x, y, z, ... }` structure. This is required by the sol2/Lua binding inside the WASM binary.

---

## DFX Cloud REST API

| Endpoint | Method | Path | Auth |
|---|---|---|---|
| Register License | POST | `/organizations/licenses` | None |
| Fetch Study Config | POST | `/studies/sdkconfig` | Bearer Token |
| Create Measurement | POST | `/measurements` | Bearer Token |
| Upload Chunk | POST | `/measurements/{ID}/data` | Bearer Token |
| Get Intermediate Results | GET | `/measurements/{ID}/results/{chunkOrder}` | Bearer Token |

`Action` field values when uploading chunks:

| Chunk position | Action |
|---|---|
| First chunk (index 0) | `FIRST::PROCESS` |
| Middle chunks | `CHUNK::PROCESS` |
| Last chunk | `LAST::PROCESS` |

---

## Development

```bash
# Install dependencies
npm install

# Start the dev server (includes Vite reverse proxy + COOP/COEP headers)
npm run dev
```

Place `dfx.js` and `dfx.wasm` in the project root. `npm run prepare` will automatically copy them to the `public/` directory.

**Browser requirements:**

- WebAssembly and SharedArrayBuffer support
- `getUserMedia` access (requires HTTPS or localhost)
- WebGL or WASM support (for the MediaPipe GPU delegate)


---

## 目录

- [项目文件结构](#项目文件结构)
- [核心模块说明](#核心模块说明)
  - [dfx.js / dfx.wasm](#dfxjs--dfxwasm)
  - [src/dfxCollector.ts](#srcdfxcollectorts)
  - [src/dfxApi.ts](#srcdfxapits)
  - [src/landmarker.ts](#srclandmarkerts)
  - [src/camera.ts](#srccamerats)
  - [src/ui.ts](#srcuits)
  - [src/main.ts](#srcmaints)
  - [src/types/dfx.d.ts](#srctypesdfxdts)
- [完整测量流程](#完整测量流程)
- [dfx.js 核心 API 调用指南](#dfxjs-核心-api-调用指南)
  - [1. 加载 WASM 模块](#1-加载-wasm-模块)
  - [2. 创建 Factory 与初始化 Study](#2-创建-factory-与初始化-study)
  - [3. 创建 Collector 并配置参数](#3-创建-collector-并配置参数)
  - [4. 启用测量约束（Constraints）](#4-启用测量约束constraints)
  - [5. 逐帧处理：createFrame / addFace / defineRegions / extractChannels](#5-逐帧处理createframe--addface--defineregions--extractchannels)
  - [6. 获取数据块（Chunk）](#6-获取数据块chunk)
  - [7. 约束检查 API](#7-约束检查-api)
  - [8. Collector 生命周期方法](#8-collector-生命周期方法)
- [Face Object 数据结构](#face-object-数据结构)
- [DFX Cloud REST API](#dfx-cloud-rest-api)
- [开发与部署](#开发与部署)

---

## 项目文件结构

```
libdfx-web-demo/
├── dfx.js              # DFX WASM 的 ES Module 加载器（Emscripten 生成）
├── dfx.wasm            # DFX 提取库 WebAssembly 二进制
├── index.html          # 单页应用入口，包含所有 UI 布局与样式
├── package.json        # 依赖：@mediapipe/tasks-vision, vite, typescript
├── tsconfig.json       # TypeScript 编译配置
├── vite.config.ts      # Vite 配置（dev proxy、COOP/COEP 头、publicDir）
├── nginx.conf          # 生产环境 Nginx 配置（COOP/COEP 头 + API 反向代理）
└── src/
    ├── main.ts         # 应用主入口：流程编排、rAF 循环
    ├── dfxCollector.ts # DFX WASM 封装：初始化、逐帧处理、Chunk 管理
    ├── dfxApi.ts       # DFX Cloud REST API 客户端
    ├── camera.ts       # 摄像头采集与帧捕获
    ├── landmarker.ts   # MediaPipe 人脸关键点检测（MPEG-4 映射）
    ├── ui.ts           # UI 状态管理、Overlay 绘制、约束徽章
    └── types/
        └── dfx.d.ts    # dfx.js 完整 TypeScript 类型声明
```

---

## 核心模块说明

### dfx.js / dfx.wasm

- `dfx.js`：Emscripten 生成的 ES Module 胶水代码，负责加载 `dfx.wasm`。  
  `WasmWrapperPost.js` 段在模块加载完成后向各类原型上挂载高层 API（`createFrame`、`addFace` 等）。
- `dfx.wasm`：DFX 提取库的 WebAssembly 二进制，内嵌 sol2/Lua 绑定，通过 Embind 暴露 C++ 类。

> **注意**：运行时必须设置 `Cross-Origin-Opener-Policy: same-origin` 和 `Cross-Origin-Embedder-Policy: require-corp` 响应头，才能开启 SharedArrayBuffer / WASM streaming。

---

### src/dfxCollector.ts

DFX WASM 的完整封装层，对外暴露纯函数接口，隐藏所有 WASM 细节。

| 导出函数 | 说明 |
|---|---|
| `initDFX(opts)` | 加载 WASM、创建 Factory、初始化 Study、创建 Collector、启用约束 |
| `startCollection()` | 调用 `collector.startCollection()`，开始数据采集 |
| `stopCollection()` | 停止采集 |
| `cancelCollection()` | 取消采集 |
| `feedFrame(imageData, faces, timestamp_ms, frameNumber)` | 每帧调用：创建帧、添加人脸、检查约束、提取信道；返回违规约束列表 |
| `isChunkReady()` | 检查是否有完整数据块可上传 |
| `getChunk()` | 取出当前数据块（`ChunkPayload`） |
| `getCollectorState()` | 返回 Collector 当前状态字符串 |
| `getLastCollectorError()` | 返回最后一条错误消息 |
| `getLastStarRating()` | 返回最近一帧的光学质量星级评分（0–5，整数） |
| `destroyDFX()` | 释放所有 WASM 资源 |

---

### src/dfxApi.ts

DFX Cloud REST API v2 的 TypeScript 客户端，所有请求通过同源反向代理转发（开发环境走 Vite proxy，生产环境走 Nginx）。

| 函数 | HTTP | 说明 |
|---|---|---|
| `registerLicense(key, restUrl)` | `POST /organizations/licenses` | 用 License Key 换取 Device Token |
| `retrieveSdkStudyConfig(studyId)` | `POST /studies/sdkconfig` | 获取 Base64 编码的 Study 配置文件 |
| `createMeasurement(studyId)` | `POST /measurements` | 创建新的测量任务，返回 Measurement ID |
| `restAddData(measurementId, action, payload)` | `POST /measurements/{ID}/data` | 上传一个数据块（action: `FIRST::PROCESS` / `CHUNK::PROCESS` / `LAST::PROCESS`） |
| `getIntermediateResults(measurementId, chunkOrder)` | `GET /measurements/{ID}/results/{n}` | 轮询某个块的中间结果 |
| `configureApi(config)` | — | 设置全局 Device Token 与 API Base URL |

---

### src/landmarker.ts

基于 **MediaPipe FaceLandmarker**（VIDEO 模式）的人脸关键点检测模块。

主要功能：
- 将 MediaPipe 的 478 个地标映射为 **MPEG-4 标准关键点**（约 100 个命名点，如 `'9.3'`、`'3.2'` 等），供 DFX SDK 使用
- 以 **100 ms 节流**（`FACE_DETECT_INTERVAL_MS = 100`）避免重复推理，帧间复用缓存结果
- 输出 `FaceData` 对象：包含人脸矩形、MPEG-4 关键点坐标、有效性标志

| 导出函数 | 说明 |
|---|---|
| `initLandmarker(onProgress?)` | 下载并初始化 FaceLandmarker 模型（float16） |
| `warmupLandmarker(videoEl)` | 预热 XNNPACK/GPU delegate，避免首帧延迟 |
| `detectFaces(videoEl, timestamp_ms)` | 执行检测，返回 `FaceData[]`（有节流） |

---

### src/camera.ts

摄像头工具函数，目标分辨率 640×480 @ 30fps。

| 导出 | 说明 |
|---|---|
| `startCamera(videoEl)` | 请求 `getUserMedia`，绑定到 `<video>` |
| `stopCamera(videoEl)` | 停止所有媒体轨道 |
| `captureFrame(videoEl, canvas, ctx)` | 将当前帧绘制到离屏 Canvas，返回 `ImageData`（RGBA） |
| `CAMERA_WIDTH / HEIGHT / FPS` | 摄像头分辨率常量（640 / 480 / 30） |

---

### src/ui.ts

UI 状态管理与视觉反馈模块。

| 导出 | 说明 |
|---|---|
| `AppState` | 状态枚举：`IDLE` → `INITIALIZING` → `READY` → `COLLECTING` → `ANALYZING` → `COMPLETED` / `ERROR` |
| `initUI(...)` | 绑定 DOM 元素 |
| `renderOverlay(faces, violations, appState, starRating?)` | 绘制人脸矩形框、状态文字、约束徽章、星级评分组件，并控制 Start 按钮的显示/隐藏 |
| `showInitProgress(label, pct)` | 显示初始化进度条覆盖层 |
| `showResults(result)` | 渲染信号图表（HR、HRV 等） |
| `startCountdown(totalSecs)` | 启动倒计时环形进度条（SVG） |
| `showError(msg)` | 显示错误提示 |

约束徽章标签映射：

| 约束 ID | 显示文字 |
|---|---|
| `checkDistance` | Too Far |
| `checkMaxDistance` | Too Close |
| `checkFaceDirection` | Looking Away |
| `checkMovement` | Moving |
| `checkCentered` | Off Center |
| `NO_FACE_DETECTED` | No Face |

**星级评分组件**：视频右下角悬浮展示 5 颗星（`★`），在检测到人脸时（`READY` 或 `COLLECTING` 状态）显示。金色填充的星星数量由当前帧的光学质量评分四舍五入后决定。

---

### src/main.ts

应用主控制器，负责串联所有模块，管理两个阶段：

- **Prepare 阶段**（点击 Prepare 按钮）：注册 License → 获取 Study Config → 启动摄像头 → 初始化 MediaPipe → 初始化 DFX WASM → 启动预览 rAF 循环
- **Collecting 阶段**（点击 Start 按钮）：创建 Measurement → 启动 DFX 采集 → rAF 循环开始提取信道 → 逐块上传 → 轮询结果 → 显示生理信号

rAF 循环每帧执行：`captureFrame` → `detectFaces` → `feedFrame`（约束检查 + 光学质量评分）→ `renderOverlay`（星级显示 + Start 按钮可见性控制）→ （采集中时）检测 Chunk 就绪并上传。

**Start Measurement 按钮**的显示完全由 `renderOverlay` 控制：仅当 `appState === 'READY'`、检测到人脸且所有约束通过时才显示，点击后立即隐藏，直到下一次 Prepare 完成。

---

### src/types/dfx.d.ts

`dfx.js` 的完整 TypeScript 声明文件，涵盖：

- `EmbindEnumVal`、`ChannelOrderEnum`、`FaceAttributeEnum`、`FaceAttributeValueEnum`
- `ChunkPayload`、`CreateFrameOptions`、`PosePoint`、`FaceObject`
- `ConstraintCheckResult` — `{ status: string; constraints: Array<Record<string, string>> }`
- `DFXFrame`（`addFace`、`addMarker`、`getOpticalQualityRating`、`delete`）
- `ChunkData`（`getChunkPayload`、`delete`）
- `Collector`（30+ 方法，覆盖生命周期、配置、帧处理、约束、属性）
- `DFXFactory`（`createCollector`、`initializeStudy`、`getVersion`、`getSdkID`）
- `DFXModule`（顶层模块入口）

---

## 完整测量流程

```
用户填写 License Key + Study ID + 区域
         │
         ▼
[Step 1] registerLicense()          POST /organizations/licenses
         │ → deviceToken
         ▼
[Step 2] retrieveSdkStudyConfig()   POST /studies/sdkconfig
         │ → studyCfgBase64
         ▼
[Step 3] startCamera()              getUserMedia (640×480 @ 30fps)
         │
         ▼
[Step 4] initLandmarker()           下载 MediaPipe face_landmarker.task
         │ warmupLandmarker()
         ▼
[Step 5] initDFX(studyCfgBase64)    加载 dfx.wasm
         │ factory = new DFXFactory()
         │ factory.initializeStudy(studyCfgBytes)
         │ collector = factory.createCollector()
         │ collector.setFrameOrder('RGBA')
         │ collector.setTargetFPS(30)
         │ collector.setChunkDurationSeconds(5)
         │ collector.setNumberChunks(6)
         │ collector.enableConstraint(id)  × 5
         ▼
[Preview Loop starts — rAF]
         │ detectFaces() + checkConstraints() + renderOverlay()
         │ (extractChannels 尚未调用)
         ▼
[Step 6] createMeasurement()        POST /measurements
         │ → measurementId
         ▼
[Step 7] collector.startCollection()
         │
         ▼
[Collecting Loop — rAF]
  每帧：captureFrame()
       → detectFaces(videoEl, timestamp_ms)
       → collector.createFrame({ image, timestamp_ms, number })
       → dfxFrame.addFace(faceObject)
       → collector.checkConstraints(dfxFrame)  ← 返回 { status, constraints[] }
       → collector.defineRegions(dfxFrame)
       → dfxFrame.getOpticalQualityRating()    ← { rating: 0–5 float }
       → collector.extractChannels(dfxFrame)   ← 实际提取血流信号
       → dfxFrame.delete()
       │
       ├─ isChunkReady() → uploadChunk()
       │    getChunkData() → chunk.getChunkPayload()
       │    restAddData(measurementId, action, payload)
       │         action: FIRST::PROCESS / CHUNK::PROCESS / LAST::PROCESS
       │
       └─ 轮询 getIntermediateResults() 每 1 秒
            → showResults()
         ▼
[全部 Chunk 上传完成]
  setAppState('ANALYZING') → 等待最终轮询结果
         ▼
[setAppState('COMPLETED')]
```

---

## dfx.js 核心 API 调用指南

### 1. 加载 WASM 模块

```typescript
import CreateDFXModule from '../dfx.js';

const dfxModule = await CreateDFXModule({
  locateFile: (url: string) => `./${url}`,  // 告知加载器 dfx.wasm 路径
});
```

### 2. 创建 Factory 与初始化 Study

```typescript
const factory = new dfxModule.DFXFactory();
console.log(factory.getVersion(), factory.getSdkID());

factory.setMode('discrete');  // 'discrete' 或 'continuous'

// studyCfgBytes 来自 REST API: POST /studies/sdkconfig → ConfigFile (base64 解码)
factory.initializeStudy(studyCfgBytes);  // studyCfgBytes: Uint8Array
```

### 3. 创建 Collector 并配置参数

```typescript
const collector = factory.createCollector();

collector.setFrameOrder('RGBA');          // Canvas ImageData 为 RGBA 格式
collector.setTargetFPS(30);               // 目标帧率
collector.setChunkDurationSeconds(5);     // 每块时长（秒）
collector.setNumberChunks(6);             // 总块数（6 块 × 5s = 30s 测量）
```

### 4. 启用测量约束（Constraints）

```typescript
// 逐个启用，避免 setConstraintsConfig() 覆盖整个配置 schema
collector.enableConstraint('checkDistance');     // 距离过远
collector.enableConstraint('checkMaxDistance');  // 距离过近
collector.enableConstraint('checkFaceDirection');// 面部朝向
collector.enableConstraint('checkMovement');     // 面部运动
collector.enableConstraint('checkCentered');     // 面部居中

// 查询可用约束列表
collector.getAvailableConstraints(); // → string[]
collector.getEnabledConstraints();   // → string[]
```

### 5. 逐帧处理：createFrame / addFace / checkConstraints / defineRegions / extractChannels

```typescript
// timestamp_ms 必须单调递增（使用 performance.now()，勿重置）
const dfxFrame = collector.createFrame({
  image: imageData,          // HTMLImageData（canvas getImageData 结果）
  timestamp_ms: performance.now(),
  number: frameNumber,       // 从 1 开始的帧序号
});

// 1. 添加人脸数据（见下方 Face Object 结构）
dfxFrame.addFace(faceObject);

// 2. 紧接 addFace 后检查约束
const { status, constraints } = collector.checkConstraints(dfxFrame);
// status === 'PASS' 代表所有约束均通过
// constraints 是违规约束对象数组：[{ checkDistance: 'Too Far' }, ...]

// 3. 定义 ROI 区域
collector.defineRegions(dfxFrame);

// 4. 获取星级评分（每帧均需调用，用于实时展示）
const { rating } = dfxFrame.getOpticalQualityRating(); // 0.0–5.0 浮点数

// 5. 仅在 startCollection() 之后调用——实际提取血流信道
collector.extractChannels(dfxFrame);

// 用完必须手动释放（Emscripten 不会自动 GC）
dfxFrame.delete();
```

### 6. 获取数据块（Chunk）

```typescript
// 检测 Collector 状态
const state = collector.getCollectorState();
// 状态枚举: 'Idle' | 'Ready' | 'Collecting' | 'ChunkReady' | 'Completed' | 'Error'

if (state === 'ChunkReady' || state === 'Completed') {
  const chunkData = collector.getChunkData();
  const payload = chunkData.getChunkPayload();
  // payload.payload    → Uint8Array  上传给云端的二进制数据
  // payload.metadata   → Uint8Array
  // payload.chunk_number / number_chunks / start_time_s / end_time_s / duration_s
  chunkData.delete();
}
```

### 7. 约束检查 API

`checkConstraints()` 直接返回 `ConstraintCheckResult`，无需再逐个调用 `getConstraintErrorMessage`。

```typescript
// 在 addFace 之后调用
const { status, constraints } = collector.checkConstraints(dfxFrame);
// status:      'PASS' | 'FAIL'
// constraints: 违规约束对象数组，每个元素为 { 约束ID: 错误描述 }

// 提取违规约束 ID：
const violations: string[] = status !== 'PASS'
  ? constraints.map(c => Object.keys(c)[0]).filter(Boolean)
  : [];
// 例如：violations = ['checkDistance', 'checkCentered']
```

### 8. Collector 生命周期方法

```typescript
collector.startCollection();   // 开始采集（进入 Collecting 状态）
collector.stopCollection();    // 正常结束
collector.cancelCollection();  // 取消并重置
collector.forceComplete();     // 强制完成（跳过剩余帧）
collector.resetCollection();   // 重置到初始状态

collector.getCollectorState();      // → 当前状态字符串
collector.getLastErrorMessage();    // → 最后一条错误信息
```

### 9. 光学质量星级评分

每帧均可获取 0–5 星的光学质量评分，并通过悬浮在视频右下角的 `★★★★★` 组件实时展示。

```typescript

// 再获取评分——返回 { rating: number }（0.0–5.0 浮点数）
const { rating } = dfxFrame.getOpticalQualityRating();
const stars = Math.round(rating); // 0–5 整数，用于界面展示
```

当检测到人脸时（`READY` / `COLLECTING` 状态）星级组件显示，否则隐藏。金色 `★` 的数量等于四舍五入后的整数评分值。

---

## Face Object 数据结构

`dfxFrame.addFace()` 接受普通 JS 对象（`emscripten::val`），字段名须与 WASM 绑定完全匹配：

```typescript
const faceObject = {
  id: '1',                          // 字符串类型，从 '1' 开始
  detected: true,
  poseValid: true,
  faceRect: {
    x: 120, y: 80,
    width: 200, height: 250,        // 注意是 width/height，不是 w/h
  },
  posePoints: {
    '9.3': {                        // MPEG-4 关键点 ID
      point: { x: 320, y: 240, z: 0.01 },  // 嵌套 point 对象（非扁平结构）
      valid: true,
      estimated: true,
      quality: 1.0,
    },
    // ... 约 100 个 MPEG-4 关键点
  },
  attributes: {},                   // 可选的人脸属性
};
```

> **重要**：`posePoints` 中每个关键点的坐标必须使用嵌套的 `point: { x, y, z }` 对象，而非扁平的 `{ x, y, z, ... }` 结构。这由 WASM 内部的 sol2/Lua 绑定决定。

---

## DFX Cloud REST API

| 接口 | 方法 | 路径 | 认证 |
|---|---|---|---|
| 注册 License | POST | `/organizations/licenses` | 无 |
| 获取 Study 配置 | POST | `/studies/sdkconfig` | Bearer Token |
| 创建测量 | POST | `/measurements` | Bearer Token |
| 上传数据块 | POST | `/measurements/{ID}/data` | Bearer Token |
| 获取中间结果 | GET | `/measurements/{ID}/results/{chunkOrder}` | Bearer Token |

上传数据块时 `Action` 字段的取值规则：

| 块序号 | Action |
|---|---|
| 第 0 块（首块） | `FIRST::PROCESS` |
| 中间块 | `CHUNK::PROCESS` |
| 最后一块 | `LAST::PROCESS` |

---

## 开发与部署

### 开发环境

```bash
# 安装依赖
npm install

# 启动开发服务器（含 Vite 反向代理 + COOP/COEP 头）
npm run dev
```

将 `dfx.js` 和 `dfx.wasm` 放置于项目根目录，`npm run prepare` 会自动复制到 `public/` 目录。

### 生产部署

```bash
npm run build   # 输出至 dist/
```

将 `dist/` 目录部署到 Web 服务器，并使用 `nginx.conf` 配置：
- 设置 `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` 响应头
- 配置 `/dfxapi-cn/` → `https://api.deepaffex.cn` 反向代理
- 配置 `/dfxapi-int/` → `https://api.deepaffex.ai` 反向代理

### 浏览器要求

- 支持 WebAssembly 与 SharedArrayBuffer
- 支持 `getUserMedia`（需 HTTPS 或 localhost）
- 支持 WebGL 或 WASM（MediaPipe GPU delegate）
