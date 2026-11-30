import {
  calculateSummary,
  createInitialDemoLogs,
  createInitialDemoSlots,
  DEFAULT_API_URL,
  DEFAULT_TARIF_PER_JAM,
  isValidAppsScriptUrl,
  STORAGE_API_URL_KEY,
  STORAGE_DEMO_STATE_KEY,
} from "../constants/parking";
import {
  ParkingApiResponse,
  ParkingLog,
  ParkingSlot,
  RoiBox,
  SlotStatus,
} from "../types/parking";

export function getSavedApiUrl(): string {
  try {
    const saved = localStorage.getItem(STORAGE_API_URL_KEY);
    if (saved && saved.trim().startsWith("https://script.google.com/")) {
      return saved.trim();
    }
  } catch {
    // Ignore storage error
  }
  return DEFAULT_API_URL;
}

export function setSavedApiUrl(url: string): string {
  const normalized =
    url && url.trim().startsWith("https://script.google.com/")
      ? url.trim()
      : DEFAULT_API_URL;
  try {
    localStorage.setItem(STORAGE_API_URL_KEY, normalized);
  } catch {
    // Ignore storage error
  }
  return normalized;
}

interface DemoState {
  tarif_per_jam: number;
  slots: ParkingSlot[];
  logs: ParkingLog[];
}

