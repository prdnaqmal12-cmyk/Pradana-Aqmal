import { buildEffectiveRoiMap } from "../constants/parking";
import {
  AiScanResultItem,
  AiScanStatus,
  DetectionAlgorithmMode,
  ParkingSlot,
  RoiBox,
  VisionScanResponse,
} from "../types/parking";

interface RgbColor {
  r: number;
  g: number;
  b: number;
  brightness: number;
}

interface RowBand {
  y1: number;
  y2: number;
}

interface PixelSlotRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface NormalizedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface VehicleDetectionBox {
  rect: NormalizedRect;
  confidence?: number;
  label?: string;
}

interface GeminiServerSlot {
  slot_number?: number;
  status?: string;
  confidence?: number;
  bbox?: number[];
}

interface GeminiServerVehicle {
  vehicle_id?: number;
  inside_parking_slot?: boolean;
  confidence?: number;
  bbox?: number[];
}

interface GeminiServerResponse {
  ok?: boolean;
  fallback?: boolean;
  model?: string;
  error?: string;
  data?: {
    total_visible_slots?: number;
    vehicle_count?: number;
    occupied_count?: number;
    empty_count?: number;
    uncertain_count?: number;
    unreadable_reason?: string;
    slots?: GeminiServerSlot[];
    vehicles?: GeminiServerVehicle[];
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function clamp1000(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1000, Math.round(v)));
}

export function roiToNormalizedRect(roi: RoiBox): NormalizedRect {
  const x1 = clamp01(roi.x / 100);
  const y1 = clamp01(roi.y / 100);
  const x2 = clamp01((roi.x + roi.w) / 100);
  const y2 = clamp01((roi.y + roi.h) / 100);
  return {
    x1: Math.min(x1, x2),
    y1: Math.min(y1, y2),
    x2: Math.max(x1, x2),
    y2: Math.max(y1, y2),
  };
}

export function box2dToNormalizedRect(
  box: [number, number, number, number]
): NormalizedRect {
  const [ymin, xmin, ymax, xmax] = box;
  const x1 = clamp01(xmin / 1000);
  const y1 = clamp01(ymin / 1000);
  const x2 = clamp01(xmax / 1000);
  const y2 = clamp01(ymax / 1000);
  return {
    x1: Math.min(x1, x2),
    y1: Math.min(y1, y2),
    x2: Math.max(x1, x2),
    y2: Math.max(y1, y2),
  };
}

export function computeNormalizedIoU(
  a: NormalizedRect,
  b: NormalizedRect
): number {
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);

  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const intersection = iw * ih;
  if (intersection <= 0) return 0;

  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  const union = areaA + areaB - intersection;
  if (union <= 0) return 0;

  return intersection / union;
}

export function isCenterInsideRect(
  inner: NormalizedRect,
  outer: NormalizedRect
): boolean {
  const cx = (inner.x1 + inner.x2) / 2;
  const cy = (inner.y1 + inner.y2) / 2;
  return cx >= outer.x1 && cx <= outer.x2 && cy >= outer.y1 && cy <= outer.y2;
}

/**
 * Pencocokan 1-to-1 greedy antara kotak kendaraan terdeteksi (koordinat 0-1)
 * dengan kotak ROI slot parkir (koordinat 0-1):
 * - 1 kendaraan maksimal cocok ke 1 slot
 * - 1 slot maksimal menerima 1 deteksi
 * - Memakai IoU >= 0.15 atau fallback center-point dalam ROI dengan IoU >= 0.04
 */
export function matchDetectionsToRoisWithIoU(params: {
  detections: VehicleDetectionBox[];
  fixedSlots: ParkingSlot[];
  effectiveRois: Record<string, RoiBox>;
  iouThreshold?: number;
  centerFallbackIou?: number;
}): AiScanResultItem[] {
  const iouThreshold = params.iouThreshold ?? 0.15;
  const centerFallbackIou = params.centerFallbackIou ?? 0.04;

  const roiRects = params.fixedSlots.map((slot) => {
    const roi = params.effectiveRois[slot.kode_slot] || {
      x: 5,
      y: 10,
      w: 10,
      h: 30,
    };
    return {
      roi,
      rect: roiToNormalizedRect(roi),
    };
  });

  interface CandidatePair {
    detIdx: number;
    slotIdx: number;
    iou: number;
    centerDist: number;
  }

  const candidates: CandidatePair[] = [];

  params.detections.forEach((det, detIdx) => {
    const detCx = (det.rect.x1 + det.rect.x2) / 2;
    const detCy = (det.rect.y1 + det.rect.y2) / 2;

    roiRects.forEach((roiItem, slotIdx) => {
      const iou = computeNormalizedIoU(det.rect, roiItem.rect);
      const centerInside = isCenterInsideRect(det.rect, roiItem.rect);
      if (iou >= iouThreshold || (centerInside && iou >= centerFallbackIou)) {
        const roiCx = (roiItem.rect.x1 + roiItem.rect.x2) / 2;
        const roiCy = (roiItem.rect.y1 + roiItem.rect.y2) / 2;
        const centerDist = Math.hypot(detCx - roiCx, detCy - roiCy);
        candidates.push({ detIdx, slotIdx, iou, centerDist });
      }
    });
  });

  candidates.sort((a, b) => {
    if (Math.abs(b.iou - a.iou) > 1e-4) {
      return b.iou - a.iou;
    }
    return a.centerDist - b.centerDist;
  });

  const usedDetections = new Set<number>();
  const matchedBySlotIdx = new Map<
    number,
    { det: VehicleDetectionBox; iou: number }
  >();

  for (const cand of candidates) {
    if (usedDetections.has(cand.detIdx)) continue;
    if (matchedBySlotIdx.has(cand.slotIdx)) continue;
    usedDetections.add(cand.detIdx);
    matchedBySlotIdx.set(cand.slotIdx, {
      det: params.detections[cand.detIdx],
      iou: cand.iou,
    });
  }

  return params.fixedSlots.map((slot, idx) => {
    const roi = roiRects[idx].roi;
    const match = matchedBySlotIdx.get(idx);
    const isOccupied = Boolean(match);
    const iouPct = match ? Math.round(match.iou * 100) : 0;
    const keyakinan = match
      ? Math.min(
          99,
          Math.max(
            78,
            Math.round(match.det.confidence ?? 84 + Math.min(15, iouPct * 0.25))
          )
        )
      : 97;

    return {
      slotNumber: idx + 1,
      kode_slot: slot.kode_slot,
      status: isOccupied ? "Terisi" : "Kosong",
      keyakinan,
      vehicleLabel: isOccupied ? match?.det.label || "Kendaraan" : undefined,
      box_2d: roiToBox2d(roi),
      catatan: isOccupied
        ? `Kendaraan cocok ROI (IoU ${iouPct}%)`
        : "Petak ROI kosong",
    };
  });
}

function normalizeBbox(rawBbox: unknown): [number, number, number, number] {
  if (!Array.isArray(rawBbox) || rawBbox.length < 4) {
    return [100, 100, 300, 220];
  }
  const n0 = Number(rawBbox[0]);
  const n1 = Number(rawBbox[1]);
  const n2 = Number(rawBbox[2]);
  const n3 = Number(rawBbox[3]);

  const maxCoord = Math.max(
    Math.abs(n0),
    Math.abs(n1),
    Math.abs(n2),
    Math.abs(n3)
  );
  const scale = maxCoord > 0 && maxCoord <= 1.05 ? 1000 : 1;

  const ymin = clamp1000(n0 * scale);
  const xmin = clamp1000(n1 * scale);
  const ymax = clamp1000(n2 * scale);
  const xmax = clamp1000(n3 * scale);

  const safeYmin = Math.min(ymin, ymax);
  const safeXmin = Math.min(xmin, xmax);
  const safeYmax = Math.min(1000, Math.max(safeYmin + 15, ymax));
  const safeXmax = Math.min(1000, Math.max(safeXmin + 15, xmax));

  return [safeYmin, safeXmin, safeYmax, safeXmax];
}

function pixelRectToBox2d(
  rect: PixelSlotRect,
  width: number,
  height: number
): [number, number, number, number] {
  const ymin = clamp1000((rect.y1 / height) * 1000);
  const xmin = clamp1000((rect.x1 / width) * 1000);
  const ymax = clamp1000((rect.y2 / height) * 1000);
  const xmax = clamp1000((rect.x2 / width) * 1000);

  return [
    Math.min(ymin, ymax),
    Math.min(xmin, xmax),
    Math.min(1000, Math.max(ymin + 15, ymax)),
    Math.min(1000, Math.max(xmin + 15, xmax)),
  ];
}

