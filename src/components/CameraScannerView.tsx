import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  CloudUpload,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Move,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  ScanLine,
  Shuffle,
  Sparkles,
  SwitchCamera,
  Upload,
} from "lucide-react";
import {
  AiScanResultItem,
  DetectionAlgorithmMode,
  ParkingSlot,
  RoiBox,
  SlotStatus,
  VisionEngineType,
} from "../types/parking";
import { buildEffectiveRoiMap, parseRoi } from "../constants/parking";
import {
  detectParkingSmart,
  detectSimulationCanvasByColor,
} from "../services/parkingVision";

type SourceMode = "kamera" | "upload" | "simulasi";

interface NotifyOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface BatchSyncResult {
  ok: boolean;
  message: string;
}

interface CameraScannerViewProps {
  slots: ParkingSlot[];
  isConnectedSheets: boolean;
  onBatchSync: (
    updates: Array<{ kode_slot: string; status: SlotStatus; plat_nomor: string }>,
    options?: { silent?: boolean; localOnly?: boolean; replaceSlots?: boolean }
  ) => Promise<BatchSyncResult>;
  onSaveRoi: (kode_slot: string, koordinat_roi: string) => Promise<void>;
  onNotify: (
    type: "success" | "error" | "info",
    text: string,
    options?: NotifyOptions
  ) => void;
}

const SIM_CAR_PALETTE = [
  "#DC2626", // Merah
  "#2563EB", // Biru
  "#16A34A", // Hijau
  "#F8FAFC", // Putih
  "#111827", // Hitam
  "#CBD5E1", // Silver
  "#D97706", // Kuning Oranye
  "#0D9488", // Tosca
];

