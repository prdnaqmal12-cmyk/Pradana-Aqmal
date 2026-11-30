import { ParkingLog, ParkingSlot, ParkingSummary, RoiBox } from "../types/parking";

// URL Web App Google Apps Script default permanen
export const DEFAULT_API_URL =
  "https://script.google.com/macros/s/AKfycbzJL5S9xFZU3jyTUFX3mma-5l_lc5O0HseeBmjSQ-P-rQm2meJybKhaaukE4kWmpC_a/exec";

export const STORAGE_API_URL_KEY = "parkirku_apps_script_url";
export const STORAGE_GEMINI_API_KEY = "parkirku_gemini_api_key";
export const STORAGE_SCAN_CACHE_KEY = "parkirku_scan_cache_v1";
export const STORAGE_DEMO_STATE_KEY = "parkirku_demo_state_v1";
export const DEFAULT_TARIF_PER_JAM = 5000;

export function isValidAppsScriptUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return trimmed.startsWith("https://script.google.com/");
}

export function parseRoi(raw: string): RoiBox {
  try {
    const parsed = JSON.parse(raw) as Partial<RoiBox>;
    return {
      x: typeof parsed.x === "number" ? parsed.x : 5,
      y: typeof parsed.y === "number" ? parsed.y : 12,
      w: typeof parsed.w === "number" ? parsed.w : 10,
      h: typeof parsed.h === "number" ? parsed.h : 30,
    };
  } catch {
    return { x: 5, y: 12, w: 10, h: 30 };
  }
}

export function buildEffectiveRoiMap(slots: ParkingSlot[]): Record<string, RoiBox> {
  const map: Record<string, RoiBox> = {};
  const seenKeys = new Set<string>();
  let hasCollisionOrMissing = false;

  slots.forEach((slot) => {
    try {
      const parsed = JSON.parse(slot.koordinat_roi) as Partial<RoiBox>;
      if (
        typeof parsed.x === "number" &&
        typeof parsed.y === "number" &&
        typeof parsed.w === "number" &&
        typeof parsed.h === "number" &&
        parsed.w > 0 &&
        parsed.h > 0
      ) {
        const sig = `${Math.round(parsed.x)}:${Math.round(parsed.y)}`;
        if (seenKeys.has(sig)) {
          hasCollisionOrMissing = true;
        }
        seenKeys.add(sig);
        map[slot.kode_slot] = {
          x: parsed.x,
          y: parsed.y,
          w: parsed.w,
          h: parsed.h,
        };
      } else {
        hasCollisionOrMissing = true;
      }
    } catch {
      hasCollisionOrMissing = true;
    }
  });

  if (!hasCollisionOrMissing && Object.keys(map).length === slots.length) {
    return map;
  }

  // Fallback layout grid 2 baris rapi jika ROI dari backend belum lengkap atau bertumpuk
  const total = Math.max(1, slots.length);
  const cols = Math.max(1, Math.ceil(total / 2));
  const marginX = 4;
  const usableW = 92;
  const stepX = usableW / cols;
  const slotW = Number((stepX * 0.86).toFixed(1));

  slots.forEach((slot, idx) => {
    if (map[slot.kode_slot] && !hasCollisionOrMissing) return;
    const isTopRow = idx < cols;
    const colIdx = isTopRow ? idx : idx - cols;
    map[slot.kode_slot] = {
      x: Number((marginX + colIdx * stepX + stepX * 0.07).toFixed(1)),
      y: isTopRow ? 10 : 59,
      w: slotW,
      h: 31,
    };
  });

  return map;
}

