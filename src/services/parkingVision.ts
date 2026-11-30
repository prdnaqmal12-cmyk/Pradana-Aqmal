import {
  buildEffectiveRoiMap,
  STORAGE_GEMINI_API_KEY,
  STORAGE_SCAN_CACHE_KEY,
} from "../constants/parking";
import {
  AiScanResultItem,
  ParkingSlot,
  RoiBox,
  VisionScanResponse,
} from "../types/parking";

export function getSavedGeminiApiKey(): string {
  try {
    return (localStorage.getItem(STORAGE_GEMINI_API_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setSavedGeminiApiKey(apiKey: string): string {
  const cleaned = apiKey.trim();
  try {
    if (cleaned) {
      localStorage.setItem(STORAGE_GEMINI_API_KEY, cleaned);
    } else {
      localStorage.removeItem(STORAGE_GEMINI_API_KEY);
    }
  } catch {
    // Ignore storage error
  }
  return cleaned;
}

const WAIT_429_RETRY_SECONDS = 60;
const MAX_CACHE_ENTRIES = 15;

export class GeminiBusyNoCacheError extends Error {
  constructor(
    message = "API sedang sibuk dan belum ada hasil tersimpan. Silakan coba beberapa saat lagi."
  ) {
    super(message);
    this.name = "GeminiBusyNoCacheError";
  }
}

class RetryableVisionError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "RetryableVisionError";
    this.status = status;
  }
}

interface StoredScanCache {
  lastHash: string | null;
  entries: Record<string, VisionScanResponse>;
  order: string[];
}

const memoryCache: StoredScanCache = {
  lastHash: null,
  entries: {},
  order: [],
};

function loadScanCache(): StoredScanCache {
  try {
    const raw = localStorage.getItem(STORAGE_SCAN_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredScanCache>;
      if (parsed && typeof parsed.entries === "object" && parsed.entries) {
        return {
          lastHash: typeof parsed.lastHash === "string" ? parsed.lastHash : null,
          entries: parsed.entries,
          order: Array.isArray(parsed.order) ? parsed.order : Object.keys(parsed.entries),
        };
      }
    }
  } catch {
    // Ignore storage parse error
  }
  return memoryCache;
}

function persistScanCache(cache: StoredScanCache): void {
  memoryCache.lastHash = cache.lastHash;
  memoryCache.entries = cache.entries;
  memoryCache.order = cache.order;
  try {
    localStorage.setItem(STORAGE_SCAN_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota error
  }
}

function getCachedScanByHash(
  hash: string,
  fixedSlots: ParkingSlot[]
): VisionScanResponse | null {
  const cache = loadScanCache();
  const hit = cache.entries[hash];
  if (!hit) return null;
  return {
    ...hit,
    daftar_slot: hit.daftar_slot.map((item, idx) => ({
      ...item,
      kode_slot: fixedSlots[idx]?.kode_slot || item.kode_slot,
    })),
    fromCache: true,
    isFallbackCache: false,
  };
}

export function getLastCachedScan(
  fixedSlots: ParkingSlot[]
): VisionScanResponse | null {
  const cache = loadScanCache();
  const targetHash =
    cache.lastHash || (cache.order.length > 0 ? cache.order[cache.order.length - 1] : null);
  if (!targetHash) return null;
  const hit = cache.entries[targetHash];
  if (!hit) return null;
  return {
    ...hit,
    daftar_slot: hit.daftar_slot.map((item, idx) => ({
      ...item,
      kode_slot: fixedSlots[idx]?.kode_slot || item.kode_slot,
    })),
    fromCache: true,
    isFallbackCache: true,
  };
}

function saveScanToCache(hash: string, response: VisionScanResponse): void {
  const cache = loadScanCache();
  const nextOrder = cache.order.filter((k) => k !== hash);
  nextOrder.push(hash);
  const nextEntries: Record<string, VisionScanResponse> = {
    ...cache.entries,
    [hash]: { ...response, fromCache: false, isFallbackCache: false },
  };
  while (nextOrder.length > MAX_CACHE_ENTRIES) {
    const oldest = nextOrder.shift();
    if (oldest) delete nextEntries[oldest];
  }
  persistScanCache({
    lastHash: hash,
    entries: nextEntries,
    order: nextOrder,
  });
}

async function computeImageHash(base64: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const encoded = new TextEncoder().encode(base64);
      const digest = await crypto.subtle.digest("SHA-256", encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fallback to deterministic FNV-1a
  }

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < base64.length; i++) {
    const c = base64.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}-${base64.length}`;
}

function roiToBox2d(roi: RoiBox): [number, number, number, number] {
  const clamp = (val: number) => Math.max(0, Math.min(1000, Math.round(val)));
  const ymin = clamp(roi.y * 10);
  const xmin = clamp(roi.x * 10);
  const ymax = clamp((roi.y + roi.h) * 10);
  const xmax = clamp((roi.x + roi.w) * 10);
  return [
    Math.min(ymin, ymax),
    Math.min(xmin, xmax),
    Math.max(ymin + 10, ymax),
    Math.max(xmin + 10, xmax),
  ];
}

function normalizeBox2d(
  raw: unknown,
  fallbackIndex: number,
  totalFallback: number
): [number, number, number, number] {
  if (Array.isArray(raw) && raw.length >= 4) {
    const nums = raw.slice(0, 4).map((v) => Number(v));
    if (nums.every((n) => Number.isFinite(n))) {
      const maxVal = Math.max(...nums);
      const scaled =
        maxVal <= 1.05
          ? nums.map((n) => Math.round(n * 1000))
          : nums.map((n) => Math.round(n));
      const clamp = (val: number) => Math.max(0, Math.min(1000, val));
      const ymin = clamp(Math.min(scaled[0], scaled[2]));
      const xmin = clamp(Math.min(scaled[1], scaled[3]));
      const ymax = clamp(Math.max(scaled[0], scaled[2]));
      const xmax = clamp(Math.max(scaled[1], scaled[3]));
      if (ymax > ymin && xmax > xmin) {
        return [ymin, xmin, ymax, xmax];
      }
    }
  }

  const cols = Math.max(1, Math.ceil(Math.max(1, totalFallback) / 2));
  const row = Math.floor(fallbackIndex / cols);
  const col = fallbackIndex % cols;
  const stepX = 920 / cols;
  const xmin = Math.round(40 + col * stepX + stepX * 0.07);
  const xmax = Math.round(xmin + stepX * 0.86);
  const ymin = row === 0 ? 100 : 580;
  const ymax = row === 0 ? 410 : 890;
  return [ymin, xmin, ymax, xmax];
}

/**
 * KOMPRES AGRESIF:
 * Resize gambar ke maksimal 512x512 piksel (menjaga aspect ratio),
 * kompres ke kualitas JPEG 60%, lalu konversi ke base64 setelah resize.
 */
function captureMediaToJpegBase64(
  mediaElement: HTMLImageElement | HTMLVideoElement
): { base64: string; mimeType: string } {
  const srcW =
    mediaElement instanceof HTMLImageElement
      ? mediaElement.naturalWidth || mediaElement.width || 512
      : mediaElement.videoWidth || mediaElement.clientWidth || 512;
  const srcH =
    mediaElement instanceof HTMLImageElement
      ? mediaElement.naturalHeight || mediaElement.height || 512
      : mediaElement.videoHeight || mediaElement.clientHeight || 512;

  const scale = Math.min(1, 512 / srcW, 512 / srcH);
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const offscreen = document.createElement("canvas");
  offscreen.width = targetW;
  offscreen.height = targetH;
  const ctx = offscreen.getContext("2d");
  if (!ctx) {
    throw new Error("Gagal menyiapkan kanvas kompresi gambar.");
  }

  ctx.drawImage(mediaElement, 0, 0, targetW, targetH);
  const dataUrl = offscreen.toDataURL("image/jpeg", 0.6);
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  return {
    base64,
    mimeType: "image/jpeg",
  };
}

interface ServerScanApiResponse {
  status: string;
  message?: string;
  model?: string;
  total_visible_slots?: number;
  occupied_count?: number;
  empty_count?: number;
  slots?: Array<{
    slot_number?: number;
    status?: string;
    confidence?: number;
    bbox?: number[];
  }>;
}

async function waitWithCountdown(
  seconds: number,
  onTick?: (remainingSeconds: number) => void,
  signal?: AbortSignal
): Promise<void> {
  for (let remaining = seconds; remaining > 0; remaining--) {
    if (signal?.aborted) {
      throw new DOMException("Pemindaian dibatalkan", "AbortError");
    }
    onTick?.(remaining);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, 1000);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Pemindaian dibatalkan", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  onTick?.(0);
}

async function callScanParkingOnce(params: {
  base64: string;
  mimeType: string;
  apiKey?: string;
  signal?: AbortSignal;
}): Promise<ServerScanApiResponse> {
  const response = await fetch("/api/scan-parking", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      imageBase64: params.base64,
      mimeType: params.mimeType,
      ...(params.apiKey ? { apiKey: params.apiKey } : {}),
    }),
    signal: params.signal,
  });

  const rawText = await response.text();
  let data: ServerScanApiResponse;
  try {
    data = JSON.parse(rawText) as ServerScanApiResponse;
  } catch {
    throw new Error("Respons server Gemini Vision tidak valid.");
  }

  if (response.status === 429 || response.status === 503) {
    throw new RetryableVisionError(
      data.message || "API sibuk, mencoba ulang dalam 60s...",
      response.status
    );
  }

  if (!response.ok || data.status !== "success") {
    throw new Error(
      data.message || `Gagal memanggil Gemini Vision API (HTTP ${response.status}).`
    );
  }

  return data;
}

function mapServerDataToResponse(
  data: ServerScanApiResponse,
  fixedSlots: ParkingSlot[],
  startedAt: number
): VisionScanResponse {
  const rawSlots = Array.isArray(data.slots) ? data.slots : [];

  const daftar_slot: AiScanResultItem[] = rawSlots.map((item, idx) => {
    const slotNumber =
      typeof item.slot_number === "number" && item.slot_number > 0
        ? Math.round(item.slot_number)
        : idx + 1;
    const mappedSheetSlot = fixedSlots[idx];
    const mappedCode = mappedSheetSlot
      ? mappedSheetSlot.kode_slot
      : `S-${String(slotNumber).padStart(2, "0")}`;

    const isOccupied = String(item.status || "").toUpperCase() === "TERISI";
    const rawConf = typeof item.confidence === "number" ? item.confidence : 0.9;
    const confPct =
      rawConf <= 1
        ? Math.max(1, Math.min(100, Math.round(rawConf * 100)))
        : Math.max(1, Math.min(100, Math.round(rawConf)));

    const box_2d = normalizeBox2d(item.bbox, idx, rawSlots.length);

    return {
      slotNumber,
      kode_slot: mappedCode,
      status: isOccupied ? "Terisi" : "Kosong",
      keyakinan: confPct,
      vehicleLabel: isOccupied ? "Kendaraan" : undefined,
      box_2d,
      catatan: isOccupied
        ? `Slot #${slotNumber} terdeteksi TERISI (${confPct}%)`
        : `Slot #${slotNumber} terdeteksi KOSONG (${confPct}%)`,
    };
  });

  const jumlah_kosong = daftar_slot.filter((s) => s.status === "Kosong").length;
  const jumlah_terisi = daftar_slot.length - jumlah_kosong;
  const inference_ms = Math.max(1, Math.round(performance.now() - startedAt));

  return {
    status: "success",
    engine: "gemini-vision",
    modelLabel: data.model || "Gemini Vision",
    inference_ms,
    analyzed_at: new Date().toISOString(),
    total_petak_terdeteksi: daftar_slot.length,
    jumlah_kosong,
    jumlah_terisi,
    daftar_slot,
    fromCache: false,
    isFallbackCache: false,
  };
}