export function CameraScannerView({
  slots,
  isConnectedSheets,
  onBatchSync,
  onSaveRoi,
  onNotify,
}: CameraScannerViewProps) {
  const [sourceMode, setSourceMode] = useState<SourceMode>("upload");
  const [algorithmMode, setAlgorithmMode] = useState<DetectionAlgorithmMode>("auto");

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);

  const [uploadedDataUrl, setUploadedDataUrl] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [simOccupancyMap, setSimOccupancyMap] = useState<Record<string, boolean>>({});

  // Toggle kotak deteksi & editor Atur Posisi Kotak (ROI)
  const [showBoxes, setShowBoxes] = useState<boolean>(true);
  const [isEditingRoi, setIsEditingRoi] = useState<boolean>(false);
  const [selectedRoiCode, setSelectedRoiCode] = useState<string | null>(null);
  const [savingRoiCode, setSavingRoiCode] = useState<string | null>(null);
  const [draftRois, setDraftRois] = useState<Record<string, RoiBox>>({});

  // State scan & sinkronisasi otomatis
  const [isScanning, setIsScanning] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "synced" | "error">("idle");
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [scanResults, setScanResults] = useState<AiScanResultItem[]>([]);
  const [lastScanTime, setLastScanTime] = useState<string | null>(null);
  const [lastInferenceMs, setLastInferenceMs] = useState<number | null>(null);
  const [lastEngine, setLastEngine] = useState<VisionEngineType>("gemini-vision");
  const [lastAlgorithmMode, setLastAlgorithmMode] =
    useState<DetectionAlgorithmMode>("auto");
  const [lastFallbackUsed, setLastFallbackUsed] = useState<boolean>(false);

  const uploadedImgRef = useRef<HTMLImageElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const simCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftRois(buildEffectiveRoiMap(slots));
    setSelectedRoiCode((prev) =>
      prev && slots.some((s) => s.kode_slot === prev)
        ? prev
        : slots[0]?.kode_slot || null
    );
  }, [slots]);

  // Inisialisasi status mobil simulasi dari data slot awal
  useEffect(() => {
    setSimOccupancyMap((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const initial: Record<string, boolean> = {};
      slots.forEach((s) => {
        initial[s.kode_slot] = s.status === "Terisi";
      });
      return initial;
    });
  }, [slots]);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const startCameraStream = useCallback(async () => {
    stopCameraStream();
    setCameraError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        "Browser atau perangkat ini tidak mendukung akses kamera langsung. Gunakan mode Upload Foto atau Simulasi."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err: unknown) {
      let msg = "Gagal membuka kamera perangkat.";
      if (err instanceof Error) {
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
          msg =
            "Izin kamera ditolak. Silakan izinkan akses kamera di pengaturan browser Anda, atau gunakan mode Upload Foto / Simulasi.";
        } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
          msg =
            "Kamera tidak ditemukan pada perangkat ini. Silakan beralih ke Upload Foto atau Simulasi.";
        } else {
          msg = `Tidak dapat mengakses kamera: ${err.message}`;
        }
      }
      setCameraError(msg);
    }
  }, [facingMode, stopCameraStream]);

  useEffect(() => {
    if (sourceMode === "kamera") {
      startCameraStream();
    } else {
      stopCameraStream();
    }
    return () => {
      stopCameraStream();
    };
  }, [sourceMode, startCameraStream, stopCameraStream]);

  // Render Kanvas Simulasi
  const drawSimulationCanvas = useCallback(() => {
    const canvas = simCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const effectiveRois =
      Object.keys(draftRois).length === slots.length
        ? draftRois
        : buildEffectiveRoiMap(slots);

    ctx.fillStyle = "#2d2d2d";
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.lineWidth = 3;
    ctx.setLineDash([28, 22]);
    ctx.beginPath();
    ctx.moveTo(24, H * 0.5);
    ctx.lineTo(W - 24, H * 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    slots.forEach((slot, idx) => {
      const roi = effectiveRois[slot.kode_slot] || parseRoi(slot.koordinat_roi);
      const sx = (roi.x / 100) * W;
      const sy = (roi.y / 100) * H;
      const sw = (roi.w / 100) * W;
      const sh = (roi.h / 100) * H;

      ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(sx, sy, sw, sh);

      ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
      ctx.font = "bold 16px monospace";
      ctx.textAlign = "center";
      ctx.fillText(slot.kode_slot, sx + sw / 2, sy + sh - 10);

      const occupied = Boolean(simOccupancyMap[slot.kode_slot]);
      if (occupied) {
        const jitterX = ((idx % 3) - 1) * 0.015;
        const jitterY = (((idx + 1) % 3) - 1) * 0.012;
        const sizeScaleW = 0.68 + (idx % 3) * 0.028;
        const sizeScaleH = 0.72 + ((idx + 1) % 3) * 0.025;

        const cw = sw * sizeScaleW;
        const ch = sh * sizeScaleH;
        const cx = sx + (sw - cw) / 2 + sw * jitterX;
        const cy = sy + (sh - ch) / 2 + sh * jitterY;
        const bodyColor = SIM_CAR_PALETTE[idx % SIM_CAR_PALETTE.length];
        const isLightCar = bodyColor === "#F8FAFC" || bodyColor === "#CBD5E1";
        const isDarkCar = bodyColor === "#111827";
        const facingDown = roi.y < 45;

        // Bayangan lembut di aspal
        ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
        ctx.beginPath();
        ctx.roundRect(cx + 3, cy + 5, cw, ch, 12);
        ctx.fill();

        // 4 roda di samping bodi mobil
        const wheelW = Math.max(4, cw * 0.09);
        const wheelH = Math.max(10, ch * 0.16);
        ctx.fillStyle = "#09090b";
        ctx.beginPath();
        ctx.roundRect(cx - wheelW * 0.45, cy + ch * 0.15, wheelW, wheelH, 2);
        ctx.roundRect(cx + cw - wheelW * 0.55, cy + ch * 0.15, wheelW, wheelH, 2);
        ctx.roundRect(cx - wheelW * 0.45, cy + ch * 0.68, wheelW, wheelH, 2);
        ctx.roundRect(cx + cw - wheelW * 0.55, cy + ch * 0.68, wheelW, wheelH, 2);
        ctx.fill();

        // Spion kiri & kanan
        const mirrorY = facingDown ? cy + ch * 0.62 : cy + ch * 0.31;
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.roundRect(cx - cw * 0.07, mirrorY, cw * 0.08, ch * 0.06, 2);
        ctx.roundRect(cx + cw * 0.99, mirrorY, cw * 0.08, ch * 0.06, 2);
        ctx.fill();

        // Bodi utama mobil
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.roundRect(cx, cy, cw, ch, 12);
        ctx.fill();

        ctx.strokeStyle = isLightCar
          ? "rgba(15, 23, 42, 0.35)"
          : isDarkCar
          ? "rgba(255, 255, 255, 0.6)"
          : "rgba(255, 255, 255, 0.45)";
        ctx.lineWidth = isDarkCar ? 2 : 1.5;
        ctx.stroke();

        // Kaca depan & kaca belakang (orientasi menghadap jalur tengah)
        const frontGlassY = facingDown ? cy + ch * 0.56 : cy + ch * 0.18;
        const rearGlassY = facingDown ? cy + ch * 0.15 : cy + ch * 0.69;

        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.14, frontGlassY, cw * 0.72, ch * 0.19, 5);
        ctx.fill();

        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.16, rearGlassY, cw * 0.68, ch * 0.14, 4);
        ctx.fill();

        // Atap kabin
        ctx.fillStyle = isDarkCar
          ? "rgba(255, 255, 255, 0.24)"
          : isLightCar
          ? "rgba(148, 163, 184, 0.35)"
          : "rgba(255, 255, 255, 0.22)";
        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.17, cy + ch * 0.35, cw * 0.66, ch * 0.22, 5);
        ctx.fill();

        // Lampu depan (kuning/putih hangat) & lampu belakang (merah)
        const headY = facingDown ? cy + ch - 6 : cy + 2;
        const tailY = facingDown ? cy + 2 : cy + ch - 6;

        ctx.fillStyle = "#fef08a";
        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.14, headY, cw * 0.2, 4, 2);
        ctx.roundRect(cx + cw * 0.66, headY, cw * 0.2, 4, 2);
        ctx.fill();

        ctx.fillStyle = "#ef4444";
        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.14, tailY, cw * 0.2, 4, 2);
        ctx.roundRect(cx + cw * 0.66, tailY, cw * 0.2, 4, 2);
        ctx.fill();
      }
    });
  }, [slots, draftRois, simOccupancyMap]);

  useEffect(() => {
    if (sourceMode === "simulasi") {
      drawSimulationCanvas();
    }
  }, [sourceMode, drawSimulationCanvas]);

  const handleRandomizeSimulation = () => {
    const nextMap: Record<string, boolean> = {};
    slots.forEach((slot) => {
      nextMap[slot.kode_slot] = Math.random() > 0.45;
    });
    setSimOccupancyMap(nextMap);
    setScanResults([]);
    setSyncStatus("idle");
    setSyncMessage(null);
    onNotify("info", "Posisi mobil simulasi diacak. Klik Scan untuk deteksi & sinkronisasi.");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onNotify("error", "Harap pilih file gambar (.jpg, .png, atau .webp).");
      return;
    }
    setUploadedFileName(file.name);
    setScanResults([]);
    setLastScanTime(null);
    setLastInferenceMs(null);
    setSyncStatus("idle");
    setSyncMessage(null);
    setShowBoxes(true);
    setIsEditingRoi(false);

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setUploadedDataUrl(reader.result);
        onNotify("info", `Gambar "${file.name}" siap dipindai.`);
      }
    };
    reader.onerror = () => {
      onNotify("error", "Gagal membaca file gambar dari perangkat.");
    };
    reader.readAsDataURL(file);
  };

  /**
   * Menghasilkan pembaruan slot sejumlah tepat N hasil deteksi foto (A-01 s/d A-N)
   * agar Sidebar Kiri, Beranda, Riwayat Log, dan Google Sheets selalu sinkron dengan jumlah slot di foto.
   */
  const buildSlotUpdatesFromResults = useCallback(
    (
      results: AiScanResultItem[],
      engine: VisionEngineType,
      algoMode: DetectionAlgorithmMode
    ): Array<{ kode_slot: string; status: SlotStatus; plat_nomor: string }> => {
      const sorted = [...results].sort((a, b) => a.slotNumber - b.slotNumber);
      if (sorted.length === 0) return [];

      const existingByCode = new Map(slots.map((s) => [s.kode_slot, s]));

      if (engine === "canvas-color" || algoMode === "roi") {
        const resultMap = new Map(sorted.map((r) => [r.kode_slot, r]));
        return slots.map((slot, idx) => {
          const item = resultMap.get(slot.kode_slot) || sorted[idx];
          const status: SlotStatus = item ? item.status : "Kosong";
          return {
            kode_slot: slot.kode_slot,
            status,
            plat_nomor: status === "Terisi" ? slot.plat_nomor || "MOBIL-AI" : "",
          };
        });
      }

      // Gunakan A-01 s/d A-N tepat sejumlah slot terdeteksi di foto (Mode Deteksi Otomatis Bebas)
      return sorted.map((item, idx) => {
        const code = `A-${String(idx + 1).padStart(2, "0")}`;
        const existing = existingByCode.get(code);
        return {
          kode_slot: code,
          status: item.status,
          plat_nomor: item.status === "Terisi" ? existing?.plat_nomor || "MOBIL-AI" : "",
        };
      });
    },
    [slots]
  );

  const runSyncUpdates = useCallback(
    async (
      results: AiScanResultItem[],
      engine: VisionEngineType,
      algoMode: DetectionAlgorithmMode,
      silent = false
    ): Promise<BatchSyncResult> => {
      const updates = buildSlotUpdatesFromResults(results, engine, algoMode);
      if (updates.length === 0) {
        return { ok: false, message: "Belum ada slot parkir terdeteksi untuk disinkronkan." };
      }

      const replaceSlots = engine !== "canvas-color" && algoMode === "auto";
      setIsSyncing(true);
      setSyncStatus("syncing");
      setSyncMessage("Menyinkronkan hasil scan ke Beranda & Google Sheets...");
      try {
        const res = await onBatchSync(updates, { silent, replaceSlots });
        if (res.ok) {
          setSyncStatus("synced");
          setSyncMessage(
            isConnectedSheets
              ? `${updates.length} slot (${updates.filter((u) => u.status === "Kosong").length} Kosong, ${updates.filter((u) => u.status === "Terisi").length} Terisi) disinkronkan ke Beranda & Google Sheets.`
              : `${updates.length} slot diperbarui pada Beranda & Sidebar.`
          );
        } else {
          setSyncStatus("error");
          setSyncMessage(res.message);
        }
        return res;
      } finally {
        setIsSyncing(false);
      }
    },
    [buildSlotUpdatesFromResults, isConnectedSheets, onBatchSync]
  );

  const handleScanAi = useCallback(async () => {
    if (isScanning || isSyncing) return;

    let mediaElement: HTMLImageElement | HTMLVideoElement | null = null;
    if (sourceMode === "upload") {
      const img = uploadedImgRef.current;
      if (!img || !uploadedDataUrl) {
        onNotify("info", "Silakan pilih foto area parkir dari perangkat terlebih dahulu.");
        return;
      }
      if (!img.complete || img.naturalWidth === 0) {
        onNotify("info", "Foto sedang dimuat, tunggu sebentar lalu coba lagi.");
        return;
      }
      mediaElement = img;
    } else if (sourceMode === "kamera") {
      const video = videoRef.current;
      if (!video || !cameraActive || video.videoWidth === 0) {
        onNotify("info", "Kamera belum aktif. Pastikan izin kamera telah diberikan.");
        return;
      }
      mediaElement = video;
    }

    setIsScanning(true);
    setIsEditingRoi(false);
    setSyncStatus("idle");
    setSyncMessage(null);

    try {
      const scanResponse =
        sourceMode === "simulasi"
          ? (() => {
              const canvas = simCanvasRef.current;
              if (!canvas) {
                throw new Error("Kanvas simulasi belum siap.");
              }
              return detectSimulationCanvasByColor({
                canvas,
                fixedSlots: slots,
                draftRois,
                algorithmMode,
              });
            })()
          : await detectParkingSmart({
              mediaElement: mediaElement as HTMLImageElement | HTMLVideoElement,
              algorithmMode,
              fixedSlots: slots,
              draftRois,
            });

      setScanResults(scanResponse.daftar_slot);
      setLastScanTime(scanResponse.analyzed_at);
      setLastInferenceMs(scanResponse.inference_ms);
      setLastEngine(scanResponse.engine);
      setLastAlgorithmMode(algorithmMode);
      setLastFallbackUsed(Boolean(scanResponse.fallbackUsed));
      setShowBoxes(true);
      setIsScanning(false);

      // Sinkronkan langsung hasil scan ke Sidebar, Beranda, Riwayat Log & Google Sheets
      const syncResult = await runSyncUpdates(
        scanResponse.daftar_slot,
        scanResponse.engine,
        algorithmMode,
        true
      );

      if (syncResult.ok) {
        onNotify(
          "success",
          `Terdeteksi ${scanResponse.total_petak_terdeteksi} slot (${scanResponse.jumlah_terisi} Terisi, ${scanResponse.jumlah_kosong} Kosong) • Sidebar, Beranda & Google Sheets diperbarui.`
        );
      } else {
        onNotify(
          "info",
          `Terdeteksi ${scanResponse.total_petak_terdeteksi} slot (${scanResponse.jumlah_terisi} Terisi, ${scanResponse.jumlah_kosong} Kosong). Beranda diperbarui, namun sinkronisasi Google Sheets gagal.`
        );
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal menjalankan pemindaian area parkir.";
      onNotify("error", message);
    } finally {
      setIsScanning(false);
    }
  }, [
    isScanning,
    isSyncing,
    sourceMode,
    uploadedDataUrl,
    cameraActive,
    slots,
    draftRois,
    algorithmMode,
    runSyncUpdates,
    onNotify,
  ]);

  // Klik langsung kotak di foto atau kartu hasil untuk koreksi manual instan + sync ke Sidebar, Beranda & Sheets
  const handleToggleScanResultStatus = useCallback(
    async (slotNumber: number) => {
      if (isScanning) return;
      let toggledLabel = "";
      let nextStatusLabel: SlotStatus = "Kosong";

      const nextResults = scanResults.map((item, idx) => {
        if (item.slotNumber !== slotNumber) return item;
        nextStatusLabel = item.status === "Kosong" ? "Terisi" : "Kosong";
        const mappedCode =
          lastEngine === "canvas-color" || lastAlgorithmMode === "roi"
            ? item.kode_slot
            : `A-${String(idx + 1).padStart(2, "0")}`;
        toggledLabel = `Slot #${item.slotNumber} (${mappedCode})`;
        return {
          ...item,
          kode_slot: mappedCode,
          status: nextStatusLabel,
          catatan: `Koreksi manual (${nextStatusLabel})`,
        };
      });

      setScanResults(nextResults);

      const res = await runSyncUpdates(
        nextResults,
        lastEngine,
        lastAlgorithmMode,
        true
      );
      if (toggledLabel) {
        onNotify(
          res.ok ? "success" : "info",
          `${toggledLabel} diubah menjadi ${nextStatusLabel}${
            res.ok && isConnectedSheets ? " & diperbarui di Sidebar, Beranda, dan Sheets." : "."
          }`
        );
      }
    },
    [
      isConnectedSheets,
      isScanning,
      lastAlgorithmMode,
      lastEngine,
      onNotify,
      runSyncUpdates,
      scanResults,
    ]
  );

  const handleManualResyncToSheets = async () => {
    if (scanResults.length === 0 || isSyncing) return;
    await runSyncUpdates(scanResults, lastEngine, lastAlgorithmMode, false);
  };

  // Editor Atur Posisi Kotak (ROI)
  const handleNudgeRoi = (
    dx: number,
    dy: number,
    dw = 0,
    dh = 0
  ) => {
    if (!selectedRoiCode) return;
    setDraftRois((prev) => {
      const cur = prev[selectedRoiCode] || { x: 5, y: 10, w: 10, h: 30 };
      const nextW = Math.max(4, Math.min(40, Number((cur.w + dw).toFixed(1))));
      const nextH = Math.max(6, Math.min(60, Number((cur.h + dh).toFixed(1))));
      const nextX = Math.max(0, Math.min(100 - nextW, Number((cur.x + dx).toFixed(1))));
      const nextY = Math.max(0, Math.min(100 - nextH, Number((cur.y + dy).toFixed(1))));
      return {
        ...prev,
        [selectedRoiCode]: { x: nextX, y: nextY, w: nextW, h: nextH },
      };
    });
  };

  const handleSaveSelectedRoi = async () => {
    if (!selectedRoiCode || !draftRois[selectedRoiCode]) return;
    setSavingRoiCode(selectedRoiCode);
    try {
      await onSaveRoi(selectedRoiCode, JSON.stringify(draftRois[selectedRoiCode]));
    } finally {
      setSavingRoiCode(null);
    }
  };

  const handleResetRoisDefault = () => {
    const defaults = buildEffectiveRoiMap(
      slots.map((s) => ({ ...s, koordinat_roi: "" }))
    );
    setDraftRois(defaults);
    onNotify("info", "Posisi kotak ROI dikembalikan ke tata letak grid default.");
  };

  const dynamicStats = useMemo(() => {
    const total = scanResults.length;
    const kosong = scanResults.filter((r) => r.status === "Kosong").length;
    const terisi = total - kosong;
    return { total, kosong, terisi };
  }, [scanResults]);

  const hasMediaVisible =
    (sourceMode === "upload" && Boolean(uploadedDataUrl)) ||
    (sourceMode === "kamera" && cameraActive) ||
    sourceMode === "simulasi";

  const scanDisabled = isScanning || isSyncing;

  const scanButtonLabel = useMemo(() => {
    if (isScanning) {
      return sourceMode === "simulasi"
        ? "Mendeteksi Slot Simulasi..."
        : "Memindai Petak & Kendaraan...";
    }
    if (isSyncing) {
      return "Menyinkronkan ke Google Sheets...";
    }
    return sourceMode === "simulasi"
      ? "Scan Warna Slot Simulasi"
      : "Scan & Deteksi dengan AI";
  }, [isScanning, isSyncing, sourceMode]);

  const selectedRoiBox = selectedRoiCode ? draftRois[selectedRoiCode] : null;

  return (
    <div className="space-y-5">
      {/* Status Mesin AI (Gemini 2.5 Flash + Fallback On-Device CV) + Mode Deteksi */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {sourceMode === "simulasi" ? (
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <Palette className="w-4 h-4 text-[#10B981]" />
              <span>
                Simulasi Kanvas •{" "}
                {algorithmMode === "roi"
                  ? "Deteksi Piksel + ROI (IoU)"
                  : "Deteksi Piksel Langsung"}
              </span>
            </span>
          ) : lastFallbackUsed && scanResults.length > 0 ? (
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <Cpu className="w-4 h-4 text-[#10B981]" />
              <span>AI Visi Komputer Aktif • Mode Fallback Offline</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <Sparkles className="w-4 h-4 text-[#10B981]" />
              <span>Gemini 2.5 Flash + Fallback On-Device Aktif</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100"
            role="radiogroup"
            aria-label="Mode Deteksi"
          >
            <button
              type="button"
              onClick={() => {
                setAlgorithmMode("auto");
                setIsEditingRoi(false);
              }}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                algorithmMode === "auto"
                  ? "bg-white text-indigo-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Deteksi Otomatis Bebas
            </button>
            <button
              type="button"
              onClick={() => setAlgorithmMode("roi")}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                algorithmMode === "roi"
                  ? "bg-white text-indigo-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Mode Slot Tetap (ROI)
            </button>
          </div>
        </div>
      </div>

      {/* Mode Sumber Gambar & Kontrol Viewfinder */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div
          className="source-tabs items-center gap-1.5 bg-slate-100 p-1 rounded-xl w-full sm:w-auto"
          role="tablist"
          aria-label="Sumber Gambar Kamera AI"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "upload"}
            onClick={() => setSourceMode("upload")}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              sourceMode === "upload"
                ? "bg-white text-indigo-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Upload className="w-4 h-4 shrink-0" />
            <span>Upload Foto</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "kamera"}
            onClick={() => setSourceMode("kamera")}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              sourceMode === "kamera"
                ? "bg-white text-indigo-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>Kamera Live</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "simulasi"}
            onClick={() => {
              setSourceMode("simulasi");
            }}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              sourceMode === "simulasi"
                ? "bg-white text-indigo-700 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Shuffle className="w-4 h-4 shrink-0" />
            <span>Simulasi</span>
          </button>
        </div>

        {/* Kontrol Toggle Kotak Deteksi & Atur Posisi Kotak */}
        <div className="flex flex-wrap items-center gap-2">
          {hasMediaVisible && algorithmMode === "roi" && (
            <button
              type="button"
              onClick={() => setIsEditingRoi((prev) => !prev)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                isEditingRoi
                  ? "bg-amber-50 border-amber-300 text-amber-800"
                  : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Move className="w-4 h-4" />
              <span>{isEditingRoi ? "Selesai Atur Posisi" : "Atur Posisi Kotak"}</span>
            </button>
          )}

          {scanResults.length > 0 && !isEditingRoi && (
            <button
              type="button"
              onClick={() => setShowBoxes((prev) => !prev)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showBoxes
                  ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                  : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {showBoxes ? (
                <>
                  <EyeOff className="w-4 h-4" />
                  <span>Sembunyikan Kotak Deteksi</span>
                </>
              ) : (
                <>
                  <Eye className="w-4 h-4" />
                  <span>Tampilkan Kotak Deteksi</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Panel Atur Posisi Kotak (ROI) */}
      {isEditingRoi && hasMediaVisible && (
        <div className="bg-amber-50/80 rounded-2xl border border-amber-200 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs sm:text-sm font-bold text-amber-950">
                Mode Atur Posisi Kotak Kamera CCTV (Opsional)
              </p>
              <p className="text-[11px] text-amber-800">
                Sesuaikan posisi kotak acuan kamera CCTV tetap jika diperlukan. Pemindaian otomatis mendeteksi setiap petak individual berdasarkan garis marka putih.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetRoisDefault}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-amber-100/60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Grid</span>
              </button>
              {selectedRoiCode && (
                <button
                  type="button"
                  onClick={handleSaveSelectedRoi}
                  disabled={savingRoiCode === selectedRoiCode}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingRoiCode === selectedRoiCode
                      ? "Menyimpan..."
                      : `Simpan ${selectedRoiCode}`}
                  </span>
                </button>
              )}
            </div>
          </div>

          {selectedRoiCode && selectedRoiBox && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-amber-200/80">
              <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-200 font-mono text-xs font-bold text-amber-950">
                {selectedRoiCode}
              </span>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(-1, 0)}
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-white border border-amber-200 hover:bg-amber-100 flex items-center justify-center cursor-pointer"
                  aria-label="Geser kiri"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(0, -1)}
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-white border border-amber-200 hover:bg-amber-100 flex items-center justify-center cursor-pointer"
                  aria-label="Geser atas"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(0, 1)}
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-white border border-amber-200 hover:bg-amber-100 flex items-center justify-center cursor-pointer"
                  aria-label="Geser bawah"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(1, 0)}
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-white border border-amber-200 hover:bg-amber-100 flex items-center justify-center cursor-pointer"
                  aria-label="Geser kanan"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-900 ml-1">
                <span>Lebar:</span>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(0, 0, -0.8, 0)}
                  className="px-2 py-1 rounded bg-white border border-amber-200 cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(0, 0, 0.8, 0)}
                  className="px-2 py-1 rounded bg-white border border-amber-200 cursor-pointer"
                >
                  +
                </button>
                <span className="ml-1">Tinggi:</span>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(0, 0, 0, -1.2)}
                  className="px-2 py-1 rounded bg-white border border-amber-200 cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeRoi(0, 0, 0, 1.2)}
                  className="px-2 py-1 rounded bg-white border border-amber-200 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Viewfinder Utama */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 shadow-xs space-y-4">
        {sourceMode === "upload" && uploadedDataUrl && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-xs font-medium text-slate-600 truncate max-w-md">
              Foto aktif:{" "}
              <span className="font-semibold text-slate-900">
                {uploadedFileName || "Foto Parkiran"}
              </span>
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Pilih Gambar Lain</span>
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          id="upload-parking-photo"
          type="file"
          accept="image/*"
          onChange={handleFileUpload}
          className="hidden"
        />

        {/* Container Viewfinder: aspect ratio presisi mengikuti gambar tanpa sidebar hitam */}
        <div className="w-full flex justify-center">
          {sourceMode === "upload" && !uploadedDataUrl && (
            <div className="w-full min-h-[280px] rounded-xl bg-slate-950 border border-slate-800 p-8 text-center flex flex-col items-center justify-center">
              <div className="w-14 h-14 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center mb-3">
                <Upload className="w-7 h-7 text-indigo-400" />
              </div>
              <p className="text-sm sm:text-base font-bold text-white">
                Pilih Foto Area Parkir dari Perangkat
              </p>
              <p className="mt-1.5 text-xs text-slate-400 max-w-md leading-relaxed">
                Unggah foto area parkir tampak atas. Sistem menggunakan Gemini 2.5 Flash dengan fallback otomatis On-Device Computer Vision untuk mendeteksi setiap petak parkir secara akurat.
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 min-h-[46px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Pilih Gambar dari Perangkat</span>
              </button>
            </div>
          )}

          {sourceMode === "kamera" && cameraError && (
            <div className="w-full min-h-[280px] rounded-xl bg-slate-950 border border-slate-800 p-8 text-center flex flex-col items-center justify-center text-white">
              <AlertTriangle className="w-10 h-10 text-amber-400 mb-3" />
              <p className="text-sm font-semibold max-w-md leading-relaxed">
                {cameraError}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={startCameraStream}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Coba Buka Kamera Lagi</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode("upload")}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-xs font-semibold cursor-pointer"
                >
                  Upload Foto
                </button>
              </div>
            </div>
          )}

          {hasMediaVisible && (
            <div className="relative inline-block mx-auto max-w-full rounded-xl overflow-hidden border border-slate-200 leading-none select-none">
              {sourceMode === "upload" && uploadedDataUrl && (
                <img
                  ref={uploadedImgRef}
                  src={uploadedDataUrl}
                  alt="Foto area parkir untuk deteksi slot"
                  className="block max-h-[520px] w-auto max-w-full object-contain"
                />
              )}

              {sourceMode === "kamera" && (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`block max-h-[520px] w-auto max-w-full object-contain ${
                      cameraActive ? "block" : "hidden"
                    }`}
                  />
                  {cameraActive && (
                    <button
                      type="button"
                      onClick={() =>
                        setFacingMode((prev) =>
                          prev === "environment" ? "user" : "environment"
                        )
                      }
                      className="absolute top-3 right-3 z-20 min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-xs border border-white/15 cursor-pointer"
                    >
                      <SwitchCamera className="w-4 h-4" />
                      <span>
                        {facingMode === "environment"
                          ? "Kamera Belakang"
                          : "Kamera Depan"}
                      </span>
                    </button>
                  )}
                </>
              )}

              {sourceMode === "simulasi" && (
                <>
                  <canvas
                    ref={simCanvasRef}
                    width={1280}
                    height={720}
                    className="block max-h-[520px] w-auto max-w-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={handleRandomizeSimulation}
                    className="absolute top-3 right-3 z-20 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-900/85 hover:bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-xs border border-white/15 cursor-pointer"
                  >
                    <Shuffle className="w-4 h-4 text-emerald-400" />
                    <span>Acak Mobil</span>
                  </button>
                </>
              )}

              {/* Overlay Editor ROI */}
              {isEditingRoi && (
                <div className="absolute inset-0 z-20 pointer-events-none">
                  {slots.map((slot) => {
                    const roi = draftRois[slot.kode_slot] || parseRoi(slot.koordinat_roi);
                    const isSelected = selectedRoiCode === slot.kode_slot;
                    return (
                      <button
                        key={`edit-${slot.kode_slot}`}
                        type="button"
                        onClick={() => setSelectedRoiCode(slot.kode_slot)}
                        style={{
                          top: `${roi.y}%`,
                          left: `${roi.x}%`,
                          width: `${roi.w}%`,
                          height: `${roi.h}%`,
                        }}
                        className={`pointer-events-auto absolute rounded-[3px] border-2 flex items-start justify-start p-0.5 cursor-pointer transition-colors ${
                          isSelected
                            ? "border-amber-400 bg-amber-400/25 ring-2 ring-white"
                            : "border-white/80 bg-slate-900/25 hover:border-amber-300"
                        }`}
                      >
                        <span
                          className={`px-1 py-[1px] rounded-[2px] text-[8px] sm:text-[9px] font-mono font-bold leading-none ${
                            isSelected
                              ? "bg-amber-500 text-slate-950"
                              : "bg-slate-900/85 text-white"
                          }`}
                        >
                          {slot.kode_slot}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Overlay Bounding Box Hasil Deteksi (Merah = TERISI, Hijau = KOSONG) */}
              {!isEditingRoi && showBoxes && scanResults.length > 0 && (
                <div className="absolute inset-0 z-10 pointer-events-none">
                  {scanResults.map((slot, idx) => {
                    const [ymin, xmin, ymax, xmax] = slot.box_2d;
                    const topPct = ymin / 10;
                    const leftPct = xmin / 10;
                    const heightPct = Math.max(1.5, (ymax - ymin) / 10);
                    const widthPct = Math.max(1.5, (xmax - xmin) / 10);
                    const isEmpty = slot.status === "Kosong";
                    const mappedSheetCode =
                      lastEngine === "canvas-color" || lastAlgorithmMode === "roi"
                        ? slot.kode_slot
                        : `A-${String(idx + 1).padStart(2, "0")}`;

                    return (
                      <button
                        key={`slot-${slot.slotNumber}-${idx}`}
                        type="button"
                        onClick={() => handleToggleScanResultStatus(slot.slotNumber)}
                        title={`Slot ${slot.slotNumber} (${mappedSheetCode}) • Klik untuk ubah ${
                          isEmpty ? "Kosong → Terisi" : "Terisi → Kosong"
                        } (Keyakinan ${slot.keyakinan}%)`}
                        style={{
                          top: `${topPct}%`,
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        className={`pointer-events-auto absolute rounded-[3px] border-[1.5px] sm:border-2 flex items-start justify-start p-0.5 cursor-pointer transition-all hover:ring-2 hover:ring-white/90 active:scale-[0.98] ${
                          isEmpty
                            ? "border-[#10B981] bg-emerald-500/20 hover:bg-emerald-500/35"
                            : "border-[#EF4444] bg-rose-500/20 hover:bg-rose-500/35"
                        }`}
                      >
                        <span
                          className={`px-1 py-[1px] rounded-[2px] text-[8px] sm:text-[9px] font-mono font-bold leading-none text-white shadow-xs whitespace-nowrap ${
                            isEmpty ? "bg-[#10B981]" : "bg-[#EF4444]"
                          }`}
                        >
                          {slot.slotNumber} • {isEmpty ? "KO" : "TE"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Laser Scan Animation */}
              {isScanning && (
                <div className="absolute inset-0 z-30 pointer-events-none bg-indigo-950/20">
                  <div className="w-full h-1.5 bg-gradient-to-r from-emerald-400/20 via-emerald-400 to-emerald-400/20 shadow-[0_0_20px_4px_rgba(16,185,129,0.7)] animate-scan-laser" />
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-sm text-center px-4 py-2 rounded-xl bg-slate-900/95 text-emerald-300 text-xs font-semibold border border-emerald-500/40 shadow-lg">
                    {sourceMode === "simulasi"
                      ? "Mendeteksi warna slot di kanvas simulasi..."
                      : "Mendeteksi setiap petak & marka putih secara presisi..."}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Status Sinkronisasi Otomatis */}
        {syncMessage && (
          <div
            className={`px-4 py-2.5 rounded-xl border flex items-center gap-2 text-xs sm:text-sm font-semibold ${
              syncStatus === "synced"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : syncStatus === "error"
                ? "bg-amber-50 border-amber-200 text-amber-900"
                : "bg-indigo-50 border-indigo-200 text-indigo-900"
            }`}
          >
            {syncStatus === "syncing" ? (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" />
            ) : syncStatus === "synced" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>{syncMessage}</span>
          </div>
        )}

        {/* Statistik Ringkas Tepat di Bawah Gambar */}
        {scanResults.length > 0 && (
          <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-semibold text-slate-800">
            <div className="flex flex-wrap items-center gap-2.5">
              <span>
                {dynamicStats.total} slot terdeteksi di foto:{" "}
                <span className="text-[#EF4444] font-bold">{dynamicStats.terisi} Terisi</span>,{" "}
                <span className="text-[#10B981] font-bold">{dynamicStats.kosong} Kosong</span>
              </span>
              {lastInferenceMs !== null && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-mono">
                  {lastInferenceMs}ms
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              Ketuk kotak langsung di foto untuk koreksi cepat (TE ↔ KO)
            </span>
          </div>
        )}

        {/* Tombol Aksi Utama Scan & Sinkronkan ke Google Sheets */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={handleScanAi}
            disabled={scanDisabled}
            className="flex-1 min-h-[52px] px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-65 text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            {isScanning || isSyncing ? (
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            ) : (
              <ScanLine className="w-5 h-5 shrink-0" />
            )}
            <span>{scanButtonLabel}</span>
          </button>

          {scanResults.length > 0 && (
            <button
              type="button"
              onClick={handleManualResyncToSheets}
              disabled={isSyncing || isScanning}
              className="min-h-[52px] px-6 py-3 rounded-xl bg-[#10B981] hover:bg-emerald-600 disabled:opacity-60 text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
            >
              {isSyncing ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <CloudUpload className="w-5 h-5" />
              )}
              <span>
                {isSyncing
                  ? "Menyinkronkan..."
                  : isConnectedSheets
                  ? "Sinkronkan ke Google Sheets"
                  : "Sinkronkan ke Beranda"}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Kartu Ringkasan Angka Besar + Daftar Slot Terdeteksi */}
      {scanResults.length > 0 && (
        <div className="space-y-4">
          <section
            aria-label="Ringkasan Deteksi AI"
            className="grid grid-cols-3 gap-3 sm:gap-4"
          >
            <div className="bg-white rounded-2xl border border-emerald-200 p-4 sm:p-5 shadow-xs">
              <p className="text-xs sm:text-sm font-semibold text-emerald-700">
                Jumlah Slot Kosong
              </p>
              <p className="mt-1 text-4xl sm:text-5xl font-extrabold font-mono tabular-nums text-[#10B981]">
                {dynamicStats.kosong}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Petak parkir kosong</p>
            </div>

            <div className="bg-white rounded-2xl border border-rose-200 p-4 sm:p-5 shadow-xs">
              <p className="text-xs sm:text-sm font-semibold text-rose-700">
                Terisi
              </p>
              <p className="mt-1 text-4xl sm:text-5xl font-extrabold font-mono tabular-nums text-[#EF4444]">
                {dynamicStats.terisi}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Kendaraan terdeteksi</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
              <p className="text-xs sm:text-sm font-semibold text-slate-600">
                Total Terdeteksi
              </p>
              <p className="mt-1 text-4xl sm:text-5xl font-extrabold font-mono tabular-nums text-slate-900">
                {dynamicStats.total}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                {lastInferenceMs ? `Waktu ${lastInferenceMs}ms` : "Selesai"}
              </p>
            </div>
          </section>

          <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {lastEngine === "canvas-color"
                    ? lastAlgorithmMode === "roi"
                      ? "Hasil Deteksi Kanvas + ROI (IoU)"
                      : "Hasil Deteksi Kanvas Simulasi"
                    : lastEngine === "gemini-vision"
                    ? "Hasil Deteksi Gemini 2.5 Flash"
                    : "Hasil Deteksi On-Device Computer Vision"}
                </h2>
                <p className="text-xs text-slate-500">
                  {lastEngine === "canvas-color" || lastAlgorithmMode === "roi"
                    ? `Seluruh ${scanResults.length} slot ROI (${scanResults[0]?.kode_slot || "A-01"} s/d ${scanResults[scanResults.length - 1]?.kode_slot || "B-08"}) langsung disinkronkan ke Sidebar Kiri, Beranda & Google Sheets.`
                    : `Seluruh ${scanResults.length} slot hasil foto (A-01 s/d A-${String(scanResults.length).padStart(2, "0")}) langsung disinkronkan ke Sidebar Kiri, Beranda & Google Sheets.`}{" "}
                  Ketuk kotak atau kartu untuk koreksi manual.
                  {lastScanTime
                    ? ` · Scan pukul ${new Date(lastScanTime).toLocaleTimeString("id-ID")}`
                    : ""}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-indigo-700 tabular-nums">
                {dynamicStats.kosong} Kosong · {dynamicStats.terisi} Terisi
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4">
              {scanResults.map((res, idx) => {
                const isEmpty = res.status === "Kosong";
                const mappedSheetSlot =
                  lastEngine === "canvas-color" || lastAlgorithmMode === "roi"
                    ? res.kode_slot
                    : `A-${String(idx + 1).padStart(2, "0")}`;

                return (
                  <button
                    key={`${res.slotNumber}-${idx}`}
                    type="button"
                    onClick={() => handleToggleScanResultStatus(res.slotNumber)}
                    className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      isEmpty
                        ? "bg-emerald-50/60 border-emerald-200 hover:bg-emerald-50"
                        : "bg-rose-50/60 border-rose-200 hover:bg-rose-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-sm text-slate-900">
                        Slot {res.slotNumber}
                        <span className="ml-1.5 text-xs font-normal text-slate-500">
                          → {mappedSheetSlot}
                        </span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          isEmpty
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {isEmpty ? "KO · KOSONG" : "TE · TERISI"}
                      </span>
                    </div>

                    {res.catatan && (
                      <p className="mt-1.5 text-xs text-slate-600 line-clamp-2">
                        {res.catatan}
                      </p>
                    )}

                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                      <span>Keyakinan {res.keyakinan}%</span>
                      <span className="inline-flex items-center gap-0.5 text-indigo-600 font-sans font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        Ubah
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