function loadDemoState(): DemoState {
  try {
    const raw = localStorage.getItem(STORAGE_DEMO_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoState;
      if (Array.isArray(parsed.slots) && parsed.slots.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage parse error
  }
  const initial: DemoState = {
    tarif_per_jam: DEFAULT_TARIF_PER_JAM,
    slots: createInitialDemoSlots(),
    logs: createInitialDemoLogs(),
  };
  saveDemoState(initial);
  return initial;
}

function saveDemoState(state: DemoState): void {
  try {
    localStorage.setItem(STORAGE_DEMO_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota error
  }
}

function buildDemoResponse(state: DemoState, message?: string): ParkingApiResponse {
  return {
    status: "success",
    message,
    updated_at: new Date().toISOString(),
    tarif_per_jam: state.tarif_per_jam,
    ringkasan: calculateSummary(state.slots),
    slots: state.slots,
    logs: state.logs,
  };
}

function computeParkingFee(
  waktuMasuk: string,
  waktuKeluar: string,
  tarifPerJam: number
): {
  durasiMenit: number;
  biaya: number;
} {
  const start = new Date(waktuMasuk).getTime();
  const end = new Date(waktuKeluar).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    return { durasiMenit: 1, biaya: tarifPerJam };
  }
  const durasiMenit = Math.max(1, Math.round((end - start) / 60000));
  const hours = Math.max(1, Math.ceil(durasiMenit / 60));
  return { durasiMenit, biaya: hours * tarifPerJam };
}

export function applySlotTransition(
  slot: ParkingSlot,
  newStatus: SlotStatus,
  platNomor: string,
  sumberDeteksi: string,
  tarifPerJam: number
): { updatedSlot: ParkingSlot; newLog?: ParkingLog } {
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  if (newStatus === "Terisi" && slot.status === "Kosong") {
    const plate = platNomor.trim() || "MOBIL-AI";
    const newLog: ParkingLog = {
      id_log: `LOG-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
      tanggal: today,
      kode_slot: slot.kode_slot,
      zona: slot.zona,
      aksi: "MASUK",
      plat_nomor: plate,
      waktu_masuk: nowIso,
      waktu_keluar: "",
      durasi_menit: 0,
      estimasi_biaya: 0,
      sumber_deteksi: sumberDeteksi,
    };
    return {
      updatedSlot: {
        ...slot,
        status: "Terisi",
        plat_nomor: plate,
        waktu_masuk: nowIso,
        sumber_deteksi: sumberDeteksi,
      },
      newLog,
    };
  }

  if (newStatus === "Kosong" && slot.status === "Terisi") {
    const masukTime = slot.waktu_masuk || nowIso;
    const { durasiMenit, biaya } = computeParkingFee(masukTime, nowIso, tarifPerJam);
    const newLog: ParkingLog = {
      id_log: `LOG-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
      tanggal: today,
      kode_slot: slot.kode_slot,
      zona: slot.zona,
      aksi: "KELUAR",
      plat_nomor: slot.plat_nomor || "TANPA-PLAT",
      waktu_masuk: masukTime,
      waktu_keluar: nowIso,
      durasi_menit: durasiMenit,
      estimasi_biaya: biaya,
      sumber_deteksi: sumberDeteksi,
    };
    return {
      updatedSlot: {
        ...slot,
        status: "Kosong",
        plat_nomor: "",
        waktu_masuk: "",
        sumber_deteksi: sumberDeteksi,
      },
      newLog,
    };
  }

  const cleanPlate =
    newStatus === "Terisi" ? platNomor.trim() || slot.plat_nomor || "MOBIL-AI" : "";
  return {
    updatedSlot: {
      ...slot,
      status: newStatus,
      plat_nomor: cleanPlate,
      sumber_deteksi: sumberDeteksi,
    },
  };
}

export function applyBatchLocally(
  currentSlots: ParkingSlot[],
  currentLogs: ParkingLog[],
  updates: Array<{ kode_slot: string; status: SlotStatus; plat_nomor: string }>,
  tarifPerJam: number,
  sumberDeteksi = "Kamera AI",
  options?: { replaceSlots?: boolean }
): {
  slots: ParkingSlot[];
  logs: ParkingLog[];
  changedCount: number;
} {
  const existingByCode = new Map(currentSlots.map((s) => [s.kode_slot, s]));
  const addedLogs: ParkingLog[] = [];
  let changedCount = 0;

  if (options?.replaceSlots && updates.length > 0) {
    const unifiedZone = currentSlots[0]?.zona || "Zona A (Area Parkir)";
    const total = updates.length;
    const cols = Math.max(1, Math.ceil(total / 2));
    const stepX = 92 / cols;
    const slotW = Number((stepX * 0.86).toFixed(1));

    const nextSlots: ParkingSlot[] = updates.map((incoming, idx) => {
      const existing = existingByCode.get(incoming.kode_slot);
      const isTopRow = idx < cols;
      const colIdx = isTopRow ? idx : idx - cols;
      const defaultRoi: RoiBox = {
        x: Number((4 + colIdx * stepX + stepX * 0.07).toFixed(1)),
        y: isTopRow ? 10 : 59,
        w: slotW,
        h: 31,
      };

      const baseSlot: ParkingSlot = existing
        ? {
            ...existing,
            zona: unifiedZone,
          }
        : {
            id_slot: `SL-${String(idx + 1).padStart(3, "0")}`,
            kode_slot: incoming.kode_slot,
            zona: unifiedZone,
            jenis_kendaraan: "Mobil",
            status: "Kosong",
            plat_nomor: "",
            waktu_masuk: "",
            sumber_deteksi: sumberDeteksi,
            koordinat_roi: JSON.stringify(defaultRoi),
          };

      if (incoming.status !== baseSlot.status) {
        changedCount += 1;
      }

      const { updatedSlot, newLog } = applySlotTransition(
        baseSlot,
        incoming.status,
        incoming.plat_nomor,
        sumberDeteksi,
        tarifPerJam
      );
      if (newLog) addedLogs.push(newLog);
      return updatedSlot;
    });

    const nextLogs = [...addedLogs, ...currentLogs].slice(0, 100);
    return { slots: nextSlots, logs: nextLogs, changedCount };
  }

  const updateMap = new Map(updates.map((u) => [u.kode_slot, u]));
  const hasDirectMatch = currentSlots.some((s) => updateMap.has(s.kode_slot));

  const nextSlots = currentSlots.map((slot, idx) => {
    const incoming = hasDirectMatch ? updateMap.get(slot.kode_slot) : updates[idx];
    if (!incoming) return slot;
    if (incoming.status !== slot.status) changedCount += 1;
    const { updatedSlot, newLog } = applySlotTransition(
      slot,
      incoming.status,
      incoming.plat_nomor,
      sumberDeteksi,
      tarifPerJam
    );
    if (newLog) addedLogs.push(newLog);
    return updatedSlot;
  });

  const nextLogs = [...addedLogs, ...currentLogs].slice(0, 100);
  return { slots: nextSlots, logs: nextLogs, changedCount };
}

/**
 * Membaca response.text() terlebih dahulu sebelum JSON.parse() untuk mencegah
 * error "Unexpected token '<'" apabila Apps Script mengembalikan halaman HTML.
 */
async function parseAppsScriptResponse(
  response: Response
): Promise<ParkingApiResponse> {
  const rawText = await response.text();
  const trimmed = rawText.trim();

  if (trimmed.startsWith("<")) {
    throw new Error(
      "Server Google Apps Script mengembalikan halaman HTML alih-alih JSON. Pastikan Web App telah di-deploy dengan akses 'Anyone' (Siapa saja) dan URL berakhir dengan /exec."
    );
  }

  if (!response.ok) {
    throw new Error(
      `Gagal menghubungi Google Sheets (HTTP ${response.status}).`
    );
  }

  if (!trimmed) {
    throw new Error("Respons dari Google Apps Script kosong.");
  }

  let data: ParkingApiResponse;
  try {
    data = JSON.parse(trimmed) as ParkingApiResponse;
  } catch {
    throw new Error(
      "Respons dari Google Apps Script bukan format JSON yang valid."
    );
  }

  if (data.status && data.status !== "success") {
    throw new Error(
      data.message || "Google Apps Script mengembalikan status gagal."
    );
  }

  return {
    ...data,
    slots: Array.isArray(data.slots) ? data.slots : [],
    logs: Array.isArray(data.logs) ? data.logs : [],
    ringkasan: data.ringkasan || calculateSummary(data.slots || []),
  };
}

export async function testAppsScriptConnection(url: string): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!isValidAppsScriptUrl(url)) {
    return {
      ok: false,
      message:
        "URL harus diawali dengan https://script.google.com/ dan berakhir dengan /exec.",
    };
  }

  try {
    const response = await fetch(url.trim(), { method: "GET" });
    const data = await parseAppsScriptResponse(response);
    return {
      ok: true,
      message: `Koneksi berhasil! Ditemukan ${data.slots.length} slot parkir di Google Sheets.`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : "Gagal terhubung ke Google Apps Script.",
    };
  }
}

