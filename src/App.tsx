import React, { useCallback, useEffect, useState } from "react";
import {
  Camera,
  History,
  LayoutGrid,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  X,
  Info,
} from "lucide-react";
import {
  DEFAULT_TARIF_PER_JAM,
  calculateSummary,
  createInitialDemoLogs,
  createInitialDemoSlots,
  isValidAppsScriptUrl,
} from "./constants/parking";
import {
  addSlotAction,
  applyBatchLocally,
  batchSyncAiAction,
  deleteSlotAction,
  fetchParkingData,
  getSavedApiUrl,
  resetAllSlotsAction,
  saveRoiAction,
  setSavedApiUrl,
  updateSlotAction,
} from "./services/parkingApi";
import {
  NavTab,
  ParkingApiResponse,
  ParkingLog,
  ParkingSlot,
  ParkingSummary,
  SlotStatus,
  ToastMessage,
} from "./types/parking";
import { ParkirKuLogo } from "./components/TopDownCarSvg";
import { HomeView } from "./components/HomeView";
import { CameraScannerView } from "./components/CameraScannerView";
import { HistoryView } from "./components/HistoryView";
import { SettingsView } from "./components/SettingsView";
import { SlotActionSheet } from "./components/SlotActionSheet";
import { ApiSettingsModal } from "./components/ApiSettingsModal";

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "beranda", label: "Beranda & Peta Slot", shortLabel: "Beranda", icon: LayoutGrid },
  { id: "kamera", label: "Kamera AI", shortLabel: "Kamera AI", icon: Camera },
  { id: "riwayat", label: "Riwayat Log", shortLabel: "Riwayat", icon: History },
  { id: "pengaturan", label: "Kelola & Pengaturan", shortLabel: "Pengaturan", icon: SlidersHorizontal },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("beranda");
  const [apiUrl, setApiUrl] = useState<string>(() => getSavedApiUrl());

  const [slots, setSlots] = useState<ParkingSlot[]>(() => createInitialDemoSlots());
  const [logs, setLogs] = useState<ParkingLog[]>(() => createInitialDemoLogs());
  const [summary, setSummary] = useState<ParkingSummary>(() =>
    calculateSummary(createInitialDemoSlots())
  );
  const [tarifPerJam, setTarifPerJam] = useState<number>(DEFAULT_TARIF_PER_JAM);
  const [updatedAt, setUpdatedAt] = useState<string>(new Date().toISOString());

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const [selectedSlot, setSelectedSlot] = useState<ParkingSlot | null>(null);
  const [isSavingSlot, setIsSavingSlot] = useState<boolean>(false);
  const [isApiModalOpen, setIsApiModalOpen] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [activeScanCodes, setActiveScanCodes] = useState<string[] | null>(null);

  const isConnectedSheets = isValidAppsScriptUrl(apiUrl);

  const notify = useCallback(
    (
      type: "success" | "error" | "info",
      text: string,
      options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [
        ...prev.slice(-2),
        {
          id,
          type,
          text,
          actionLabel: options?.actionLabel,
          onAction: options?.onAction,
        },
      ]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, options?.durationMs ?? 4500);
    },
    []
  );

  const applyApiResponse = useCallback(
    (data: ParkingApiResponse, overrideActiveCodes?: string[] | null) => {
      const scopedCodes =
        overrideActiveCodes !== undefined ? overrideActiveCodes : activeScanCodes;

      if (Array.isArray(data.slots) && data.slots.length > 0) {
        if (scopedCodes && scopedCodes.length > 0) {
          const sheetByCode = new Map(data.slots.map((s) => [s.kode_slot, s]));
          setSlots((prev) => {
            const prevByCode = new Map(prev.map((s) => [s.kode_slot, s]));
            const merged = scopedCodes
              .map((code) => sheetByCode.get(code) || prevByCode.get(code))
              .filter((s): s is ParkingSlot => Boolean(s));
            const finalSlots = merged.length > 0 ? merged : data.slots;
            setSummary(calculateSummary(finalSlots));
            return finalSlots;
          });
        } else {
          setSlots(data.slots);
          setSummary(data.ringkasan || calculateSummary(data.slots));
        }
      }
      if (Array.isArray(data.logs) && data.logs.length > 0) {
        setLogs(data.logs);
      }
      if (typeof data.tarif_per_jam === "number") {
        setTarifPerJam(data.tarif_per_jam);
      }
      setUpdatedAt(data.updated_at || new Date().toISOString());
    },
    [activeScanCodes]
  );

  const loadData = useCallback(
    async (targetUrl: string, showSpinner = false, resetScanScope = false) => {
      if (showSpinner) setIsRefreshing(true);
      try {
        const res = await fetchParkingData(targetUrl);
        if (resetScanScope) {
          setActiveScanCodes(null);
          applyApiResponse(res, null);
        } else {
          applyApiResponse(res);
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : "Gagal memuat data parkir.";
        notify("error", msg);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [applyApiResponse, notify]
  );

  useEffect(() => {
    loadData(apiUrl, false);
  }, [apiUrl, loadData]);

  const handleSaveApiUrl = async (newUrl: string) => {
    const normalized = setSavedApiUrl(newUrl);
    setApiUrl(normalized);
    await loadData(normalized, true);
    notify("success", "Terhubung ke Google Sheets dan data berhasil disinkronkan.");
  };

  const handleSaveSlotStatus = async (
    kode_slot: string,
    status: SlotStatus,
    plat_nomor: string
  ) => {
    setIsSavingSlot(true);
    try {
      const res = await updateSlotAction(apiUrl, {
        kode_slot,
        status,
        plat_nomor,
        sumber_deteksi: "Manual Petugas",
      });
      applyApiResponse(res);
      setSelectedSlot(null);
      notify("success", res.message || `Slot ${kode_slot} diperbarui menjadi ${status}.`);
    } catch (err: unknown) {
      notify(
        "error",
        err instanceof Error ? err.message : "Gagal memperbarui status slot."
      );
    } finally {
      setIsSavingSlot(false);
    }
  };

  const handleBatchSync = useCallback(
    async (
      updates: Array<{ kode_slot: string; status: SlotStatus; plat_nomor: string }>,
      options?: { silent?: boolean; localOnly?: boolean; replaceSlots?: boolean }
    ): Promise<{ ok: boolean; message: string }> => {
      // 1. Perbarui state Beranda, Sidebar & Riwayat Log secara instan dengan jumlah slot hasil scan (N slot)
      const previousSlots = slots;
      const shouldReplace = Boolean(options?.replaceSlots && updates.length > 0);
      const nextCodes = shouldReplace ? updates.map((u) => u.kode_slot) : activeScanCodes;

      if (shouldReplace) {
        setActiveScanCodes(nextCodes);
      }

      const localApplied = applyBatchLocally(
        previousSlots,
        logs,
        updates,
        tarifPerJam,
        "Kamera AI",
        { replaceSlots: shouldReplace }
      );
      setSlots(localApplied.slots);
      setSummary(calculateSummary(localApplied.slots));
      setLogs(localApplied.logs);
      setUpdatedAt(new Date().toISOString());

      if (options?.localOnly) {
        return {
          ok: true,
          message: "Beranda & sidebar kapasitas diperbarui.",
        };
      }

      // 2. Kirim pembaruan status ke Google Apps Script (batch_sync_ai / update_slot)
      try {
        const res = await batchSyncAiAction(apiUrl, updates, previousSlots, {
          replaceSlots: shouldReplace,
        });

        // Pertahankan jumlah N slot hasil foto (jangan biarkan sheet 16 baris menimpa jumlah slot terdeteksi)
        if (shouldReplace) {
          setSlots(localApplied.slots);
          setSummary(calculateSummary(localApplied.slots));
          if (Array.isArray(res.logs) && res.logs.length > 0) {
            setLogs(res.logs);
          }
        } else {
          if (Array.isArray(res.slots) && res.slots.length > 0) {
            setSlots(res.slots);
            setSummary(calculateSummary(res.slots));
          }
          if (Array.isArray(res.logs) && res.logs.length > 0) {
            setLogs(res.logs);
          }
        }
        setUpdatedAt(res.updated_at || new Date().toISOString());

        const okMsg =
          res.message || "Hasil deteksi AI berhasil disinkronkan ke Beranda & Google Sheets.";
        if (!options?.silent) {
          notify("success", okMsg);
        }
        return { ok: true, message: okMsg };
      } catch (err: unknown) {
        const errMsg =
          err instanceof Error
            ? err.message
            : "Gagal menyinkronkan ke Google Sheets.";
        if (!options?.silent) {
          notify("error", errMsg);
        }
        return { ok: false, message: errMsg };
      }
    },
    [activeScanCodes, apiUrl, logs, notify, slots, tarifPerJam]
  );

  const handleSaveRoi = async (kode_slot: string, koordinat_roi: string) => {
    try {
      const res = await saveRoiAction(apiUrl, kode_slot, koordinat_roi);
      applyApiResponse(res);
      notify("success", res.message || `Koordinat ROI ${kode_slot} disimpan.`);
    } catch (err: unknown) {
      notify(
        "error",
        err instanceof Error ? err.message : "Gagal menyimpan posisi ROI."
      );
    }
  };

  const handleAddSlot = async (params: {
    kode_slot: string;
    zona: string;
    jenis_kendaraan: string;
  }) => {
    try {
      const res = await addSlotAction(apiUrl, params);
      setActiveScanCodes((prev) =>
        prev ? Array.from(new Set([...prev, params.kode_slot.trim().toUpperCase()])) : null
      );
      applyApiResponse(
        res,
        activeScanCodes
          ? Array.from(new Set([...activeScanCodes, params.kode_slot.trim().toUpperCase()]))
          : null
      );
      notify("success", res.message || `Slot ${params.kode_slot} ditambahkan.`);
    } catch (err: unknown) {
      notify(
        "error",
        err instanceof Error ? err.message : "Gagal menambahkan slot baru."
      );
    }
  };

  const handleDeleteSlot = async (kode_slot: string) => {
    try {
      const res = await deleteSlotAction(apiUrl, kode_slot);
      const nextCodes = activeScanCodes
        ? activeScanCodes.filter((c) => c !== kode_slot)
        : null;
      setActiveScanCodes(nextCodes);
      applyApiResponse(res, nextCodes);
      notify("success", res.message || `Slot ${kode_slot} dihapus.`);
    } catch (err: unknown) {
      notify(
        "error",
        err instanceof Error ? err.message : "Gagal menghapus slot."
      );
    }
  };

  const handleResetAllSlots = async () => {
    try {
      const res = await resetAllSlotsAction(apiUrl);
      applyApiResponse(res);
      notify("success", res.message || "Seluruh slot berhasil direset menjadi Kosong.");
    } catch (err: unknown) {
      notify(
        "error",
        err instanceof Error ? err.message : "Gagal mereset seluruh slot."
      );
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Header Atas Ringkas */}
      <header className="sticky top-0 z-30 h-14 bg-[#0F172A] text-white border-b border-slate-800 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 shrink-0">
          <ParkirKuLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
          <span className="font-display font-bold text-base sm:text-lg tracking-tight whitespace-nowrap">
            ParkirKu AI
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsApiModalOpen(true)}
            className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
              isConnectedSheets
                ? "bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25"
                : "bg-amber-500/15 border-amber-400/30 text-amber-300 hover:bg-amber-500/25"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isConnectedSheets ? "bg-emerald-400" : "bg-amber-400"
              }`}
              aria-hidden="true"
            />
            <span className="whitespace-nowrap sm:hidden">
              {isConnectedSheets ? "Live Sheets" : "Demo"}
            </span>
            <span className="whitespace-nowrap hidden sm:inline">
              {isConnectedSheets ? "Live Google Sheets" : "Mode Demo"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => loadData(apiUrl, true, true)}
            disabled={isRefreshing}
            className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer"
            aria-label="Refresh data parkir"
            title="Refresh data"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setIsApiModalOpen(true)}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Pengaturan API Google Sheets"
            title="Pengaturan API"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 flex">
        {/* Sidebar Kiri untuk Tablet & Desktop */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:shrink-0 bg-white border-r border-slate-200 p-4 justify-between">
          <div className="space-y-6">
            <nav aria-label="Navigasi Utama" className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                      active
                        ? "bg-[#0F172A] text-white shadow-xs"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="w-5 h-5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <p className="text-xs font-semibold text-slate-500">
                Status Kapasitas Saat Ini
              </p>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-[#10B981]">
                  {summary.kosong}
                </span>
                <span className="text-xs font-medium text-slate-600">
                  dari {summary.total_slot} slot kosong
                </span>
              </div>
              <div className="w-full h-2 bg-emerald-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#10B981] transition-all duration-300"
                  style={{
                    width: `${
                      summary.total_slot > 0
                        ? Math.round((summary.kosong / summary.total_slot) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 text-xs text-slate-500">
            <p className="font-semibold text-slate-700">ParkirKu AI</p>
            <p className="mt-0.5">Gemini 2.5 Flash • Fallback Lokal</p>
          </div>
        </aside>

        {/* Konten Utama */}
        <main className="flex-1 min-w-0 pb-24 lg:pb-10">
          <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
            {/* Banner Petunjuk Amber jika belum terhubung ke Google Sheets */}
            {!isConnectedSheets && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <Info className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-amber-900 leading-relaxed">
                    <span className="font-bold">Mode Simulasi Lokal Aktif (16 Slot Contoh).</span>{" "}
                    URL Google Apps Script belum diatur. Anda bisa langsung mencoba semua fitur sekarang, lalu tempel URL Web App Apps Script untuk sinkronisasi otomatis ke Google Sheets.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsApiModalOpen(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer transition-colors"
                >
                  Atur URL Google Sheets
                </button>
              </div>
            )}

            {isLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <>
                {activeTab === "beranda" && (
                  <HomeView
                    slots={slots}
                    summary={summary}
                    tarifPerJam={tarifPerJam}
                    updatedAt={updatedAt}
                    onSelectSlot={(slot) => setSelectedSlot(slot)}
                    onNavigateCamera={() => setActiveTab("kamera")}
                  />
                )}

                {activeTab === "kamera" && (
                  <CameraScannerView
                    slots={slots}
                    isConnectedSheets={isConnectedSheets}
                    onBatchSync={handleBatchSync}
                    onSaveRoi={handleSaveRoi}
                    onNotify={notify}
                  />
                )}

                {activeTab === "riwayat" && <HistoryView logs={logs} />}

                {activeTab === "pengaturan" && (
                  <SettingsView
                    slots={slots}
                    apiUrl={apiUrl}
                    onSaveApiUrl={handleSaveApiUrl}
                    onAddSlot={handleAddSlot}
                    onDeleteSlot={handleDeleteSlot}
                    onResetAllSlots={handleResetAllSlots}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Bottom Navigation Bar untuk Mobile */}
      <nav
        aria-label="Navigasi Bawah Mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-4 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center min-h-[44px] transition-colors cursor-pointer ${
                  active ? "text-indigo-600" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? "stroke-[2.4]" : ""}`} />
                <span className="mt-1 text-[11px] font-semibold tracking-tight whitespace-nowrap">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Bottom Sheet Update Slot */}
      <SlotActionSheet
        slot={selectedSlot}
        onClose={() => setSelectedSlot(null)}
        onSave={handleSaveSlotStatus}
        isSaving={isSavingSlot}
      />

      {/* Modal Pengaturan API Google Sheets */}
      <ApiSettingsModal
        isOpen={isApiModalOpen}
        currentUrl={apiUrl}
        onClose={() => setIsApiModalOpen(false)}
        onSaveUrl={handleSaveApiUrl}
      />

      {/* Notifikasi Toast Ringkas Pojok Kanan Bawah */}
      {toasts.length > 0 && (
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col items-end gap-2 max-w-[320px] w-[calc(100%-2rem)] pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto w-full px-3.5 py-2.5 rounded-xl shadow-lg border text-xs font-medium flex items-start justify-between gap-2.5 ${
                toast.type === "success"
                  ? "bg-emerald-950/95 text-white border-emerald-700"
                  : toast.type === "error"
                  ? "bg-rose-950/95 text-white border-rose-700"
                  : "bg-slate-900/95 text-white border-slate-700"
              }`}
            >
              <div className="flex-1 min-w-0 leading-snug">
                <p>{toast.text}</p>
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                      toast.onAction?.();
                    }}
                    className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    {toast.actionLabel}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="p-1 rounded-lg hover:bg-white/15 shrink-0 cursor-pointer"
                aria-label="Tutup notifikasi"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