export function calculateSummary(slots: ParkingSlot[]): ParkingSummary {
  const total_slot = slots.length;
  const kosong = slots.filter((s) => s.status === "Kosong").length;
  const terisi = total_slot - kosong;
  const okupansi_persen = total_slot > 0 ? Math.round((terisi / total_slot) * 100) : 0;
  return { total_slot, kosong, terisi, okupansi_persen };
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDurationSince(isoDate: string): string {
  if (!isoDate) return "-";
  const start = new Date(isoDate).getTime();
  if (Number.isNaN(start)) return "-";
  const diffMinutes = Math.max(1, Math.floor((Date.now() - start) / 60000));
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const hours = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  return mins > 0 ? `${hours}j ${mins}m` : `${hours}j`;
}

export function formatTimeShort(isoDate: string): string {
  if (!isoDate) return "-";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function minutesAgoIso(minutes: number): string {
  return new Date(Date.now() - minutes * 60000).toISOString();
}

export function createInitialDemoSlots(): ParkingSlot[] {
  const zonaASlots: Array<{
    kode: string;
    jenis: string;
    status: "Kosong" | "Terisi";
    plat: string;
    minsAgo: number;
    sumber: string;
  }> = [
    { kode: "A-01", jenis: "VIP / EV", status: "Terisi", plat: "B 1945 EV", minsAgo: 95, sumber: "Kamera AI" },
    { kode: "A-02", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Kamera AI" },
    { kode: "A-03", jenis: "Mobil", status: "Terisi", plat: "B 2810 KJA", minsAgo: 42, sumber: "Kamera AI" },
    { kode: "A-04", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Manual Petugas" },
    { kode: "A-05", jenis: "Mobil", status: "Terisi", plat: "D 8821 ZP", minsAgo: 128, sumber: "Kamera AI" },
    { kode: "A-06", jenis: "Mobil", status: "Terisi", plat: "B 7741 UYT", minsAgo: 18, sumber: "Kamera AI" },
    { kode: "A-07", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Kamera AI" },
    { kode: "A-08", jenis: "VIP / EV", status: "Kosong", plat: "", minsAgo: 0, sumber: "Kamera AI" },
  ];

  const zonaBSlots: Array<{
    kode: string;
    jenis: string;
    status: "Kosong" | "Terisi";
    plat: string;
    minsAgo: number;
    sumber: string;
  }> = [
    { kode: "B-01", jenis: "Mobil", status: "Terisi", plat: "F 1029 RBA", minsAgo: 64, sumber: "Manual Petugas" },
    { kode: "B-02", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Kamera AI" },
    { kode: "B-03", jenis: "Mobil", status: "Terisi", plat: "B 4409 SXN", minsAgo: 145, sumber: "Kamera AI" },
    { kode: "B-04", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Kamera AI" },
    { kode: "B-05", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Kamera AI" },
    { kode: "B-06", jenis: "Mobil", status: "Terisi", plat: "B 9012 PQR", minsAgo: 31, sumber: "Kamera AI" },
    { kode: "B-07", jenis: "Mobil", status: "Kosong", plat: "", minsAgo: 0, sumber: "Manual Petugas" },
    { kode: "B-08", jenis: "Mobil", status: "Terisi", plat: "T 1782 LM", minsAgo: 76, sumber: "Kamera AI" },
  ];

  const slots: ParkingSlot[] = [];

  zonaASlots.forEach((item, idx) => {
    const roi: RoiBox = {
      x: 4 + idx * 11.7,
      y: 10,
      w: 10.2,
      h: 31,
    };
    slots.push({
      id_slot: `SL-${String(idx + 1).padStart(3, "0")}`,
      kode_slot: item.kode,
      zona: "Zona A (Depan)",
      jenis_kendaraan: item.jenis,
      status: item.status,
      plat_nomor: item.plat,
      waktu_masuk: item.status === "Terisi" ? minutesAgoIso(item.minsAgo) : "",
      sumber_deteksi: item.sumber,
      koordinat_roi: JSON.stringify(roi),
    });
  });

  zonaBSlots.forEach((item, idx) => {
    const roi: RoiBox = {
      x: 4 + idx * 11.7,
      y: 59,
      w: 10.2,
      h: 31,
    };
    slots.push({
      id_slot: `SL-${String(idx + 9).padStart(3, "0")}`,
      kode_slot: item.kode,
      zona: "Zona B (Belakang)",
      jenis_kendaraan: item.jenis,
      status: item.status,
      plat_nomor: item.plat,
      waktu_masuk: item.status === "Terisi" ? minutesAgoIso(item.minsAgo) : "",
      sumber_deteksi: item.sumber,
      koordinat_roi: JSON.stringify(roi),
    });
  });

  return slots;
}

export function createInitialDemoLogs(): ParkingLog[] {
  const today = new Date().toISOString().slice(0, 10);
  return [
    {
      id_log: "LOG-1008",
      tanggal: today,
      kode_slot: "A-06",
      zona: "Zona A (Depan)",
      aksi: "MASUK",
      plat_nomor: "B 7741 UYT",
      waktu_masuk: minutesAgoIso(18),
      waktu_keluar: "",
      durasi_menit: 0,
      estimasi_biaya: 0,
      sumber_deteksi: "Kamera AI",
    },
    {
      id_log: "LOG-1007",
      tanggal: today,
      kode_slot: "A-02",
      zona: "Zona A (Depan)",
      aksi: "KELUAR",
      plat_nomor: "B 3190 KLP",
      waktu_masuk: minutesAgoIso(145),
      waktu_keluar: minutesAgoIso(25),
      durasi_menit: 120,
      estimasi_biaya: 10000,
      sumber_deteksi: "Kamera AI",
    },
    {
      id_log: "LOG-1006",
      tanggal: today,
      kode_slot: "B-06",
      zona: "Zona B (Belakang)",
      aksi: "MASUK",
      plat_nomor: "B 9012 PQR",
      waktu_masuk: minutesAgoIso(31),
      waktu_keluar: "",
      durasi_menit: 0,
      estimasi_biaya: 0,
      sumber_deteksi: "Kamera AI",
    },
    {
      id_log: "LOG-1005",
      tanggal: today,
      kode_slot: "B-04",
      zona: "Zona B (Belakang)",
      aksi: "KELUAR",
      plat_nomor: "D 5512 ABC",
      waktu_masuk: minutesAgoIso(110),
      waktu_keluar: minutesAgoIso(38),
      durasi_menit: 72,
      estimasi_biaya: 10000,
      sumber_deteksi: "Manual Petugas",
    },
    {
      id_log: "LOG-1004",
      tanggal: today,
      kode_slot: "A-03",
      zona: "Zona A (Depan)",
      aksi: "MASUK",
      plat_nomor: "B 2810 KJA",
      waktu_masuk: minutesAgoIso(42),
      waktu_keluar: "",
      durasi_menit: 0,
      estimasi_biaya: 0,
      sumber_deteksi: "Kamera AI",
    },
    {
      id_log: "LOG-1003",
      tanggal: today,
      kode_slot: "B-01",
      zona: "Zona B (Belakang)",
      aksi: "MASUK",
      plat_nomor: "F 1029 RBA",
      waktu_masuk: minutesAgoIso(64),
      waktu_keluar: "",
      durasi_menit: 0,
      estimasi_biaya: 0,
      sumber_deteksi: "Manual Petugas",
    },
    {
      id_log: "LOG-1002",
      tanggal: today,
      kode_slot: "A-07",
      zona: "Zona A (Depan)",
      aksi: "KELUAR",
      plat_nomor: "B 6623 TRV",
      waktu_masuk: minutesAgoIso(150),
      waktu_keluar: minutesAgoIso(92),
      durasi_menit: 58,
      estimasi_biaya: 5000,
      sumber_deteksi: "Kamera AI",
    },
    {
      id_log: "LOG-1001",
      tanggal: today,
      kode_slot: "A-01",
      zona: "Zona A (Depan)",
      aksi: "MASUK",
      plat_nomor: "B 1945 EV",
      waktu_masuk: minutesAgoIso(95),
      waktu_keluar: "",
      durasi_menit: 0,
      estimasi_biaya: 0,
      sumber_deteksi: "Kamera AI",
    },
  ];
}
