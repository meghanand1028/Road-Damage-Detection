import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { userSession } from './userSession';

export type ModelKey = 'yolov5m' | 'yolov7' | 'tph_yolov5';
export type DamageCode = 'D00' | 'D10' | 'D20' | 'D40';
export type DetectionSeverity = 'High' | 'Medium' | 'Low';

export interface ModelSpec {
  key: ModelKey;
  name: string;
  tag: string;
  description: string;
  onnxFile: string;
  onnxSizeMb: number;
  ptFile: string;
  ptSizeMb: number;
  inputTensor: string;
  outputTensor: string;
  metrics: {
    map50: number;
    precision: number;
    recall: number;
    f1: number;
  };
}

export interface DamageClassSpec {
  id: number;
  code: DamageCode;
  label: string;
  shortLabel: string;
  color: string;
}

export interface DetectionBox {
  damage_code: DamageCode;
  damage_type: string;
  confidence: number;
  severity: DetectionSeverity;
  bbox_xyxy: [number, number, number, number];
  gps_lat: number | null;
  gps_lon: number | null;
}

export interface PeakSignal {
  damage_code: DamageCode;
  damage_type: string;
  confidence: number;
}

export interface AnalysisResult {
  image: string;
  model_key?: ModelKey;
  model_used: string;
  inference_ms?: number;
  image_size?: { width: number; height: number };
  peak_signal?: PeakSignal | null;
  detections: DetectionBox[];
}

export interface SectionImageItem {
  id: string;
  uri: string;
  filename: string;
  naturalSize?: { width: number; height: number };
  result?: AnalysisResult;
  error?: string;
  analyzedAt?: string;
}

export interface AnalysisSection {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  modelKey: ModelKey;
  items: SectionImageItem[];
}

export interface SectionSummary {
  imageCount: number;
  analyzedCount: number;
  pendingCount: number;
  totalDefects: number;
  potholeCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  classCounts: Record<DamageCode, number>;
}

export const RDD_MODELS: ModelSpec[] = [
  {
    key: 'yolov5m',
    name: 'YOLOv5m',
    tag: 'Recommended',
    description: 'Best overall mAP@0.5 accuracy and balanced speed',
    onnxFile: 'frontend_models/yolov5m_rdd2022.onnx',
    onnxSizeMb: 80.0,
    ptFile: 'frontend_models/yolov5m_rdd2022.pt',
    ptSizeMb: 40.3,
    inputTensor: 'images [1, 3, 640, 640]',
    outputTensor: 'output0 [1, 25200, 9]',
    metrics: { map50: 0.1451, precision: 0.223, recall: 0.2301, f1: 0.2265 },
  },
  {
    key: 'yolov7',
    name: 'YOLOv7',
    tag: 'CNN Detector',
    description: 'Alternative high-capacity CNN road defect detector',
    onnxFile: 'frontend_models/yolov7_rdd2022.onnx',
    onnxSizeMb: 139.3,
    ptFile: 'frontend_models/yolov7_rdd2022.pt',
    ptSizeMb: 71.4,
    inputTensor: 'images [1, 3, 640, 640]',
    outputTensor: 'output [1, 25200, 9]',
    metrics: { map50: 0.0753, precision: 0.3683, recall: 0.1178, f1: 0.1785 },
  },
  {
    key: 'tph_yolov5',
    name: 'TPH-YOLOv5',
    tag: '4-Scale P2–P5',
    description: 'Transformer Prediction Head for tiny cracks & drone photos',
    onnxFile: 'frontend_models/tph_yolov5_rdd2022.onnx',
    onnxSizeMb: 82.2,
    ptFile: 'frontend_models/tph_yolov5_rdd2022.pt',
    ptSizeMb: 41.5,
    inputTensor: 'images [1, 3, 640, 640]',
    outputTensor: 'output0 [1, 102000, 9]',
    metrics: { map50: 0.016, precision: 0.5179, recall: 0.0836, f1: 0.144 },
  },
];