/**
 * Mode "Upload Foto" & "Kamera Live":
 * 1) Kompres agresif (maks 512x512px, JPEG 60%) lalu hitung hash gambar.
 * 2) Cek cache: jika gambar sama pernah dipindai, langsung kembalikan hasil cache tanpa panggil API.
 * 3) Jika 429/503: tunggu 60 detik otomatis lalu retry 1x. Jika masih gagal, kembalikan cache terakhir.
 */
export async function detectParkingWithGemini(params: {
  mediaElement: HTMLImageElement | HTMLVideoElement;
  fixedSlots: ParkingSlot[];
  apiKey?: string;
  signal?: AbortSignal;
  onWaiting429Start?: (waitSeconds: number) => void;
  onWaiting429Tick?: (remainingSeconds: number) => void;
}): Promise<VisionScanResponse> {
  const startedAt = performance.now();
  const { base64, mimeType } = captureMediaToJpegBase64(params.mediaElement);
  const imageHash = await computeImageHash(base64);

  // 1. Cek cache hash gambar terlebih dahulu
  const cachedExact = getCachedScanByHash(imageHash, params.fixedSlots);
  if (cachedExact) {
    return cachedExact;
  }

  const effectiveCustomKey = (params.apiKey ?? getSavedGeminiApiKey()).trim();

  let data: ServerScanApiResponse | null = null;
  try {
    data = await callScanParkingOnce({
      base64,
      mimeType,
      apiKey: effectiveCustomKey || undefined,
      signal: params.signal,
    });
  } catch (firstErr: unknown) {
    if (firstErr instanceof RetryableVisionError) {
      // 4. Jika 429: jangan tampilkan error, tunggu 60s lalu retry sekali
      params.onWaiting429Start?.(WAIT_429_RETRY_SECONDS);
      await waitWithCountdown(
        WAIT_429_RETRY_SECONDS,
        params.onWaiting429Tick,
        params.signal
      );

      try {
        data = await callScanParkingOnce({
          base64,
          mimeType,
          apiKey: effectiveCustomKey || undefined,
          signal: params.signal,
        });
      } catch (retryErr: unknown) {
        if (retryErr instanceof RetryableVisionError) {
          const fallbackCache = getLastCachedScan(params.fixedSlots);
          if (fallbackCache) {
            return fallbackCache;
          }
          throw new GeminiBusyNoCacheError();
        }
        throw retryErr;
      }
    } else {
      throw firstErr;
    }
  }

  const result = mapServerDataToResponse(data, params.fixedSlots, startedAt);
  saveScanToCache(imageHash, result);
  return result;
}