export async function fetchParkingData(
  apiUrl: string
): Promise<ParkingApiResponse> {
  const targetUrl = isValidAppsScriptUrl(apiUrl) ? apiUrl.trim() : DEFAULT_API_URL;
  const response = await fetch(targetUrl, {
    method: "GET",
  });
  return parseAppsScriptResponse(response);
}

async function postAppsScript(
  apiUrl: string,
  payload: Record<string, unknown>
): Promise<ParkingApiResponse> {
  const targetUrl = isValidAppsScriptUrl(apiUrl) ? apiUrl.trim() : DEFAULT_API_URL;
  const response = await fetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=utf-8",
    },
    body: JSON.stringify(payload),
  });
  return parseAppsScriptResponse(response);
}

export async function updateSlotAction(
  apiUrl: string,
  params: {
    kode_slot: string;
    status: SlotStatus;
    plat_nomor: string;
    sumber_deteksi: string;
  }
): Promise<ParkingApiResponse> {
  if (isValidAppsScriptUrl(apiUrl || DEFAULT_API_URL)) {
    return postAppsScript(apiUrl, {
      action: "update_slot",
      ...params,
    });
  }

  const demo = loadDemoState();
  const addedLogs: ParkingLog[] = [];
  demo.slots = demo.slots.map((slot) => {
    if (slot.kode_slot !== params.kode_slot) return slot;
    const { updatedSlot, newLog } = applySlotTransition(
      slot,
      params.status,
      params.plat_nomor,
      params.sumber_deteksi,
      demo.tarif_per_jam
    );
    if (newLog) addedLogs.push(newLog);
    return updatedSlot;
  });
  demo.logs = [...addedLogs, ...demo.logs].slice(0, 100);
  saveDemoState(demo);
  return buildDemoResponse(
    demo,
    `Slot ${params.kode_slot} diperbarui menjadi ${params.status}.`
  );
}

export async function batchSyncAiAction(
  apiUrl: string,
  updates: Array<{ kode_slot: string; status: SlotStatus; plat_nomor: string }>,
  currentSlots?: ParkingSlot[],
  options?: { replaceSlots?: boolean }
): Promise<ParkingApiResponse> {
  if (isValidAppsScriptUrl(apiUrl || DEFAULT_API_URL)) {
    try {
      const batchRes = await postAppsScript(apiUrl, {
        action: "batch_sync_ai",
        updates,
        replace_slots: Boolean(options?.replaceSlots),
      });
      if (batchRes.slots.length > 0) {
        return batchRes;
      }
      // Jika Apps Script mengembalikan success tanpa array slots, ambil data terbaru
      return await fetchParkingData(apiUrl);
    } catch (batchErr: unknown) {
      // Fallback ke update_slot per slot yang berubah jika backend belum mendukung batch_sync_ai
      const previousMap = new Map(
        (currentSlots || []).map((s) => [s.kode_slot, s.status])
      );
      const changedUpdates = updates.filter(
        (u) => !previousMap.has(u.kode_slot) || previousMap.get(u.kode_slot) !== u.status
      );

      if (changedUpdates.length === 0) {
        return await fetchParkingData(apiUrl);
      }

      let lastResponse: ParkingApiResponse | null = null;
      for (const item of changedUpdates) {
        lastResponse = await postAppsScript(apiUrl, {
          action: "update_slot",
          kode_slot: item.kode_slot,
          status: item.status,
          plat_nomor: item.plat_nomor,
          sumber_deteksi: "Kamera AI",
        });
      }

      if (lastResponse && lastResponse.slots.length > 0) {
        return lastResponse;
      }

      try {
        return await fetchParkingData(apiUrl);
      } catch {
        throw batchErr;
      }
    }
  }

  const demo = loadDemoState();
  const applied = applyBatchLocally(
    demo.slots,
    demo.logs,
    updates,
    demo.tarif_per_jam,
    "Kamera AI",
    { replaceSlots: options?.replaceSlots }
  );
  demo.slots = applied.slots;
  demo.logs = applied.logs;
  saveDemoState(demo);
  return buildDemoResponse(
    demo,
    `${updates.length} slot hasil deteksi AI disinkronkan (${applied.changedCount} perubahan status).`
  );
}