function roiToBox2d(roi: RoiBox): [number, number, number, number] {
  const ymin = clamp1000(roi.y * 10);
  const xmin = clamp1000(roi.x * 10);
  const ymax = clamp1000((roi.y + roi.h) * 10);
  const xmax = clamp1000((roi.x + roi.w) * 10);
  return [
    Math.min(ymin, ymax),
    Math.min(xmin, xmax),
    Math.max(ymin + 10, ymax),
    Math.max(xmin + 10, xmax),
  ];
}

function formatSlotCode(slotNumber: number): string {
  return `A-${String(slotNumber).padStart(2, "0")}`;
}

function captureMediaAsJpegBase64(
  mediaElement: HTMLImageElement | HTMLVideoElement
): string {
  const mediaW =
    mediaElement instanceof HTMLImageElement
      ? mediaElement.naturalWidth || mediaElement.width || 1280
      : mediaElement.videoWidth || mediaElement.clientWidth || 1280;
  const mediaH =
    mediaElement instanceof HTMLImageElement
      ? mediaElement.naturalHeight || mediaElement.height || 960
      : mediaElement.videoHeight || mediaElement.clientHeight || 960;

  const maxDim = 1280;
  const scale = Math.min(
    1,
    maxDim / Math.max(1, mediaW),
    maxDim / Math.max(1, mediaH)
  );
  const targetW = Math.max(64, Math.round(mediaW * scale));
  const targetH = Math.max(64, Math.round(mediaH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Kanvas tidak tersedia untuk membaca gambar.");
  }
  ctx.drawImage(mediaElement, 0, 0, targetW, targetH);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
  const commaIdx = dataUrl.indexOf(",");
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Validasi & deduplikasi hasil slot sebelum ditampilkan/disimpan:
 * - Menghapus kotak slot duplikat (IoU >= 0.50).
 * - Menghitung kendaraan unik & memastikan Total Slot = Terisi + Kosong + Perlu Pemeriksaan.
 */
export function validateAndFinalizeScanResult(params: {
  rawSlots: AiScanResultItem[];
  rawVehicles?: VehicleDetectionBox[];
  reportedVehicleCount?: number;
  unreadableReason?: string;
  engine: VisionScanResponse["engine"];
  modelLabel: string;
  fallbackUsed?: boolean;
  inferenceMs: number;
}): VisionScanResponse {
  if (params.unreadableReason && params.unreadableReason.trim().length > 0) {
    return {
      status: "unreadable",
      engine: params.engine,
      modelLabel: params.modelLabel,
      fallbackUsed: params.fallbackUsed,
      inference_ms: params.inferenceMs,
      analyzed_at: new Date().toISOString(),
      total_petak_terdeteksi: 0,
      jumlah_kendaraan: 0,
      jumlah_kosong: 0,
      jumlah_terisi: 0,
      jumlah_perlu_pemeriksaan: 0,
      warningMessage: params.unreadableReason.trim(),
      daftar_slot: [],
    };
  }

  // Deduplikasi kotak slot yang saling bertumpuk besar (IoU >= 0.50)
  const sortedByQuality = [...params.rawSlots].sort(
    (a, b) => b.keyakinan - a.keyakinan
  );
  const dedupedSlots: AiScanResultItem[] = [];
  for (const item of sortedByQuality) {
    const rect = box2dToNormalizedRect(item.box_2d);
    const area = (rect.x2 - rect.x1) * (rect.y2 - rect.y1);
    if (area < 0.001) continue;

    const overlapsExisting = dedupedSlots.some(
      (kept) => computeNormalizedIoU(rect, box2dToNormalizedRect(kept.box_2d)) >= 0.5
    );
    if (!overlapsExisting) {
      dedupedSlots.push(item);
    }
  }

  // Urutkan slot berdasarkan baris (Y) lalu kolom (X) sehingga penomoran rapi kiri->kanan, atas->bawah
  const rowTolerance = 0.1;
  dedupedSlots.sort((a, b) => {
    const ra = box2dToNormalizedRect(a.box_2d);
    const rb = box2dToNormalizedRect(b.box_2d);
    const cya = (ra.y1 + ra.y2) / 2;
    const cyb = (rb.y1 + rb.y2) / 2;
    if (Math.abs(cya - cyb) > rowTolerance) {
      return cya - cyb;
    }
    return (ra.x1 + ra.x2) / 2 - (rb.x1 + rb.x2) / 2;
  });

  // Deduplikasi kendaraan unik bila daftar kendaraan tersedia
  const dedupedVehicles: VehicleDetectionBox[] = [];
  if (params.rawVehicles && params.rawVehicles.length > 0) {
    for (const v of params.rawVehicles) {
      const overlaps = dedupedVehicles.some(
        (kv) => computeNormalizedIoU(v.rect, kv.rect) >= 0.5
      );
      if (!overlaps) {
        dedupedVehicles.push(v);
      }
    }
  }

  const finalizedSlots: AiScanResultItem[] = dedupedSlots.map((slot, idx) => {
    const slotNumber = idx + 1;
    const kode_slot =
      slot.kode_slot && /^[A-Z]+-\d+/i.test(slot.kode_slot) && params.rawSlots.length === dedupedSlots.length && slot.kode_slot !== formatSlotCode(slot.slotNumber)
        ? slot.kode_slot
        : formatSlotCode(slotNumber);

    const status: AiScanStatus =
      slot.status === "Perlu Pemeriksaan" || slot.keyakinan < 55
        ? "Perlu Pemeriksaan"
        : slot.status;

    return {
      ...slot,
      slotNumber,
      kode_slot,
      status,
    };
  });

  if (finalizedSlots.length === 0) {
    return {
      status: "unreadable",
      engine: params.engine,
      modelLabel: params.modelLabel,
      fallbackUsed: params.fallbackUsed,
      inference_ms: params.inferenceMs,
      analyzed_at: new Date().toISOString(),
      total_petak_terdeteksi: 0,
      jumlah_kendaraan: 0,
      jumlah_kosong: 0,
      jumlah_terisi: 0,
      jumlah_perlu_pemeriksaan: 0,
      warningMessage:
        "Tidak ada petak parkir yang dapat dikenali secara valid pada gambar ini. Pastikan foto menampilkan garis slot parkir dengan jelas.",
      daftar_slot: [],
    };
  }

  const jumlah_kosong = finalizedSlots.filter((s) => s.status === "Kosong").length;
  const jumlah_terisi = finalizedSlots.filter((s) => s.status === "Terisi").length;
  const jumlah_perlu_pemeriksaan =
    finalizedSlots.length - jumlah_kosong - jumlah_terisi;

  const computedVehicles =
    dedupedVehicles.length > 0
      ? Math.max(dedupedVehicles.length, jumlah_terisi)
      : typeof params.reportedVehicleCount === "number" &&
        params.reportedVehicleCount >= jumlah_terisi
      ? params.reportedVehicleCount
      : jumlah_terisi;

  const warningMessage =
    jumlah_perlu_pemeriksaan > 0
      ? `${jumlah_perlu_pemeriksaan} slot berstatus Perlu Pemeriksaan karena tingkat keyakinan rendah. Periksa dan konfirmasi slot sebelum menyinkronkan ke Google Sheets.`
      : undefined;

  return {
    status: "success",
    engine: params.engine,
    modelLabel: params.modelLabel,
    fallbackUsed: params.fallbackUsed,
    inference_ms: params.inferenceMs,
    analyzed_at: new Date().toISOString(),
    total_petak_terdeteksi: finalizedSlots.length,
    jumlah_kendaraan: computedVehicles,
    jumlah_kosong,
    jumlah_terisi,
    jumlah_perlu_pemeriksaan,
    warningMessage,
    daftar_slot: finalizedSlots,
  };
}

function computeHistogramPercentile(
  hist: Uint32Array,
  totalCount: number,
  percentile: number
): number {
  if (totalCount <= 0) return 0;
  const target = Math.max(1, totalCount * percentile);
  let cumulative = 0;
  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (cumulative >= target) {
      return i;
    }
  }
  return 255;
}

function computeReferenceAsphaltColor(
  data: Uint8ClampedArray,
  width: number,
  height: number
): RgbColor {
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  let count = 0;

  const step = width * height > 250000 ? 2 : 1;
  for (let y = 0; y < height; y += step) {
    const rowOff = y * width;
    for (let x = 0; x < width; x += step) {
      const idx = (rowOff + x) * 4;
      histR[data[idx]] += 1;
      histG[data[idx + 1]] += 1;
      histB[data[idx + 2]] += 1;
      count += 1;
    }
  }

  const r = computeHistogramPercentile(histR, count, 0.5);
  const g = computeHistogramPercentile(histG, count, 0.5);
  const b = computeHistogramPercentile(histB, count, 0.5);
  const brightness = 0.299 * r + 0.587 * g + 0.114 * b;

  return { r, g, b, brightness };
}

function rgbDistance(r: number, g: number, b: number, ref: RgbColor): number {
  const dr = r - ref.r;
  const dg = g - ref.g;
  const db = b - ref.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function transposeRgbaBuffer(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { data: Uint8ClampedArray; width: number; height: number } {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = (x * height + y) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { data: out, width: height, height: width };
}

/**
 * Deteksi semua baris parkir horizontal secara adaptif:
 * - Mendukung 1, 2, 3, 4+ baris parkir (memisahkan di setiap garis kuning/putih pembatas & driving aisle).
 * - Memangkas area panah jalan di tepi atas/bawah menggunakan kepadatan garis vertikal marka parkir.
 */
function detectParkingRowBands(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  asphalt: RgbColor
): RowBand[] {
  const rowActivity = new Float32Array(height);
  const rowYellowWhiteLine = new Float32Array(height);
  const rowVertMark = new Float32Array(height);
  const xStart = Math.max(0, Math.round(width * 0.03));
  const xEnd = Math.min(width, Math.round(width * 0.97));
  const flankDx = Math.max(4, Math.round(width * 0.015));
  const ridgeDy = Math.max(4, Math.round(height * 0.014));

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const upY = Math.max(0, y - ridgeDy);
    const downY = Math.min(height - 1, y + ridgeDy);
    const upOff = upY * width;
    const downOff = downY * width;
    const canCheckRidge = y >= ridgeDy && y < height - ridgeDy;

    let activePixels = 0;
    let laneLinePixels = 0;
    let vertMarkPixels = 0;
    let sampled = 0;

    for (let x = xStart; x < xEnd; x += 2) {
      const idx = (rowOff + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const dist = rgbDistance(r, g, b, asphalt);

      sampled += 1;
      if (dist > 26 || lum > asphalt.brightness + 38) {
        activePixels += 1;
      }

      const isWhiteMark =
        lum > asphalt.brightness + 40 && chroma < 46;

      if (canCheckRidge) {
        const ui = (upOff + x) * 4;
        const di = (downOff + x) * 4;
        const uLum = 0.299 * data[ui] + 0.587 * data[ui + 1] + 0.114 * data[ui + 2];
        const dLum = 0.299 * data[di] + 0.587 * data[di + 1] + 0.114 * data[di + 2];
        const isYellowMark = r > 130 && g > 100 && b < 110 && r - b > 40;
        const isHorizWhiteRidge =
          chroma < 52 &&
          lum > asphalt.brightness + 20 &&
          lum - uLum >= 16 &&
          lum - dLum >= 16;
        const isHorizYellowRidge =
          isYellowMark &&
          (lum - Math.min(uLum, dLum) >= 10 || r - Math.min(data[ui], data[di]) >= 18);

        if (isHorizWhiteRidge || isHorizYellowRidge) {
          laneLinePixels += 1;
        }
      }

      if (isWhiteMark && x - flankDx >= 0 && x + flankDx < width) {
        const li = (rowOff + x - flankDx) * 4;
        const ri = (rowOff + x + flankDx) * 4;
        const lLum = 0.299 * data[li] + 0.587 * data[li + 1] + 0.114 * data[li + 2];
        const rLum = 0.299 * data[ri] + 0.587 * data[ri + 1] + 0.114 * data[ri + 2];
        if (lum - lLum >= 22 && lum - rLum >= 22) {
          vertMarkPixels += 1;
        }
      }
    }

    rowActivity[y] = sampled > 0 ? activePixels / sampled : 0;
    rowYellowWhiteLine[y] = sampled > 0 ? laneLinePixels / sampled : 0;
    rowVertMark[y] = sampled > 0 ? vertMarkPixels / sampled : 0;
  }

  const smoothWin = Math.max(2, Math.round(height * 0.015));
  const smoothed = new Float32Array(height);
  const smoothedVert = new Float32Array(height);
  let meanActivity = 0;

  for (let y = 0; y < height; y++) {
    const lo = Math.max(0, y - smoothWin);
    const hi = Math.min(height - 1, y + smoothWin);
    let acc = 0;
    let accV = 0;
    for (let k = lo; k <= hi; k++) {
      acc += rowActivity[k];
      accV += rowVertMark[k];
    }
    smoothed[y] = acc / (hi - lo + 1);
    smoothedVert[y] = accV / (hi - lo + 1);
    meanActivity += smoothed[y];
  }
  meanActivity /= Math.max(1, height);

  // Cari batas luar area parkir (membuang margin kosong atau panah jalan di tepi atas/bawah)
  const activeThresh = Math.max(0.08, meanActivity * 0.52);
  let topY = 0;
  for (let y = 0; y < Math.round(height * 0.45); y++) {
    if (smoothed[y] >= activeThresh && (smoothedVert[y] >= 0.01 || smoothed[y] >= 0.16)) {
      topY = Math.max(0, y - Math.round(height * 0.01));
      break;
    }
  }
  // Jika baris paling atas didahului celah kosong setelah panah jalan (contoh: panah di y=3..8%, lalu aspal kosong, lalu slot di y=12%), lompati panah
  const arrowLookahead = Math.min(Math.round(height * 0.22), Math.round(height * 0.4));
  for (let y = topY; y < arrowLookahead; y++) {
    if (smoothed[y] < 0.06 && smoothedVert[y] < 0.012) {
      let nextStart = -1;
      for (let k = y + 1; k < Math.round(height * 0.45); k++) {
        if (smoothed[k] >= activeThresh || smoothedVert[k] >= 0.015) {
          nextStart = k;
          break;
        }
      }
      if (nextStart > y + 3) {
        topY = Math.max(0, nextStart - Math.round(height * 0.01));
        break;
      }
    }
  }

  let botY = height - 1;
  for (let y = height - 1; y >= Math.round(height * 0.55); y--) {
    if (smoothed[y] >= activeThresh && (smoothedVert[y] >= 0.01 || smoothed[y] >= 0.16)) {
      botY = Math.min(height - 1, y + Math.round(height * 0.01));
      break;
    }
  }
  const botLookback = Math.max(Math.round(height * 0.78), topY + 20);
  for (let y = botY; y > botLookback; y--) {
    if (smoothed[y] < 0.06 && smoothedVert[y] < 0.012) {
      let nextEnd = -1;
      for (let k = y - 1; k >= Math.round(height * 0.55); k--) {
        if (smoothed[k] >= activeThresh || smoothedVert[k] >= 0.015) {
          nextEnd = k;
          break;
        }
      }
      if (nextEnd > 0 && nextEnd < y - 3) {
        botY = Math.min(height - 1, nextEnd + Math.round(height * 0.01));
        break;
      }
    }
  }

  const minBandH = Math.max(20, Math.round(height * 0.14));
  if (botY - topY < minBandH) {
    return [{ y1: 0, y2: height - 1 }];
  }

  // Temukan semua garis pemisah horizontal kuat (garis kuning/putih antar baris)
  const dividerPeaks: Array<{ y: number; val: number }> = [];
  for (let y = topY + minBandH; y <= botY - minBandH; y++) {
    const v = rowYellowWhiteLine[y];
    if (v >= 0.2 && v >= rowYellowWhiteLine[y - 1] && v >= rowYellowWhiteLine[y + 1]) {
      dividerPeaks.push({ y, val: v });
    }
  }
  dividerPeaks.sort((a, b) => b.val - a.val);
  const strongDividers: number[] = [];
  const minDivDist = Math.max(10, Math.round(height * 0.06));
  for (const p of dividerPeaks) {
    if (strongDividers.every((sy) => Math.abs(sy - p.y) >= minDivDist)) {
      strongDividers.push(p.y);
    }
  }
  strongDividers.sort((a, b) => a - b);

  // Pecah secara rekursif hanya pada driving aisle nyata (aktivitas rendah + garis vertikal marka rendah) atau garis pembatas horizontal
  const splitBand = (band: RowBand): RowBand[] => {
    const h = band.y2 - band.y1 + 1;
    if (h < minBandH * 2.15) {
      return [band];
    }

    const searchLo = band.y1 + minBandH;
    const searchHi = band.y2 - minBandH;
    if (searchHi <= searchLo) return [band];

    const innerDividers = strongDividers.filter(
      (dy) => dy >= searchLo && dy <= searchHi
    );
    if (innerDividers.length === 1) {
      const divY = innerDividers[0];
      const gap = Math.max(2, Math.round(height * 0.008));
      const topBand = { y1: band.y1, y2: divY - gap };
      const botBand = { y1: divY + gap, y2: band.y2 };
      if (
        topBand.y2 - topBand.y1 >= minBandH &&
        botBand.y2 - botBand.y1 >= minBandH
      ) {
        return [...splitBand(topBand), ...splitBand(botBand)];
      }
    } else if (innerDividers.length >= 2) {
      let bestPairAisle: { d1: number; d2: number; valleyMean: number } | null = null;
      for (let i = 0; i < innerDividers.length - 1; i++) {
        const d1 = innerDividers[i];
        const d2 = innerDividers[i + 1];
        if (d2 - d1 < height * 0.16 && d2 - d1 >= 8) {
          let sumAct = 0;
          for (let y = d1 + 2; y <= d2 - 2; y++) sumAct += smoothed[y];
          const meanA = sumAct / Math.max(1, d2 - d1 - 3);
          if (!bestPairAisle || meanA < bestPairAisle.valleyMean) {
            bestPairAisle = { d1, d2, valleyMean: meanA };
          }
        }
      }
      if (bestPairAisle && bestPairAisle.valleyMean < 0.25) {
        const gap = Math.max(2, Math.round(height * 0.006));
        const b1 = { y1: band.y1, y2: bestPairAisle.d1 - gap };
        const b2 = { y1: bestPairAisle.d2 + gap, y2: band.y2 };
        if (b1.y2 - b1.y1 >= minBandH && b2.y2 - b2.y1 >= minBandH) {
          return [...splitBand(b1), ...splitBand(b2)];
        }
      }
    }

    // Cek lembah driving aisle sejati: aktivitas rendah (< 0.22) DAN garis marka vertikal turun di bawah puncak baris
    let valleyY = -1;
    let valleyVal = Infinity;
    for (let y = searchLo; y <= searchHi; y++) {
      if (smoothed[y] < valleyVal) {
        valleyVal = smoothed[y];
        valleyY = y;
      }
    }
    if (valleyY > 0) {
      let topPeak = 0;
      let topVertPeak = 0;
      for (let y = band.y1; y < valleyY; y++) {
        if (smoothed[y] > topPeak) topPeak = smoothed[y];
        if (smoothedVert[y] > topVertPeak) topVertPeak = smoothedVert[y];
      }
      let botPeak = 0;
      let botVertPeak = 0;
      for (let y = valleyY + 1; y <= band.y2; y++) {
        if (smoothed[y] > botPeak) botPeak = smoothed[y];
        if (smoothedVert[y] > botVertPeak) botVertPeak = smoothedVert[y];
      }
      const minPeak = Math.min(topPeak, botPeak);
      const minVertPeak = Math.min(topVertPeak, botVertPeak);
      const valleyVert = smoothedVert[valleyY];

      const isRealAisle =
        minPeak > 0 &&
        valleyVal <= 0.22 &&
        valleyVal <= minPeak * 0.48 &&
        (minVertPeak <= 0.015 || valleyVert <= minVertPeak * 0.48);

      if (isRealAisle) {
        const aisleThresh = valleyVal + (minPeak - valleyVal) * 0.28;
        let aisleTop = valleyY;
        while (aisleTop > band.y1 && smoothed[aisleTop - 1] <= aisleThresh) {
          aisleTop -= 1;
        }
        let aisleBot = valleyY;
        while (aisleBot < band.y2 && smoothed[aisleBot + 1] <= aisleThresh) {
          aisleBot += 1;
        }

        const hasTopRow = aisleTop - band.y1 >= minBandH;
        const hasBotRow = band.y2 - aisleBot >= minBandH;
        if (hasTopRow && hasBotRow) {
          return [
            ...splitBand({ y1: band.y1, y2: aisleTop }),
            ...splitBand({ y1: aisleBot, y2: band.y2 }),
          ];
        }
        if (hasTopRow && !hasBotRow && band.y2 - aisleTop >= minBandH * 0.7) {
          return splitBand({ y1: band.y1, y2: aisleTop });
        }
        if (hasBotRow && !hasTopRow && aisleBot - band.y1 >= minBandH * 0.7) {
          return splitBand({ y1: aisleBot, y2: band.y2 });
        }
      }
    }

    if (innerDividers.length >= 1) {
      const midDiv = innerDividers[Math.floor(innerDividers.length / 2)];
      const gap = Math.max(2, Math.round(height * 0.008));
      const b1 = { y1: band.y1, y2: midDiv - gap };
      const b2 = { y1: midDiv + gap, y2: band.y2 };
      if (b1.y2 - b1.y1 >= minBandH && b2.y2 - b2.y1 >= minBandH) {
        return [...splitBand(b1), ...splitBand(b2)];
      }
    }

    return [band];
  };

  const candidates = splitBand({ y1: topY, y2: botY });
  const validBands = candidates
    .map((b) => {
      // Pangkas jalur aspal kosong di tepi atas/bawah band bila hanya sebagian band berisi petak/mobil
      let y1 = b.y1;
      let y2 = b.y2;
      while (y2 - y1 > minBandH && smoothed[y1] < 0.09 && smoothedVert[y1] < 0.015) {
        y1 += 1;
      }
      while (y2 - y1 > minBandH && smoothed[y2] < 0.09 && smoothedVert[y2] < 0.015) {
        y2 -= 1;
      }
      return { y1, y2 };
    })
    .filter((b) => {
      let meanA = 0;
      let meanV = 0;
      const len = Math.max(1, b.y2 - b.y1 + 1);
      for (let y = b.y1; y <= b.y2; y++) {
        meanA += smoothed[y];
        meanV += smoothedVert[y];
      }
      meanA /= len;
      meanV /= len;
      return meanA >= 0.08 || meanV >= 0.012;
    });

  return validBands.length > 0 ? validBands : [{ y1: topY, y2: botY }];
}

interface RowColumnAnalysis {
  band: RowBand;
  lineScore: Float32Array;
  strongPeaks: number[];
  gaps: number[];
  hasParkingSpanAt: (x1: number, x2: number) => boolean;
}

function analyzeRowColumns(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  band: RowBand,
  asphalt: RgbColor
): RowColumnAnalysis {
  const rowH = Math.max(16, band.y2 - band.y1 + 1);
  const brightThresh = asphalt.brightness + 34;
  const colLineRatio = new Float32Array(width);
  const colMeanLum = new Float32Array(width);
  const colActiveRatio = new Float32Array(width);
  const edgeBandH = Math.max(4, Math.round(rowH * 0.28));

  for (let x = 0; x < width; x++) {
    let weightedBright = 0;
    let totalWeight = 0;
    let lumSum = 0;
    let activeCount = 0;
    let sampled = 0;

    for (let y = band.y1; y <= band.y2; y++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const dist = rgbDistance(r, g, b, asphalt);

      const isNearRowEdge = y - band.y1 < edgeBandH || band.y2 - y < edgeBandH;
      const w = isNearRowEdge ? 1.7 : 1.0;

      lumSum += lum;
      sampled += 1;
      totalWeight += w;
      if (dist > 26 || lum > asphalt.brightness + 38) {
        activeCount += 1;
      }

      const isLaneMark =
        lum > brightThresh &&
        (chroma < 52 || (r > 150 && g > 120 && r - b > 40));
      if (isLaneMark) {
        weightedBright += w;
      }
    }

    colLineRatio[x] = totalWeight > 0 ? weightedBright / totalWeight : 0;
    colMeanLum[x] = sampled > 0 ? lumSum / sampled : asphalt.brightness;
    colActiveRatio[x] = sampled > 0 ? activeCount / sampled : 0;
  }

  const flankOffset = Math.max(4, Math.round(rowH * 0.14));
  const lineScore = new Float32Array(width);

  for (let x = 0; x < width; x++) {
    const ratio = colLineRatio[x];
    if (ratio < 0.14) continue;

    let leftMin = colMeanLum[x];
    for (let dx = 2; dx <= flankOffset; dx++) {
      const lx = Math.max(0, x - dx);
      if (colMeanLum[lx] < leftMin) leftMin = colMeanLum[lx];
    }
    let rightMin = colMeanLum[x];
    for (let dx = 2; dx <= flankOffset; dx++) {
      const rx = Math.min(width - 1, x + dx);
      if (colMeanLum[rx] < rightMin) rightMin = colMeanLum[rx];
    }

    const contrastOverFlanks = colMeanLum[x] - 0.5 * (leftMin + rightMin);
    if (contrastOverFlanks >= 12) {
      lineScore[x] = ratio * contrastOverFlanks;
    }
  }

  const minStallW = Math.max(16, Math.round(rowH * 0.34));
  const maxStallW = Math.max(minStallW + 10, Math.round(rowH * 0.96));

  const peaks: Array<{ x: number; score: number }> = [];
  for (let x = 2; x <= width - 3; x++) {
    const s = lineScore[x];
    if (s <= 0) continue;
    if (
      s >= lineScore[x - 1] &&
      s >= lineScore[x + 1] &&
      s >= lineScore[x - 2] &&
      s >= lineScore[x + 2]
    ) {
      peaks.push({ x, score: s });
    }
  }

  const nmsDist = Math.max(12, Math.round(rowH * 0.3));
  peaks.sort((a, b) => b.score - a.score);
  const strongPeaks: number[] = [];
  for (const p of peaks) {
    if (strongPeaks.every((sx) => Math.abs(sx - p.x) >= nmsDist)) {
      strongPeaks.push(p.x);
    }
  }
  strongPeaks.sort((a, b) => a - b);

  const gaps: number[] = [];
  for (let i = 1; i < strongPeaks.length; i++) {
    const g = strongPeaks[i] - strongPeaks[i - 1];
    if (g >= minStallW && g <= maxStallW) {
      gaps.push(g);
    }
  }

  const hasParkingSpanAt = (x1: number, x2: number): boolean => {
    const cx1 = Math.max(0, Math.round(x1));
    const cx2 = Math.min(width - 1, Math.round(x2));
    if (cx2 - cx1 < 10) return false;

    const marginY = Math.max(4, Math.round(height * 0.02));
    const topStart = Math.max(0, band.y1 - marginY);
    const topEnd = Math.min(height - 1, band.y1 + Math.max(4, Math.round(rowH * 0.14)));
    const botStart = Math.max(0, band.y2 - Math.max(4, Math.round(rowH * 0.14)));
    const botEnd = Math.min(height - 1, band.y2 + marginY);
    let brightEdgeHits = 0;
    let edgeSamples = 0;
    for (let x = cx1; x <= cx2; x += 2) {
      let hasTopOrBotLine = false;
      for (let y = topStart; y <= topEnd; y++) {
        const idx = (y * width + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum > asphalt.brightness + 34 && (chroma < 50 || (r > 135 && g > 105 && r - b > 40))) {
          hasTopOrBotLine = true;
          break;
        }
      }
      if (!hasTopOrBotLine) {
        for (let y = botStart; y <= botEnd; y++) {
          const idx = (y * width + x) * 4;
          const r = data[idx], g = data[idx + 1], b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (lum > asphalt.brightness + 34 && (chroma < 50 || (r > 135 && g > 105 && r - b > 40))) {
            hasTopOrBotLine = true;
            break;
          }
        }
      }
      edgeSamples += 1;
      if (hasTopOrBotLine) brightEdgeHits += 1;
    }

    if (edgeSamples > 0 && brightEdgeHits / edgeSamples >= 0.48) {
      return true;
    }

    // Jika tidak ada garis tepi atas/bawah, cek apakah ada struktur mobil nyata di bagian dalam petak
    const sw = cx2 - cx1;
    const ix1 = Math.max(0, Math.round(cx1 + sw * 0.2));
    const ix2 = Math.min(width - 1, Math.round(cx1 + sw * 0.8));
    const iy1 = Math.round(band.y1 + rowH * 0.2);
    const iy2 = Math.round(band.y1 + rowH * 0.8);
    let innerDark = 0;
    let innerBright = 0;
    let innerTotal = 0;
    for (let y = iy1; y <= iy2; y += 2) {
      for (let x = ix1; x <= ix2; x += 2) {
        const idx = (y * width + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        innerTotal += 1;
        if (lum < Math.min(84, asphalt.brightness - 20)) innerDark += 1;
        if (lum > asphalt.brightness + 45) innerBright += 1;
      }
    }
    return (
      innerTotal > 0 &&
      innerDark / innerTotal >= 0.08 &&
      (innerBright / innerTotal >= 0.08 || innerDark / innerTotal >= 0.3)
    );
  };

  return {
    band,
    lineScore,
    strongPeaks,
    gaps,
    hasParkingSpanAt,
  };
}

function findBestHorizontalSplitInDoubleRow(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  band: RowBand,
  asphalt: RgbColor
): { y: number; score: number } {
  const h = band.y2 - band.y1 + 1;
  const ridgeDy = Math.max(4, Math.round(height * 0.014));
  const lo = Math.max(ridgeDy, Math.round(band.y1 + h * 0.36));
  const hi = Math.min(height - 1 - ridgeDy, Math.round(band.y1 + h * 0.64));
  let bestY = Math.round((band.y1 + band.y2) / 2);
  let bestScore = -1;

  for (let y = lo; y <= hi; y++) {
    let ridgeHits = 0;
    let sampled = 0;
    const rowOff = y * width;
    const upOff = (y - ridgeDy) * width;
    const downOff = (y + ridgeDy) * width;
    for (let x = 0; x < width; x += 2) {
      const idx = (rowOff + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const ui = (upOff + x) * 4;
      const di = (downOff + x) * 4;
      const uLum = 0.299 * data[ui] + 0.587 * data[ui + 1] + 0.114 * data[ui + 2];
      const dLum = 0.299 * data[di] + 0.587 * data[di + 1] + 0.114 * data[di + 2];

      const isYellow = r > 130 && g > 100 && b < 110 && r - b > 40;
      const isHorizRidge =
        (chroma < 55 &&
          lum > asphalt.brightness + 20 &&
          lum - uLum >= 14 &&
          lum - dLum >= 14) ||
        (isYellow &&
          (lum - Math.min(uLum, dLum) >= 10 || r - Math.min(data[ui], data[di]) >= 18));

      sampled += 1;
      if (isHorizRidge) {
        ridgeHits += 1;
      }
    }
    const score = sampled > 0 ? ridgeHits / sampled : 0;
    if (score > bestScore) {
      bestScore = score;
      bestY = y;
    }
  }
  return { y: bestY, score: bestScore };
}

function buildStallsFromRowAnalysis(
  analysis: RowColumnAnalysis,
  width: number,
  sharedPeriod: number | null
): { rects: PixelSlotRect[]; peakEnergy: number; periodUsed: number } {
  const { band, lineScore, strongPeaks, gaps, hasParkingSpanAt } = analysis;
  const rowH = Math.max(16, band.y2 - band.y1 + 1);
  const minStallW = Math.max(16, Math.round(rowH * 0.34));
  const maxStallW = Math.max(minStallW + 10, Math.round(rowH * 0.96));

  let period = sharedPeriod ?? rowH * 0.56;
  if (gaps.length >= 2) {
    const sorted = [...gaps].sort((a, b) => a - b);
    const localMed = sorted[Math.floor(sorted.length / 2)];
    period =
      sharedPeriod &&
      (gaps.length < 4 || Math.abs(localMed - sharedPeriod) <= sharedPeriod * 0.28)
        ? sharedPeriod
        : localMed;
  } else if (gaps.length === 1 && !sharedPeriod) {
    period = gaps[0];
  } else if (!sharedPeriod) {
    const approxCols = Math.max(2, Math.round(width / (rowH * 0.56)));
    period = width / approxCols;
  }

  period = Math.max(minStallW, Math.min(maxStallW, period));

  let bestPhase = 0;
  let bestPhaseScore = -1;
  const maxPhase = Math.min(width - 1, Math.round(period));

  for (let x0 = 0; x0 < maxPhase; x0++) {
    let totalScore = 0;
    for (let bx = x0; bx < width; bx += period) {
      const rx = Math.round(bx);
      let localMax = 0;
      for (let d = -3; d <= 3; d++) {
        const px = Math.max(0, Math.min(width - 1, rx + d));
        if (lineScore[px] > localMax) localMax = lineScore[px];
      }
      totalScore += localMax;
    }
    if (totalScore > bestPhaseScore) {
      bestPhaseScore = totalScore;
      bestPhase = x0;
    }
  }

  const firstPeak = strongPeaks[0] ?? 0;
  const lastPeak = strongPeaks[strongPeaks.length - 1] ?? width - 1;

  const boundaries: number[] = [];
  let cursor = bestPhase;
  while (cursor - period >= -period * 0.35) {
    cursor -= period;
  }
  while (cursor <= width - 1 + period * 0.35) {
    const idealX = Math.max(0, Math.min(width - 1, Math.round(cursor)));
    const snapRadius = Math.max(2, Math.round(period * 0.12));
    let snappedX = idealX;
    let maxS = 0;
    for (let dx = -snapRadius; dx <= snapRadius; dx++) {
      const tx = Math.max(0, Math.min(width - 1, idealX + dx));
      if (lineScore[tx] > maxS) {
        maxS = lineScore[tx];
        snappedX = tx;
      }
    }
    const chosenX = maxS > 0 ? snappedX : idealX;
    if (boundaries.length === 0 || chosenX - boundaries[boundaries.length - 1] >= period * 0.45) {
      boundaries.push(chosenX);
    }
    cursor += period;
  }

  const rects: PixelSlotRect[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const x1 = boundaries[i];
    const x2 = boundaries[i + 1];
    const w = x2 - x1;
    if (w < period * 0.62) continue;

    const isOutsideLeft = strongPeaks.length >= 2 && x2 <= firstPeak + 4;
    const isOutsideRight = strongPeaks.length >= 2 && x1 >= lastPeak - 4;
    if ((isOutsideLeft || isOutsideRight) && !hasParkingSpanAt(x1, x2)) {
      continue;
    }

    if (w > period * 1.6) {
      const subCount = Math.max(2, Math.round(w / period));
      const subW = w / subCount;
      for (let k = 0; k < subCount; k++) {
        rects.push({
          x1: Math.round(x1 + k * subW),
          y1: band.y1,
          x2: Math.round(x1 + (k + 1) * subW),
          y2: band.y2,
        });
      }
    } else {
      rects.push({ x1, y1: band.y1, x2, y2: band.y2 });
    }
  }

  return { rects, peakEnergy: Math.max(0, bestPhaseScore), periodUsed: period };
}

function classifyTopDownVehicle(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rect: PixelSlotRect,
  asphalt: RgbColor
): {
  status: AiScanStatus;
  confidence: number;
  darkGlassPct: number;
  contrast: number;
  meanSat: number;
} {
  const sw = Math.max(1, rect.x2 - rect.x1);
  const sh = Math.max(1, rect.y2 - rect.y1);

  const ix1 = Math.max(0, Math.min(width - 2, Math.round(rect.x1 + sw * 0.175)));
  const iy1 = Math.max(0, Math.min(height - 2, Math.round(rect.y1 + sh * 0.15)));
  const ix2 = Math.max(
    ix1 + 1,
    Math.min(width - 1, Math.round(rect.x1 + sw * 0.825))
  );
  const iy2 = Math.max(
    iy1 + 1,
    Math.min(height - 1, Math.round(rect.y1 + sh * 0.85))
  );

  const lumHist = new Uint32Array(256);
  let totalPixels = 0;
  let darkGlassPixels = 0;
  let darkerThanAsphaltPixels = 0;
  let satSum = 0;
  const darkAsphaltCutoff = Math.min(88, asphalt.brightness - 24);

  for (let y = iy1; y <= iy2; y++) {
    const rowOff = y * width;
    for (let x = ix1; x <= ix2; x++) {
      const idx = (rowOff + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const lum = Math.max(
        0,
        Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b))
      );
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      lumHist[lum] += 1;
      totalPixels += 1;
      satSum += chroma;

      if (lum < 84) {
        darkGlassPixels += 1;
      }
      if (lum < darkAsphaltCutoff) {
        darkerThanAsphaltPixels += 1;
      }
    }
  }

  if (totalPixels <= 0) {
    return {
      status: "Kosong",
      confidence: 80,
      darkGlassPct: 0,
      contrast: 0,
      meanSat: 0,
    };
  }

  const darkGlassRatio = darkGlassPixels / totalPixels;
  const darkerThanAsphaltRatio = darkerThanAsphaltPixels / totalPixels;
  const p10 = computeHistogramPercentile(lumHist, totalPixels, 0.1);
  const p50 = computeHistogramPercentile(lumHist, totalPixels, 0.5);
  const p90 = computeHistogramPercentile(lumHist, totalPixels, 0.9);
  const contrast = p90 - p10;
  const meanSat = satSum / totalPixels;

  const isStandardCar =
    darkGlassRatio >= 0.065 && (contrast >= 74 || meanSat >= 20);
  const isSolidDarkVehicle =
    (darkerThanAsphaltRatio >= 0.28 && p50 <= asphalt.brightness - 26 && contrast >= 34) ||
    (darkGlassRatio >= 0.38 && p50 < asphalt.brightness - 18 && contrast >= 40);
  const isOccupied = isStandardCar || isSolidDarkVehicle;

  const darkGlassPct = Math.round(darkGlassRatio * 100);
  const confidence = isOccupied
    ? Math.min(
        98,
        Math.max(
          76,
          Math.round(
            76 +
              Math.min(12, darkGlassPct * 0.4) +
              Math.min(10, Math.max(contrast - 74, meanSat - 20, asphalt.brightness - p50 - 20) * 0.15)
          )
        )
      )
    : Math.min(
        98,
        Math.max(
          78,
          Math.round(
            80 +
              (darkGlassRatio < 0.065 ? 10 : 0) +
              (contrast < 74 && meanSat < 20 ? 8 : 0)
          )
        )
      );

  return {
    status: isOccupied ? "Terisi" : "Kosong",
    confidence,
    darkGlassPct,
    contrast: Math.round(contrast),
    meanSat: Math.round(meanSat),
  };
}

function runAxisAlignedVision(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  asphalt: RgbColor
): {
  rects: PixelSlotRect[];
  classified: Array<ReturnType<typeof classifyTopDownVehicle>>;
  totalPeakEnergy: number;
  strongPeakCount: number;
} {
  let rowBands = detectParkingRowBands(data, width, height, asphalt);
  let analyses = rowBands.map((band) =>
    analyzeRowColumns(data, width, height, band, asphalt)
  );

  const allGaps: number[] = [];
  for (const a of analyses) {
    allGaps.push(...a.gaps);
  }
  let sharedPeriod: number | null = null;
  if (allGaps.length >= 2) {
    allGaps.sort((a, b) => a - b);
    sharedPeriod = allGaps[Math.floor(allGaps.length / 2)];
  }

  // Pecah baris ganda hanya jika rasio tinggi/lebar > 2.8 (2 baris menempel) dan ada garis ridge horizontal di tengah
  if (sharedPeriod && sharedPeriod > 0) {
    const refinedBands: RowBand[] = [];
    for (const band of rowBands) {
      const bandH = band.y2 - band.y1 + 1;
      if (bandH / sharedPeriod >= 2.8 && bandH >= height * 0.28) {
        const split = findBestHorizontalSplitInDoubleRow(
          data,
          width,
          height,
          band,
          asphalt
        );
        if (split.score >= 0.16) {
          refinedBands.push({ y1: band.y1, y2: Math.max(band.y1 + 12, split.y - 1) });
          refinedBands.push({ y1: Math.min(band.y2 - 12, split.y + 1), y2: band.y2 });
          continue;
        }
      }
      refinedBands.push(band);
    }
    if (refinedBands.length !== rowBands.length) {
      rowBands = refinedBands;
      analyses = rowBands.map((band) =>
        analyzeRowColumns(data, width, height, band, asphalt)
      );
    }
  }

  const rects: PixelSlotRect[] = [];
  let totalPeakEnergy = 0;
  let strongPeakCount = 0;

  for (const a of analyses) {
    const bandH = a.band.y2 - a.band.y1 + 1;
    const useShared =
      sharedPeriod &&
      bandH >= sharedPeriod * 0.9 &&
      bandH <= sharedPeriod * 3.2
        ? sharedPeriod
        : null;
    const built = buildStallsFromRowAnalysis(a, width, useShared);
    rects.push(...built.rects);
    totalPeakEnergy += built.peakEnergy;
    strongPeakCount += a.strongPeaks.length;
  }

  const classified = rects.map((r) =>
    classifyTopDownVehicle(data, width, height, r, asphalt)
  );

  return { rects, classified, totalPeakEnergy, strongPeakCount };
}

function applyRoiMatchingToScanItems(params: {
  rawItems: AiScanResultItem[];
  fixedSlots: ParkingSlot[];
  draftRois?: Record<string, RoiBox>;
}): AiScanResultItem[] {
  const effectiveRois =
    params.draftRois && Object.keys(params.draftRois).length === params.fixedSlots.length
      ? params.draftRois
      : buildEffectiveRoiMap(params.fixedSlots);

  const detections: VehicleDetectionBox[] = params.rawItems
    .filter((item) => item.status === "Terisi")
    .map((item) => ({
      rect: box2dToNormalizedRect(item.box_2d),
      confidence: item.keyakinan,
      label: item.vehicleLabel || "Kendaraan",
    }));

  return matchDetectionsToRoisWithIoU({
    detections,
    fixedSlots: params.fixedSlots,
    effectiveRois,
  });
}

export async function detectParkingOnDeviceVision(params: {
  mediaElement: HTMLImageElement | HTMLVideoElement;
  algorithmMode: DetectionAlgorithmMode;
  fixedSlots?: ParkingSlot[];
  draftRois?: Record<string, RoiBox>;
}): Promise<VisionScanResponse> {
  const startedAt = performance.now();

  const mediaW =
    params.mediaElement instanceof HTMLImageElement
      ? params.mediaElement.naturalWidth || params.mediaElement.width || 800
      : params.mediaElement.videoWidth || params.mediaElement.clientWidth || 800;
  const mediaH =
    params.mediaElement instanceof HTMLImageElement
      ? params.mediaElement.naturalHeight || params.mediaElement.height || 600
      : params.mediaElement.videoHeight || params.mediaElement.clientHeight || 600;

  const maxDim = 800;
  const scale = Math.min(
    1,
    maxDim / Math.max(1, mediaW),
    maxDim / Math.max(1, mediaH)
  );
  const canvasW = Math.max(64, Math.round(mediaW * scale));
  const canvasH = Math.max(64, Math.round(mediaH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Kanvas visi komputer lokal tidak tersedia.");
  }

  ctx.drawImage(params.mediaElement, 0, 0, canvasW, canvasH);
  const data = ctx.getImageData(0, 0, canvasW, canvasH).data;
  const asphalt = computeReferenceAsphaltColor(data, canvasW, canvasH);

  // Evaluasi orientasi horizontal (baris) dan orientasi vertikal (kolom tertransposisi)
  const horizontalPass = runAxisAlignedVision(data, canvasW, canvasH, asphalt);
  const transposed = transposeRgbaBuffer(data, canvasW, canvasH);
  const verticalPass = runAxisAlignedVision(
    transposed.data,
    transposed.width,
    transposed.height,
    asphalt
  );

  // Pilih orientasi vertikal bila struktur kolom lebih dominan daripada baris horizontal
  const dxOrient = Math.max(4, Math.round(canvasW * 0.015));
  const dyOrient = Math.max(4, Math.round(canvasH * 0.015));
  let vertStallMarks = 0;
  let horizStallMarks = 0;
  for (let y = Math.round(canvasH * 0.15); y < Math.round(canvasH * 0.85); y += 3) {
    for (let x = dxOrient; x < canvasW - dxOrient; x += 2) {
      const i = (y * canvasW + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma >= 45) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const li = (y * canvasW + (x - dxOrient)) * 4;
      const ri = (y * canvasW + (x + dxOrient)) * 4;
      const lLum = 0.299 * data[li] + 0.587 * data[li + 1] + 0.114 * data[li + 2];
      const rLum = 0.299 * data[ri] + 0.587 * data[ri + 1] + 0.114 * data[ri + 2];
      if (lum - lLum >= 22 && lum - rLum >= 22) vertStallMarks += 1;
    }
  }
  for (let x = Math.round(canvasW * 0.15); x < Math.round(canvasW * 0.85); x += 3) {
    for (let y = dyOrient; y < canvasH - dyOrient; y += 2) {
      const i = (y * canvasW + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma >= 45) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const ui = ((y - dyOrient) * canvasW + x) * 4;
      const di = ((y + dyOrient) * canvasW + x) * 4;
      const uLum = 0.299 * data[ui] + 0.587 * data[ui + 1] + 0.114 * data[ui + 2];
      const dLum = 0.299 * data[di] + 0.587 * data[di + 1] + 0.114 * data[di + 2];
      if (lum - uLum >= 22 && lum - dLum >= 22) horizStallMarks += 1;
    }
  }

  const useVerticalColumns =
    horizStallMarks > vertStallMarks * 1.05 &&
    verticalPass.rects.length >= 4 &&
    verticalPass.totalPeakEnergy > horizontalPass.totalPeakEnergy * 0.85;

  const chosenRects: PixelSlotRect[] = useVerticalColumns
    ? verticalPass.rects.map((r) => ({
        x1: r.y1,
        y1: r.x1,
        x2: r.y2,
        y2: r.x2,
      }))
    : horizontalPass.rects;

  const chosenClassified = useVerticalColumns
    ? verticalPass.classified
    : horizontalPass.classified;

  let daftar_slot: AiScanResultItem[] = chosenRects.map((rect, idx) => {
    const slotNumber = idx + 1;
    const kode_slot = formatSlotCode(slotNumber);
    const classified = chosenClassified[idx];

    return {
      slotNumber,
      kode_slot,
      status: classified.status,
      keyakinan: classified.confidence,
      vehicleLabel: classified.status === "Terisi" ? "Kendaraan" : undefined,
      box_2d: pixelRectToBox2d(rect, canvasW, canvasH),
      catatan:
        classified.status === "Terisi"
          ? `Kaca ${classified.darkGlassPct}% · Kontras ${classified.contrast} · Sat ${classified.meanSat}`
          : `Aspal/beton kosong (Kaca ${classified.darkGlassPct}% · Kontras ${classified.contrast})`,
    };
  });

  if (
    params.algorithmMode === "roi" &&
    params.fixedSlots &&
    params.fixedSlots.length > 0
  ) {
    daftar_slot = applyRoiMatchingToScanItems({
      rawItems: daftar_slot,
      fixedSlots: params.fixedSlots,
      draftRois: params.draftRois,
    });
  }

  const inferenceMs = Math.max(1, Math.round(performance.now() - startedAt));

  return validateAndFinalizeScanResult({
    rawSlots: daftar_slot,
    engine: "canvas-vision",
    modelLabel: "On-Device Computer Vision (Fallback Lokal)",
    fallbackUsed: true,
    inferenceMs,
  });
}

export async function detectParkingSmart(params: {
  mediaElement: HTMLImageElement | HTMLVideoElement;
  algorithmMode: DetectionAlgorithmMode;
  fixedSlots?: ParkingSlot[];
  draftRois?: Record<string, RoiBox>;
}): Promise<VisionScanResponse> {
  const startedAt = performance.now();

  try {
    const imageBase64 = captureMediaAsJpegBase64(params.mediaElement);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 24000);

    const response = await fetch("/api/scan-parking", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        imageBase64,
        mimeType: "image/jpeg",
        algorithmMode: params.algorithmMode,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const payload = (await response.json()) as GeminiServerResponse;
    if (response.ok && payload.ok && payload.data) {
      if (
        payload.data.unreadable_reason &&
        payload.data.unreadable_reason.trim().length > 0 &&
        (!Array.isArray(payload.data.slots) || payload.data.slots.length === 0)
      ) {
        return validateAndFinalizeScanResult({
          rawSlots: [],
          unreadableReason: payload.data.unreadable_reason,
          engine: "gemini-vision",
          modelLabel: payload.model || "Gemini Vision",
          fallbackUsed: false,
          inferenceMs: Math.max(1, Math.round(performance.now() - startedAt)),
        });
      }

      if (Array.isArray(payload.data.slots) && payload.data.slots.length > 0) {
        const sorted = [...payload.data.slots].sort(
          (a, b) => (Number(a.slot_number) || 0) - (Number(b.slot_number) || 0)
        );

        let daftar_slot: AiScanResultItem[] = sorted.map((item, idx) => {
          const slotNumber =
            typeof item.slot_number === "number" && item.slot_number > 0
              ? Math.round(item.slot_number)
              : idx + 1;
          const rawStatus = String(item.status || "").toUpperCase();
          const confNum = Number(item.confidence);
          const keyakinan = Number.isFinite(confNum)
            ? Math.max(
                35,
                Math.min(99, Math.round(confNum <= 1 ? confNum * 100 : confNum))
              )
            : 94;

          let mappedStatus: AiScanStatus = "Kosong";
          if (rawStatus === "PERLU_PEMERIKSAAN" || keyakinan < 55) {
            mappedStatus = "Perlu Pemeriksaan";
          } else if (rawStatus === "TERISI" || rawStatus === "OCCUPIED") {
            mappedStatus = "Terisi";
          }

          return {
            slotNumber,
            kode_slot: formatSlotCode(slotNumber),
            status: mappedStatus,
            keyakinan,
            vehicleLabel: mappedStatus === "Terisi" ? "Kendaraan" : undefined,
            box_2d: normalizeBbox(item.bbox),
            catatan:
              mappedStatus === "Perlu Pemeriksaan"
                ? `Status meragukan (${keyakinan}%) — perlu pemeriksaan manual`
                : mappedStatus === "Terisi"
                ? `Terdeteksi Gemini Vision (Keyakinan ${keyakinan}%)`
                : `Petak kosong (Keyakinan ${keyakinan}%)`,
          };
        });

        const vehicles: VehicleDetectionBox[] = Array.isArray(payload.data.vehicles)
          ? payload.data.vehicles
              .filter((v) => v.inside_parking_slot !== false)
              .map((v) => ({
                rect: box2dToNormalizedRect(normalizeBbox(v.bbox)),
                confidence: Number(v.confidence) <= 1 ? Number(v.confidence) * 100 : Number(v.confidence) || 92,
                label: "Kendaraan",
              }))
          : [];

        if (
          params.algorithmMode === "roi" &&
          params.fixedSlots &&
          params.fixedSlots.length > 0
        ) {
          daftar_slot = applyRoiMatchingToScanItems({
            rawItems: daftar_slot,
            fixedSlots: params.fixedSlots,
            draftRois: params.draftRois,
          });
        }

        const inferenceMs = Math.max(1, Math.round(performance.now() - startedAt));
        return validateAndFinalizeScanResult({
          rawSlots: daftar_slot,
          rawVehicles: vehicles,
          reportedVehicleCount: payload.data.vehicle_count,
          engine: "gemini-vision",
          modelLabel: payload.model || "Gemini Vision",
          fallbackUsed: false,
          inferenceMs,
        });
      }
    }
  } catch {
    // Jika offline, kuota API habis, atau server gagal, otomatis lanjut ke On-Device Vision
  }

  return detectParkingOnDeviceVision(params);
}

/**
 * Ekstraksi bounding box kendaraan langsung dari piksel kanvas simulasi:
 * 1. Mengambil `getImageData()` asli kanvas dan men-downsample ke grid 320x180.
 * 2. Membedakan piksel kendaraan dari aspal dasar (#2d2d2d) berbasis jarak RGB
 *    (mendukung mobil Merah, Biru, Hijau, Putih #F8FAFC, Hitam #111827, Silver, dll.).
 * 3. Menghilangkan garis tipis marka parkir & label teks via erosi + dilasi morfologis 3x3
 *    serta masking garis tengah jalan.
 * 4. Ekstraksi connected components (BFS) untuk mendapatkan bounding box kendaraan nyata (0..1).
 */
export function extractVehicleBoxesFromCanvasImageData(
  imageData: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number
): VehicleDetectionBox[] {
  const dw = 320;
  const dh = 180;
  const rawMask = new Uint8Array(dw * dh);
  const asphalt: RgbColor = { r: 45, g: 45, b: 45, brightness: 45 };

  for (let y = 0; y < dh; y++) {
    const yNorm = (y + 0.5) / dh;
    if (yNorm >= 0.482 && yNorm <= 0.518) continue;

    const srcY = Math.min(
      canvasHeight - 1,
      Math.floor((y / dh) * canvasHeight)
    );
    for (let x = 0; x < dw; x++) {
      const srcX = Math.min(
        canvasWidth - 1,
        Math.floor((x / dw) * canvasWidth)
      );
      const off = (srcY * canvasWidth + srcX) * 4;
      const r = imageData[off];
      const g = imageData[off + 1];
      const b = imageData[off + 2];

      const dist = rgbDistance(r, g, b, asphalt);
      if (dist >= 16) {
        rawMask[y * dw + x] = 1;
      }
    }
  }

  const eroded = new Uint8Array(dw * dh);
  for (let y = 1; y < dh - 1; y++) {
    for (let x = 1; x < dw - 1; x++) {
      let neighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * dw;
        for (let dx = -1; dx <= 1; dx++) {
          neighbors += rawMask[row + x + dx];
        }
      }
      if (neighbors >= 8) {
        eroded[y * dw + x] = 1;
      }
    }
  }

  const opened = new Uint8Array(dw * dh);
  for (let y = 1; y < dh - 1; y++) {
    for (let x = 1; x < dw - 1; x++) {
      if (eroded[y * dw + x] === 1) {
        for (let dy = -1; dy <= 1; dy++) {
          const row = (y + dy) * dw;
          for (let dx = -1; dx <= 1; dx++) {
            opened[row + x + dx] = 1;
          }
        }
      }
    }
  }

  const visited = new Uint8Array(dw * dh);
  const queue = new Int32Array(dw * dh);
  const boxes: VehicleDetectionBox[] = [];

  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const startIdx = y * dw + x;
      if (opened[startIdx] !== 1 || visited[startIdx] === 1) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let areaPx = 0;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % dw;
        const cy = (curr - cx) / dw;
        areaPx += 1;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nCoords = [
          cx > 0 ? curr - 1 : -1,
          cx < dw - 1 ? curr + 1 : -1,
          cy > 0 ? curr - dw : -1,
          cy < dh - 1 ? curr + dw : -1,
        ];
        for (const nIdx of nCoords) {
          if (nIdx >= 0 && opened[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }

      const normArea = areaPx / (dw * dh);
      const bw = (maxX - minX + 1) / dw;
      const bh = (maxY - minY + 1) / dh;

      if (normArea >= 0.003 && bw >= 0.025 && bh >= 0.05) {
        boxes.push({
          rect: {
            x1: minX / dw,
            y1: minY / dh,
            x2: (maxX + 1) / dw,
            y2: (maxY + 1) / dh,
          },
          confidence: Math.min(99, Math.round(91 + Math.min(8, normArea * 400))),
          label: "Mobil",
        });
      }
    }
  }

  return boxes;
}

/**
 * Mode "Simulasi":
 * Mendeteksi kendaraan langsung dari piksel kanvas `getImageData()` (tanpa membaca state simulasi)
 * menggunakan ekstraksi objek + pencocokan IoU 1-to-1 ke kotak ROI slot.
 */
export function detectSimulationCanvasByColor(params: {
  canvas: HTMLCanvasElement;
  fixedSlots: ParkingSlot[];
  draftRois?: Record<string, RoiBox>;
  algorithmMode?: DetectionAlgorithmMode;
}): VisionScanResponse {
  const startedAt = performance.now();
  const ctx = params.canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Konteks kanvas simulasi tidak tersedia.");
  }

  const W = params.canvas.width;
  const H = params.canvas.height;
  const effectiveRois =
    params.draftRois &&
    Object.keys(params.draftRois).length === params.fixedSlots.length
      ? params.draftRois
      : buildEffectiveRoiMap(params.fixedSlots);

  const imageData = ctx.getImageData(0, 0, W, H).data;
  const vehicleDetections = extractVehicleBoxesFromCanvasImageData(
    imageData,
    W,
    H
  );

  const daftar_slot = matchDetectionsToRoisWithIoU({
    detections: vehicleDetections,
    fixedSlots: params.fixedSlots,
    effectiveRois,
    iouThreshold: 0.15,
    centerFallbackIou: 0.04,
  }).map((item) => ({
    ...item,
    catatan:
      item.status === "Terisi"
        ? `Objek kendaraan terdeteksi di kanvas (${item.catatan})`
        : "Aspal slot kosong tanpa objek kendaraan",
  }));

  const jumlah_kosong = daftar_slot.filter((s) => s.status === "Kosong").length;
  const jumlah_terisi = daftar_slot.length - jumlah_kosong;
  const inference_ms = Math.max(1, Math.round(performance.now() - startedAt));

  return {
    status: "success",
    engine: "canvas-color",
    modelLabel:
      params.algorithmMode === "roi"
        ? "Deteksi Kanvas + ROI (IoU)"
        : "Deteksi Kanvas Simulasi",
    inference_ms,
    analyzed_at: new Date().toISOString(),
    total_petak_terdeteksi: daftar_slot.length,
    jumlah_kendaraan: vehicleDetections.length,
    jumlah_kosong,
    jumlah_terisi,
    jumlah_perlu_pemeriksaan: 0,
    daftar_slot,
  };
}
