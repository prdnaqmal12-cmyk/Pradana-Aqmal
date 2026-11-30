import { buildEffectiveRoiMap } from "../constants/parking";
import {
  AiScanResultItem,
  ParkingSlot,
  RoiBox,
  VisionScanResponse,
} from "../types/parking";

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
      // Jika AI mengembalikan skala 0..1, konversi ke 0..1000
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

  // Fallback hanya jika koordinat dari respons tidak lengkap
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

function captureMediaToJpegBase64(
  mediaElement: HTMLImageElement | HTMLVideoElement
): { base64: string; mimeType: string } {
  const srcW =
    mediaElement instanceof HTMLImageElement
      ? mediaElement.naturalWidth || mediaElement.width || 1280
      : mediaElement.videoWidth || mediaElement.clientWidth || 1280;
  const srcH =
    mediaElement instanceof HTMLImageElement
      ? mediaElement.naturalHeight || mediaElement.height || 720
      : mediaElement.videoHeight || mediaElement.clientHeight || 720;

  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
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
  const dataUrl = offscreen.toDataURL("image/jpeg", 0.86);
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

/**
 * Mode "Upload Foto" & "Kamera Live":
 * Menggunakan Gemini Vision API berbasis visual gambar (tanpa memaksakan grid 16 ROI tetap)
 * sehingga jumlah dan posisi kotak selalu sesuai garis parkir asli di foto.
 */
export async function detectParkingWithGemini(params: {
  mediaElement: HTMLImageElement | HTMLVideoElement;
  fixedSlots: ParkingSlot[];
}): Promise<VisionScanResponse> {
  const startedAt = performance.now();
  const { base64, mimeType } = captureMediaToJpegBase64(params.mediaElement);

  const response = await fetch("/api/scan-parking", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType,
    }),
  });

  const rawText = await response.text();
  let data: ServerScanApiResponse;
  try {
    data = JSON.parse(rawText) as ServerScanApiResponse;
  } catch {
    throw new Error("Respons server Gemini Vision tidak valid.");
  }

  if (!response.ok || data.status !== "success") {
    throw new Error(
      data.message || `Gagal memanggil Gemini Vision API (HTTP ${response.status}).`
    );
  }

  const rawSlots = Array.isArray(data.slots) ? data.slots : [];

  const daftar_slot: AiScanResultItem[] = rawSlots.map((item, idx) => {
    const slotNumber =
      typeof item.slot_number === "number" && item.slot_number > 0
        ? Math.round(item.slot_number)
        : idx + 1;
    const mappedSheetSlot = params.fixedSlots[idx];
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
  };
}

/**
 * Mode "Simulasi":
 * Deteksi warna langsung pada setiap petak slot di <canvas> simulasi (tanpa COCO-SSD).
 * Slot dengan warna mobil solid (saturasi RGB tinggi) = TERISI; hanya aspal/garis = KOSONG.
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
  };
}
