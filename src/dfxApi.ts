/**
 * DFX Cloud API v2 — REST client
 *
 * Endpoints:
 *   POST /organizations/licenses          registerLicense
 *   POST /studies/sdkconfig               retrieveSdkStudyConfig
 *   POST /measurements                    createMeasurement
 *   POST /measurements/{ID}/data          restAddData
 *   GET  /measurements/{ID}/results/{n}   getIntermediateResults
 *   GET  /measurements/{ID}               retrieveMeasurement
 */

// In production these paths are handled by the server-side reverse proxy
// (see nginx.conf).  In Vite dev mode the proxy rules in vite.config.ts
// serve the same purpose — requests never leave the same origin.
const PROXY_CN  = '/dfxapi-cn';
const PROXY_INT = '/dfxapi-int';

// Map the full API base URLs to the corresponding same-origin proxy path.
// Used as the fallback when configureApi() has not been called yet.
function urlToProxy(url: string): string {
  if (url.includes('deepaffex.ai'))  return PROXY_INT;
  if (url.includes('deepaffex.cn'))  return PROXY_CN;
  return url; // already a relative path or unknown — pass through
}

export interface ApiConfig {
  deviceToken: string;
  restUrl?: string;
}

export interface RegisterLicenseResult {
  deviceToken: string;
  refreshToken: string;
  deviceId: string;
}

export interface AddDataResult {
  id: string;
  chunkOrder: number;
}

export interface IntermediateResult {
  MeasurementID: string;
  MeasurementDataID: string;
  MeasurementResultID: string;
  Multiplier: number;
  Channels: Record<string, { Data: number[]; Channel: string }>;
  Error: { Code: string };
  Signals?: unknown;
}

/** Returns true only when the response carries real computed channel data. */
function hasChannelData(r: IntermediateResult): boolean {
  if (!r || typeof r !== 'object') return false;
  if (!r.MeasurementID) return false;
  if (!r.Channels || typeof r.Channels !== 'object') return false;
  const keys = Object.keys(r.Channels);
  if (keys.length === 0) return false;
  return keys.some((k) => Array.isArray(r.Channels[k]?.Data) && r.Channels[k].Data.length > 0);
}

let cfg: ApiConfig | null = null;

function getRest(): string {
  const raw = cfg?.restUrl ?? PROXY_CN;
  return urlToProxy(raw);
}
function getToken(): string {
  if (!cfg?.deviceToken) throw new Error('API not configured — no device token');
  return cfg.deviceToken;
}

export function configureApi(config: ApiConfig): void {
  cfg = config;
}