export const DAMAGE_CLASSES: DamageClassSpec[] = [
  { id: 0, code: 'D00', label: 'D00 Longitudinal Crack', shortLabel: 'Longitudinal', color: '#FF5050' },
  { id: 1, code: 'D10', label: 'D10 Transverse Crack', shortLabel: 'Transverse', color: '#50C850' },
  { id: 2, code: 'D20', label: 'D20 Alligator Crack', shortLabel: 'Alligator', color: '#5082FF' },
  { id: 3, code: 'D40', label: 'D40 Pothole', shortLabel: 'Pothole', color: '#FFBE00' },
];

export const DAMAGE_CLASS_MAP: Record<DamageCode, DamageClassSpec> = {
  D00: DAMAGE_CLASSES[0],
  D10: DAMAGE_CLASSES[1],
  D20: DAMAGE_CLASSES[2],
  D40: DAMAGE_CLASSES[3],
};

const SERVER_URL_KEY = '@civicroad_model_server_url';
const SECTIONS_STORAGE_KEY = '@civicroad_analysis_sections';

function getExpoHostIp(): string | null {
  const rawUri =
    Constants.expoConfig?.hostUri ||
    Constants.expoGoConfig?.debuggerHost ||
    (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      .manifest2?.extra?.expoGo?.debuggerHost ||
    Constants.linkingUri;
  if (!rawUri) return null;
  const withoutScheme = rawUri.replace(/^[a-z]+:\/\//i, '');
  const host = withoutScheme.split(':')[0]?.split('/')[0]?.trim();
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;
  return host;
}

export function getCandidateServerUrls(customUrl?: string): string[] {
  const candidates: string[] = [];
  const add = (u?: string | null) => {
    if (!u) return;
    const norm = normalizeServerUrl(u);
    if (norm && !candidates.includes(norm)) {
      candidates.push(norm);
    }
  };

  add(customUrl);
  add(process.env.EXPO_PUBLIC_MODEL_API_URL);

  const expoHost = getExpoHostIp();
  if (expoHost) {
    add(`http://${expoHost}:8000`);
  }

  if (Platform.OS === 'android') {
    add('http://10.0.2.2:8000');
  }
  add('http://localhost:8000');
  add('http://127.0.0.1:8000');

  return candidates;
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function getSavedServerUrl(): Promise<string> {
  const candidates = getCandidateServerUrls();
  try {
    const saved = await AsyncStorage.getItem(SERVER_URL_KEY);
    if (saved) return normalizeServerUrl(saved);
  } catch {
    // Ignore storage read errors
  }
  return candidates[0] || 'http://localhost:8000';
}

export async function saveServerUrl(url: string): Promise<string> {
  const normalized = normalizeServerUrl(url);
  await AsyncStorage.setItem(SERVER_URL_KEY, normalized).catch(() => {});
  return normalized;
}

export async function checkServerHealth(
  serverUrl: string,
  timeoutMs = 3000
): Promise<{ online: boolean; models: string[]; message: string }> {
  const base = normalizeServerUrl(serverUrl);
  if (!base) {
    return { online: false, models: [], message: 'Model engine endpoint missing.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = await userSession.getAuthHeaders();
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { online: false, models: [], message: `Model engine HTTP ${res.status}` };
    }
    const data = await res.json();
    const models = Array.isArray(data.models) ? (data.models as string[]) : [];
    return {
      online: true,
      models,
      message: `${models.length} RDD2022 models ready`,
    };
  } catch {
    return {
      online: false,
      models: [],
      message: 'Model engine offline on local network',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function autoConnectModelEngine(
  preferredUrl?: string
): Promise<{ online: boolean; url: string; models: string[]; message: string }> {
  const saved = await AsyncStorage.getItem(SERVER_URL_KEY).catch(() => null);
  const candidates = getCandidateServerUrls(preferredUrl || saved || undefined);

  for (const candidate of candidates) {
    const status = await checkServerHealth(candidate, 2500);
    if (status.online) {
      await saveServerUrl(candidate);
      return { online: true, url: candidate, models: status.models, message: status.message };
    }
  }

  const fallback = candidates[0] || 'http://localhost:8000';
  return {
    online: false,
    url: fallback,
    models: [],
    message: 'Model engine offline',
  };
}

export interface AnalyzeParams {
  serverUrl?: string;
  imageUri: string;
  imageBase64?: string;
  modelName: ModelKey;
  confThres: number;
  iouThres: number;
  maxDet: number;
  enabledClasses: DamageCode[];
}

const imageBase64Cache = new Map<string, string>();

export function cacheImageBase64(uri: string, base64?: string | null): void {
  if (uri && base64) {
    imageBase64Cache.set(uri, base64);
  }
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      if (idx >= 0) {
        resolve(result.slice(idx + 1));
      } else if (result) {
        resolve(result);
      } else {
        reject(new Error('Unable to read image data.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(blob);
  });
}

export async function readLocalUriAsBase64(uri: string): Promise<string> {
  if (uri.startsWith('data:')) {
    const commaIdx = uri.indexOf(',');
    return commaIdx >= 0 ? uri.slice(commaIdx + 1) : uri;
  }

  const cached = imageBase64Cache.get(uri);
  if (cached) return cached;

  const blob: Blob = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => {
      if (xhr.response) {
        resolve(xhr.response as Blob);
      } else {
        reject(new Error('Empty image response.'));
      }
    };
    xhr.onerror = () => reject(new Error('Unable to load selected image file.'));
    xhr.responseType = 'blob';
    xhr.open('GET', uri, true);
    xhr.send(null);
  });

  const b64 = await readBlobAsBase64(blob);
  imageBase64Cache.set(uri, b64);
  return b64;
}

export async function analyzeRoadImage(params: AnalyzeParams): Promise<AnalysisResult> {
  let base = params.serverUrl ? normalizeServerUrl(params.serverUrl) : '';
  if (!base) {
    const conn = await autoConnectModelEngine();
    if (!conn.online) {
      throw new Error(
        'Model engine is not reachable yet. Start the app with `npm start` or ensure your phone and PC share the same Wi-Fi.'
      );
    }
    base = conn.url;
  }

  const authHeaders = await userSession.getAuthHeaders();
  const rawName = params.imageUri.split('/').pop()?.split('?')[0] || 'road_sample.jpg';
  const filename = /\.(jpe?g|png)$/i.test(rawName) ? rawName : `${rawName}.jpg`;
  const isRemoteUrl = /^https?:\/\//i.test(params.imageUri);

  let requestBody: Record<string, string>;
  if (isRemoteUrl) {
    requestBody = {
      image_url: params.imageUri,
      filename,
      model_name: params.modelName,
      conf_thres: params.confThres.toFixed(2),
      iou_thres: params.iouThres.toFixed(2),
      max_det: String(params.maxDet),
    };
  } else {
    const imageBase64 = params.imageBase64 || (await readLocalUriAsBase64(params.imageUri));
    requestBody = {
      image_base64: imageBase64,
      filename,
      model_name: params.modelName,
      conf_thres: params.confThres.toFixed(2),
      iou_thres: params.iouThres.toFixed(2),
      max_det: String(params.maxDet),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(`${base}/predict`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.error || `Inference failed (HTTP ${response.status})`);
    }

    const enabledSet = new Set<DamageCode>(params.enabledClasses);
    const rawDetections: DetectionBox[] = Array.isArray(payload?.detections)
      ? payload.detections
      : [];
    const filtered = rawDetections
      .filter((d) => enabledSet.has(d.damage_code))
      .slice(0, params.maxDet);

    return {
      image: payload?.image || filename,
      model_key: payload?.model_key || params.modelName,
      model_used: payload?.model_used || params.modelName,
      inference_ms: payload?.inference_ms,
      image_size: payload?.image_size,
      peak_signal: payload?.peak_signal || null,
      detections: filtered,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Model inference timed out. Check that inference_server.py is reachable.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function getNextDefaultSectionName(sections: AnalysisSection[]): string {
  const existing = new Set(sections.map((s) => s.name.trim().toLowerCase()));
  let idx = 1;
  while (existing.has(`road analysis ${idx}`)) {
    idx += 1;
  }
  return `Road Analysis ${idx}`;
}

export async function loadAnalysisSections(): Promise<AnalysisSection[]> {
  let localSections: AnalysisSection[] = [];
  try {
    const raw = await AsyncStorage.getItem(SECTIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        localSections = parsed as AnalysisSection[];
      }
    }
  } catch {
    localSections = [];
  }

  try {
    const {
      fetchAnalysisSectionsFromFirestore,
      saveAnalysisSectionToFirestore,
    } = await import('./firestoreService');
    const remoteSections = await fetchAnalysisSectionsFromFirestore();

    if (remoteSections.length > 0) {
      // Merge local item URIs if remote references firestore placeholder, or hydrate in background
      const localItemUriById = new Map<string, string>();
      localSections.forEach((sec) => {
        sec.items.forEach((it) => {
          if (it.uri && !it.uri.startsWith('firestore:')) {
            localItemUriById.set(it.id, it.uri);
          }
        });
      });

      const merged = remoteSections.map((sec) => ({
        ...sec,
        items: sec.items.map((it) => {
          const localUri = localItemUriById.get(it.id);
          if (it.uri?.startsWith('firestore:') && localUri) {
            return { ...it, uri: localUri };
          }
          return it;
        }),
      }));

      // Hydrate any remaining firestore-stored images from analysisImages collection
      const hydrated = await Promise.all(merged.map((sec) => hydrateSectionImagesFromDb(sec)));
      await AsyncStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify(hydrated)).catch(() => {});
      return hydrated;
    }

    // If Firestore is empty and user had local sections, push them to Firestore
    if (localSections.length > 0) {
      await Promise.all(
        localSections.map(async (sec) => {
          await saveAnalysisSectionToFirestore(sec);
          await Promise.all(sec.items.map((it) => persistSectionImageToDb(sec.id, it)));
        })
      ).catch(() => {});
    }
  } catch {
    // Offline or Firestore unavailable: fall back to AsyncStorage
  }

  return localSections;
}

export async function saveAnalysisSections(sections: AnalysisSection[]): Promise<void> {
  await AsyncStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify(sections)).catch(() => {});
}

export async function hydrateSectionImagesFromDb(
  section: AnalysisSection
): Promise<AnalysisSection> {
  const needsHydration = section.items.some(
    (it) => !it.uri || it.uri.startsWith('firestore:')
  );
  if (!needsHydration) return section;

  try {
    const { fetchAnalysisImagesForSection } = await import('./firestoreService');
    const records = await fetchAnalysisImagesForSection(section.id);
    if (records.length === 0) return section;

    const byId = new Map(records.map((r) => [r.id, r]));
    return {
      ...section,
      items: section.items.map((it) => {
        const rec = byId.get(it.id);
        if (rec?.imageDataUrl && (!it.uri || it.uri.startsWith('firestore:'))) {
          return {
            ...it,
            uri: rec.imageDataUrl,
            naturalSize: it.naturalSize || rec.naturalSize,
          };
        }
        return it;
      }),
    };
  } catch {
    return section;
  }
}

export async function persistSectionImageToDb(
  sectionId: string,
  item: SectionImageItem
): Promise<void> {
  try {
    const session = userSession.getSession();
    let dataUrl: string | undefined;

    if (item.uri.startsWith('data:')) {
      if (item.uri.length <= 750000) {
        dataUrl = item.uri;
      }
    } else if (/^https?:\/\//i.test(item.uri)) {
      dataUrl = item.uri;
    } else if (!item.uri.startsWith('firestore:')) {
      try {
        const b64 = await readLocalUriAsBase64(item.uri);
        if (b64 && b64.length <= 720000) {
          dataUrl = `data:image/jpeg;base64,${b64}`;
        }
      } catch {
        // Ignore if local file cannot be read
      }
    }

    const { saveAnalysisImageToFirestore } = await import('./firestoreService');
    await saveAnalysisImageToFirestore({
      id: item.id,
      sectionId,
      filename: item.filename,
      naturalSize: item.naturalSize,
      imageDataUrl: dataUrl,
      detections: item.result?.detections,
      modelUsed: item.result?.model_used,
      inferenceMs: item.result?.inference_ms,
      uploadedByUid: session?.uid,
      uploadedByEmail: session?.email || session?.phone || session?.username,
      analyzedAt: item.analyzedAt,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[ModelAnalysisService] Failed to persist image to Firestore.', err);
  }
}

export async function syncSectionToDb(section: AnalysisSection): Promise<void> {
  try {
    const session = userSession.getSession();
    const { saveAnalysisSectionToFirestore } = await import('./firestoreService');
    await saveAnalysisSectionToFirestore({
      ...section,
      createdByUid: session?.uid,
      createdByName: session?.username || session?.email || 'DPW Admin',
    });
  } catch (err) {
    console.warn('[ModelAnalysisService] Failed to sync section to Firestore.', err);
  }
}

export async function deleteSectionFromDb(sectionId: string): Promise<void> {
  try {
    const { deleteAnalysisSectionFromFirestore } = await import('./firestoreService');
    await deleteAnalysisSectionFromFirestore(sectionId);
  } catch (err) {
    console.warn('[ModelAnalysisService] Failed to delete section from Firestore.', err);
  }
}

export async function deleteImageFromDb(imageId: string): Promise<void> {
  try {
    const { deleteAnalysisImageFromFirestore } = await import('./firestoreService');
    await deleteAnalysisImageFromFirestore(imageId);
  } catch (err) {
    console.warn('[ModelAnalysisService] Failed to delete image from Firestore.', err);
  }
}

export function summarizeSection(section: AnalysisSection): SectionSummary {
  const classCounts: Record<DamageCode, number> = {
    D00: 0,
    D10: 0,
    D20: 0,
    D40: 0,
  };
  let analyzedCount = 0;
  let totalDefects = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;

  for (const item of section.items) {
    if (item.result) {
      analyzedCount += 1;
      for (const det of item.result.detections) {
        totalDefects += 1;
        if (det.damage_code in classCounts) {
          classCounts[det.damage_code] += 1;
        }
        if (det.severity === 'High') highCount += 1;
        else if (det.severity === 'Medium') mediumCount += 1;
        else lowCount += 1;
      }
    }
  }

  return {
    imageCount: section.items.length,
    analyzedCount,
    pendingCount: Math.max(0, section.items.length - analyzedCount),
    totalDefects,
    potholeCount: classCounts.D40,
    highCount,
    mediumCount,
    lowCount,
    classCounts,
  };
}

export interface WrittenSectionSummary {
  conditionLabel: string;
  conditionTone: 'critical' | 'moderate' | 'minor' | 'clean';
  overviewText: string;
  findings: string[];
  recommendation: string;
  shareText: string;
}

export function buildWrittenSectionSummary(section: AnalysisSection): WrittenSectionSummary | null {
  const summary = summarizeSection(section);
  if (summary.analyzedCount === 0) return null;

  const modelName = RDD_MODELS.find((m) => m.key === section.modelKey)?.name || section.modelKey;
  const damagedIndices: number[] = [];
  const cleanIndices: number[] = [];
  const potholeIndices: number[] = [];
  const highSevIndices: number[] = [];
  const crackIndices: number[] = [];

  section.items.forEach((item, idx) => {
    if (!item.result) return;
    const imgNum = idx + 1;
    const dets = item.result.detections;
    if (dets.length === 0) {
      cleanIndices.push(imgNum);
      return;
    }
    damagedIndices.push(imgNum);
    if (dets.some((d) => d.damage_code === 'D40')) potholeIndices.push(imgNum);
    if (dets.some((d) => d.severity === 'High')) highSevIndices.push(imgNum);
    if (dets.some((d) => d.damage_code !== 'D40')) crackIndices.push(imgNum);
  });

  const formatList = (nums: number[]) =>
    nums.length > 0 ? nums.map((n) => `#${n}`).join(', ') : 'None';

  const overviewText =
    `Section "${section.name}" analyzed ${summary.analyzedCount} of ${summary.imageCount} road image${
      summary.imageCount === 1 ? '' : 's'
    } using ${modelName}. ` +
    `${damagedIndices.length} image${damagedIndices.length === 1 ? '' : 's'} showed road defects (${summary.totalDefects} total detection${
      summary.totalDefects === 1 ? '' : 's'
    }), and ${cleanIndices.length} image${cleanIndices.length === 1 ? '' : 's'} appeared clean.`;

  const findings: string[] = [
    `Potholes (D40): ${summary.potholeCount} detected across ${potholeIndices.length} image${
      potholeIndices.length === 1 ? '' : 's'
    } (${formatList(potholeIndices)}).`,
    `Surface Cracks (D00/D10/D20): ${
      summary.classCounts.D00 + summary.classCounts.D10 + summary.classCounts.D20
    } detected (${summary.classCounts.D00} Longitudinal, ${summary.classCounts.D10} Transverse, ${summary.classCounts.D20} Alligator) in ${formatList(
      crackIndices
    )}.`,
    `Severity Breakdown: ${summary.highCount} High, ${summary.mediumCount} Medium, ${summary.lowCount} Low${
      highSevIndices.length > 0 ? ` — High severity in ${formatList(highSevIndices)}` : ''
    }.`,
    `Clean Road Surfaces: ${cleanIndices.length} image${
      cleanIndices.length === 1 ? '' : 's'
    } (${formatList(cleanIndices)}).`,
  ];

  let conditionLabel: string;
  let conditionTone: WrittenSectionSummary['conditionTone'];
  let recommendation: string;

  if (summary.highCount > 0 || summary.potholeCount >= 3) {
    conditionLabel = 'Critical Attention Needed';
    conditionTone = 'critical';
    recommendation = `Immediate hot-mix patching and safety barricading recommended for ${
      highSevIndices.length > 0
        ? `High-severity spots (${formatList(highSevIndices)})`
        : `pothole zones (${formatList(potholeIndices)})`
    }.`;
  } else if (summary.potholeCount > 0 || summary.mediumCount > 0) {
    conditionLabel = 'Moderate Maintenance Required';
    conditionTone = 'moderate';
    recommendation = `Schedule repair crew inspection for detected potholes and medium-severity cracks (${formatList(
      damagedIndices
    )}).`;
  } else if (summary.totalDefects > 0) {
    conditionLabel = 'Minor Surface Wear';
    conditionTone = 'minor';
    recommendation = `Log hairline/low-severity cracks (${formatList(
      damagedIndices
    )}) for preventive crack sealing during routine maintenance.`;
  } else {
    conditionLabel = 'Good / Clean Condition';
    conditionTone = 'clean';
    recommendation =
      'No road surface defects detected above the active confidence threshold in this section.';
  }

  const shareText = [
    `CivicRoad — ${section.name} (${conditionLabel})`,
    overviewText,
    ...findings.map((f) => `• ${f}`),
    `Recommendation: ${recommendation}`,
  ].join('\n');

  return {
    conditionLabel,
    conditionTone,
    overviewText,
    findings,
    recommendation,
    shareText,
  };
}