/**
 * Mode "Simulasi":
 * Deteksi warna langsung pada setiap petak slot di <canvas> simulasi.
 */
export function detectSimulationCanvasByColor(params: {
  canvas: HTMLCanvasElement;
  fixedSlots: ParkingSlot[];
  draftRois?: Record<string, RoiBox>;
}): VisionScanResponse {
  const startedAt = performance.now();
  const ctx = params.canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Konteks kanvas simulasi tidak tersedia.");
  }

  const W = params.canvas.width;
  const H = params.canvas.height;
  const effectiveRois =
    params.draftRois && Object.keys(params.draftRois).length === params.fixedSlots.length
      ? params.draftRois
      : buildEffectiveRoiMap(params.fixedSlots);

  const daftar_slot: AiScanResultItem[] = params.fixedSlots.map((slot, idx) => {
    const roi = effectiveRois[slot.kode_slot] || { x: 5, y: 10, w: 10, h: 30 };
    const sx = (roi.x / 100) * W;
    const sy = (roi.y / 100) * H;
    const sw = (roi.w / 100) * W;
    const sh = (roi.h / 100) * H;

    const sampleX = Math.max(0, Math.round(sx + sw * 0.14));
    const sampleY = Math.max(0, Math.round(sy + sh * 0.12));
    const sampleW = Math.max(4, Math.min(W - sampleX, Math.round(sw * 0.72)));
    const sampleH = Math.max(4, Math.min(H - sampleY, Math.round(sh * 0.7)));

    const data = ctx.getImageData(sampleX, sampleY, sampleW, sampleH).data;
    let totalSampled = 0;
    let coloredPixels = 0;

    for (let y = 0; y < sampleH; y += 2) {
      for (let x = 0; x < sampleW; x += 2) {
        const offset = (y * sampleW + x) * 4;
        const r = data[offset];
        const g = data[offset + 1];
        const b = data[offset + 2];
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        totalSampled += 1;
        if (sat >= 35) {
          coloredPixels += 1;
        }
      }
    }

    const colorRatio = totalSampled > 0 ? coloredPixels / totalSampled : 0;
    const isOccupied = colorRatio >= 0.12;
    const keyakinan = isOccupied
      ? Math.min(99, Math.max(92, Math.round(90 + colorRatio * 12)))
      : 98;

    return {
      slotNumber: idx + 1,
      kode_slot: slot.kode_slot,
      status: isOccupied ? "Terisi" : "Kosong",
      keyakinan,
      vehicleLabel: isOccupied ? "Mobil" : undefined,
      box_2d: roiToBox2d(roi),
      catatan: isOccupied
        ? `Warna kendaraan terdeteksi pada petak (${Math.round(colorRatio * 100)}% area)`
        : "Aspal kosong tanpa warna kendaraan",
    };
  });

  const jumlah_kosong = daftar_slot.filter((s) => s.status === "Kosong").length;
  const jumlah_terisi = daftar_slot.length - jumlah_kosong;
  const inference_ms = Math.max(1, Math.round(performance.now() - startedAt));

  return {
    status: "success",
    engine: "canvas-color",
    modelLabel: "Deteksi Warna Kanvas",
    inference_ms,
    analyzed_at: new Date().toISOString(),
    total_petak_terdeteksi: daftar_slot.length,
    jumlah_kosong,
    jumlah_terisi,
    daftar_slot,
    fromCache: false,
    isFallbackCache: false,
  };
}