// ---------------------------------------------------------------------------
// REST: register a license key → get device token (no auth required)
// ---------------------------------------------------------------------------
export async function registerLicense(
  licenseKey: string,
  restUrl?: string,
): Promise<RegisterLicenseResult> {
  const base = urlToProxy(restUrl ?? PROXY_CN);
  console.log('[dfxApi] registerLicense → POST', `${base}/organizations/licenses`);
  const resp = await fetch(`${base}/organizations/licenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Key: licenseKey,
      DeviceTypeID: 'ANDROID_PHONE',
      Name: 'DFX Web Monitor',
      Identifier: 'DFXCLIENT',
      Version: '2.9.5-CN-Debug',
    }),
  });
  console.log('[dfxApi] registerLicense ← HTTP', resp.status);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`registerLicense failed: ${resp.status} ${text}`);
  }
  const data = await resp.json() as { Token: string; RefreshToken: string; DeviceID: string };
  const tokenPreview = data.Token ? data.Token.slice(0, 20) + '…' : '(empty)';
  console.log('[dfxApi] registerLicense ✓ DeviceID:', data.DeviceID, '| token preview:', tokenPreview);
  cfg = { deviceToken: data.Token, restUrl };
  return { deviceToken: data.Token, refreshToken: data.RefreshToken, deviceId: data.DeviceID };
}

// ---------------------------------------------------------------------------
// REST: retrieve SDK study config data → returns base64-encoded config
// ---------------------------------------------------------------------------
export async function retrieveSdkStudyConfig(
  studyId: string,
  sdkId?: string,
): Promise<string> {
  const body: Record<string, string> = { StudyID: studyId };
  if (sdkId) body['SDKID'] = sdkId;
  console.log('[dfxApi] retrieveSdkStudyConfig → POST', `${getRest()}/studies/sdkconfig`, '| body:', body);
  const resp = await fetch(`${getRest()}/studies/sdkconfig`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${getToken()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  console.log('[dfxApi] retrieveSdkStudyConfig ← HTTP', resp.status);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`retrieveSdkStudyConfig failed: ${resp.status} ${text}`);
  }
  const data = await resp.json() as { ConfigFile: string };
  console.log('[dfxApi] retrieveSdkStudyConfig ✓ ConfigFile length:', data.ConfigFile?.length);
  return data.ConfigFile;
}

// ---------------------------------------------------------------------------
// REST: Create a new measurement
// ---------------------------------------------------------------------------
export async function createMeasurement(studyId: string): Promise<string> {
  console.log('[dfxApi] createMeasurement → POST', `${getRest()}/measurements`, '| StudyID:', studyId);
  const resp = await fetch(`${getRest()}/measurements`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${getToken()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ StudyID: studyId }),
  });
  console.log('[dfxApi] createMeasurement ← HTTP', resp.status);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`createMeasurement failed: ${resp.status} ${text}`);
  }
  const data = await resp.json() as { ID: string };
  console.log('[dfxApi] createMeasurement ✓ measurementId:', data.ID);
  return data.ID;
}

// ---------------------------------------------------------------------------
// REST: add data chunk  POST /measurements/{ID}/data
// ---------------------------------------------------------------------------
export async function restAddData(
  measurementId: string,
  action: string,
  payload: Uint8Array,
): Promise<AddDataResult> {
  const payloadB64 = uint8ToBase64(payload);
  console.log('[dfxApi] restAddData → POST', `${getRest()}/measurements/${measurementId}/data`,
    '| action:', action, '| payloadBytes:', payload.byteLength);
  const resp = await fetch(`${getRest()}/measurements/${measurementId}/data`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${getToken()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ Action: action, Payload: payloadB64 }),
  });
  console.log('[dfxApi] restAddData ← HTTP', resp.status);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`restAddData failed: ${resp.status} ${text}`);
  }
  const data = await resp.json() as { ID: string; ChunkOrder: number };
  console.log('[dfxApi] restAddData ✓ ID:', data.ID, '| ChunkOrder:', data.ChunkOrder);
  return { id: data.ID, chunkOrder: data.ChunkOrder };
}

// ---------------------------------------------------------------------------
// REST: get intermediate results  GET /measurements/{ID}/results/{chunkOrder}
// ---------------------------------------------------------------------------
export async function getIntermediateResults(
  measurementId: string,
  chunkOrder: number,
): Promise<IntermediateResult | null> {
  const url = `${getRest()}/measurements/${measurementId}/results/${chunkOrder}`;
  console.log('[dfxApi] getIntermediateResults → GET', url);
  const resp = await fetch(url, {
    headers: { 'Authorization': `Bearer ${getToken()}` },
  });
  console.log('[dfxApi] getIntermediateResults ← HTTP', resp.status, '| chunkOrder:', chunkOrder);
  if (resp.status === 404 || resp.status === 204) return null; // not ready yet
  if (!resp.ok) {
    const text = await resp.text();
    console.warn('[dfxApi] getIntermediateResults non-OK:', resp.status, text);
    return null;
  }
  const data = await resp.json() as IntermediateResult;
  if (!hasChannelData(data)) {
    console.log('[dfxApi] getIntermediateResults: 200 but no channel data yet for chunkOrder', chunkOrder);
    return null;
  }
  // Validate that the server returned the chunk we actually requested.
  // MeasurementDataID format: "<measurementId>:<chunkOrder>"
  const returnedChunkOrder = parseInt(data.MeasurementDataID?.split(':').pop() ?? '-1', 10);
  if (returnedChunkOrder !== chunkOrder) {
    console.log('[dfxApi] getIntermediateResults: chunkOrder mismatch — requested', chunkOrder, 'but got', returnedChunkOrder, '— not ready yet');
    return null;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Utility: Uint8Array → base64 string
// ---------------------------------------------------------------------------
function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// REST: retrieve final measurement result
// ---------------------------------------------------------------------------
export async function retrieveMeasurement(measurementId: string): Promise<unknown> {
  console.log('[dfxApi] retrieveMeasurement → GET', `${getRest()}/measurements/${measurementId}`);
  const resp = await fetch(`${getRest()}/measurements/${measurementId}`, {
    headers: { 'Authorization': `Bearer ${getToken()}` },
  });
  console.log('[dfxApi] retrieveMeasurement ← HTTP', resp.status);
  if (!resp.ok) throw new Error(`retrieveMeasurement failed: ${resp.status}`);
  return resp.json();
}