export async function saveRoiAction(
  apiUrl: string,
  kode_slot: string,
  koordinat_roi: string
): Promise<ParkingApiResponse> {
  if (isValidAppsScriptUrl(apiUrl || DEFAULT_API_URL)) {
    return postAppsScript(apiUrl, {
      action: "save_roi",
      kode_slot,
      koordinat_roi,
    });
  }

  const demo = loadDemoState();
  demo.slots = demo.slots.map((slot) =>
    slot.kode_slot === kode_slot ? { ...slot, koordinat_roi } : slot
  );
  saveDemoState(demo);
  return buildDemoResponse(demo, `Posisi kotak ROI ${kode_slot} berhasil disimpan.`);
}

export async function addSlotAction(
  apiUrl: string,
  params: { kode_slot: string; zona: string; jenis_kendaraan: string }
): Promise<ParkingApiResponse> {
  if (isValidAppsScriptUrl(apiUrl || DEFAULT_API_URL)) {
    return postAppsScript(apiUrl, {
      action: "add_slot",
      ...params,
    });
  }

  const demo = loadDemoState();
  const cleanCode = params.kode_slot.trim().toUpperCase();
  if (demo.slots.some((s) => s.kode_slot.toUpperCase() === cleanCode)) {
    throw new Error(`Kode slot ${cleanCode} sudah terdaftar.`);
  }

  const idx = demo.slots.length;
  const newSlot: ParkingSlot = {
    id_slot: `SL-${String(idx + 1).padStart(3, "0")}`,
    kode_slot: cleanCode,
    zona: params.zona.trim() || "Zona C (Tambahan)",
    jenis_kendaraan: params.jenis_kendaraan || "Mobil",
    status: "Kosong",
    plat_nomor: "",
    waktu_masuk: "",
    sumber_deteksi: "Manual Petugas",
    koordinat_roi: JSON.stringify({
      x: 10 + (idx % 6) * 14,
      y: idx % 2 === 0 ? 15 : 55,
      w: 11,
      h: 28,
    }),
  };

  demo.slots = [...demo.slots, newSlot];
  saveDemoState(demo);
  return buildDemoResponse(demo, `Slot ${cleanCode} berhasil ditambahkan.`);
}

export async function deleteSlotAction(
  apiUrl: string,
  kode_slot: string
): Promise<ParkingApiResponse> {
  if (isValidAppsScriptUrl(apiUrl || DEFAULT_API_URL)) {
    return postAppsScript(apiUrl, {
      action: "delete_slot",
      kode_slot,
    });
  }

  const demo = loadDemoState();
  demo.slots = demo.slots.filter((s) => s.kode_slot !== kode_slot);
  saveDemoState(demo);
  return buildDemoResponse(demo, `Slot ${kode_slot} berhasil dihapus.`);
}

export async function resetAllSlotsAction(
  apiUrl: string
): Promise<ParkingApiResponse> {
  if (isValidAppsScriptUrl(apiUrl || DEFAULT_API_URL)) {
    return postAppsScript(apiUrl, {
      action: "reset_all_slots",
    });
  }

  const demo = loadDemoState();
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const resetLogs: ParkingLog[] = [];

  demo.slots = demo.slots.map((slot) => {
    if (slot.status === "Terisi") {
      const { durasiMenit, biaya } = computeParkingFee(
        slot.waktu_masuk || nowIso,
        nowIso,
        demo.tarif_per_jam
      );
      resetLogs.push({
        id_log: `LOG-RST-${slot.kode_slot}-${Date.now().toString().slice(-4)}`,
        tanggal: today,
        kode_slot: slot.kode_slot,
        zona: slot.zona,
        aksi: "KELUAR",
        plat_nomor: slot.plat_nomor || "RESET",
        waktu_masuk: slot.waktu_masuk || nowIso,
        waktu_keluar: nowIso,
        durasi_menit: durasiMenit,
        estimasi_biaya: biaya,
        sumber_deteksi: "Reset Sesi",
      });
    }
    return {
      ...slot,
      status: "Kosong",
      plat_nomor: "",
      waktu_masuk: "",
      sumber_deteksi: "Reset Sesi",
    };
  });

  demo.logs = [...resetLogs, ...demo.logs].slice(0, 100);
  saveDemoState(demo);
  return buildDemoResponse(demo, "Seluruh slot berhasil direset menjadi Kosong.");
}
