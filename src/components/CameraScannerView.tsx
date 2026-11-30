import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CloudUpload,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Palette,
  RefreshCw,
  ScanLine,
  Shuffle,
  Sparkles,
  SwitchCamera,
  Timer,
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
  detectParkingWithGemini,
  detectSimulationCanvasByColor,
  GeminiBusyNoCacheError,
} from "../services/parkingVision";

type SourceMode = "kamera" | "upload" | "simulasi";

interface NotifyOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface CameraScannerViewProps {
  slots: ParkingSlot[];
  isConnectedSheets: boolean;
  geminiApiKey: string;
  onBatchSync: (
    updates: Array<{ kode_slot: string; status: SlotStatus; plat_nomor: string }>
  ) => Promise<void>;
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
  "#D97706", // Kuning Oranye
  "#0284C7", // Biru Muda
  "#9333EA", // Ungu
  "#EA580C", // Oranye
  "#0D9488", // Tosca
];

const POST_SCAN_COOLDOWN_SEC = 30;

export function CameraScannerView({
  slots,
  isConnectedSheets,
  geminiApiKey,
  onBatchSync,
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

  // Visibility toggle for detected bounding boxes
  const [showBoxes, setShowBoxes] = useState<boolean>(true);
  const [draftRois, setDraftRois] = useState<Record<string, RoiBox>>({});

  // Scan, 429 60s Wait, Cache & 30s Cooldown state
  const [isScanning, setIsScanning] = useState(false);
  const [wait429Sec, setWait429Sec] = useState(0);
  const [scanCooldownSec, setScanCooldownSec] = useState(0);
  const [isResultFromCache, setIsResultFromCache] = useState(false);
  const [busyNotice, setBusyNotice] = useState<string | null>(null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [scanResults, setScanResults] = useState<AiScanResultItem[]>([]);
  const [lastScanTime, setLastScanTime] = useState<string | null>(null);
  const [lastInferenceMs, setLastInferenceMs] = useState<number | null>(null);
  const [lastEngine, setLastEngine] = useState<VisionEngineType>("gemini-vision");

  const uploadedImgRef = useRef<HTMLImageElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const simCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setDraftRois(buildEffectiveRoiMap(slots));
  }, [slots]);

  // Abort ongoing waits if component unmounts
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  // 30-second post-scan cooldown countdown
  useEffect(() => {
    if (scanCooldownSec <= 0) return;
    const timer = setTimeout(() => {
      setScanCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [scanCooldownSec]);

  // Initialize simulation occupancy state once based on current slots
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

  // Manage live camera lifecycle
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

  // Render Simulation Parking Lot Canvas (#2d2d2d asphalt + white 0.6 lines + solid cars)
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
      ctx.lineWidth = 3;
      ctx.strokeRect(sx, sy, sw, sh);

      ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
      ctx.font = "bold 16px monospace";
      ctx.textAlign = "center";
      ctx.fillText(slot.kode_slot, sx + sw / 2, sy + sh - 10);

      const occupied = Boolean(simOccupancyMap[slot.kode_slot]);
      if (occupied) {
        const jitterX = ((idx % 3) - 1) * 0.018;
        const jitterY = (((idx + 1) % 3) - 1) * 0.015;
        const sizeScaleW = 0.72 + (idx % 3) * 0.03;
        const sizeScaleH = 0.74 + ((idx + 1) % 3) * 0.03;

        const cw = sw * sizeScaleW;
        const ch = sh * sizeScaleH;
        const cx = sx + (sw - cw) / 2 + sw * jitterX;
        const cy = sy + (sh - ch) / 2 + sh * jitterY;
        const bodyColor = SIM_CAR_PALETTE[idx % SIM_CAR_PALETTE.length];

        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.roundRect(cx + 3, cy + 5, cw, ch, 12);
        ctx.fill();

        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.roundRect(cx, cy, cw, ch, 12);
        ctx.fill();

        ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = "#18181b";
        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.14, cy + ch * 0.16, cw * 0.72, ch * 0.18, 4);
        ctx.fill();

        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.16, cy + ch * 0.68, cw * 0.68, ch * 0.14, 4);
        ctx.fill();

        ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
        ctx.beginPath();
        ctx.roundRect(cx + cw * 0.16, cy + ch * 0.38, cw * 0.68, ch * 0.25, 5);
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
    setIsResultFromCache(false);
    onNotify("info", "Posisi mobil simulasi diacak. Klik Scan untuk deteksi warna slot.");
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
    setIsResultFromCache(false);
    setBusyNotice(null);
    setShowBoxes(true);

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setUploadedDataUrl(reader.result);
        onNotify("info", `Gambar "${file.name}" siap di viewfinder.`);
      }
    };
    reader.onerror = () => {
      onNotify("error", "Gagal membaca file gambar dari perangkat.");
    };
    reader.readAsDataURL(file);
  };

  const handleScanAi = useCallback(async () => {
    if (isScanning || wait429Sec > 0 || scanCooldownSec > 0) return;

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

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setIsScanning(true);
    setWait429Sec(0);
    setBusyNotice(null);

    try {
      if (sourceMode === "simulasi") {
        const canvas = simCanvasRef.current;
        if (!canvas) {
          throw new Error("Kanvas simulasi belum siap.");
        }
        const res = detectSimulationCanvasByColor({
          canvas,
          fixedSlots: slots,
          draftRois,
        });
        setScanResults(res.daftar_slot);
        setLastScanTime(res.analyzed_at);
        setLastInferenceMs(res.inference_ms);
        setLastEngine(res.engine);
        setIsResultFromCache(false);
        setShowBoxes(true);
        onNotify(
          "success",
          `${res.total_petak_terdeteksi} slot terdeteksi: ${res.jumlah_terisi} Terisi, ${res.jumlah_kosong} Kosong.`
        );
        return;
      }

      if (!mediaElement) return;

      const res = await detectParkingWithGemini({
        mediaElement,
        fixedSlots: slots,
        apiKey: geminiApiKey,
        signal: controller.signal,
        onWaiting429Start: (waitSeconds) => {
          setWait429Sec(waitSeconds);
          setBusyNotice(`API sibuk, mencoba ulang dalam 60s... (${waitSeconds}s)`);
        },
        onWaiting429Tick: (remainingSeconds) => {
          setWait429Sec(remainingSeconds);
          if (remainingSeconds > 0) {
            setBusyNotice(`API sibuk, mencoba ulang dalam 60s... (${remainingSeconds}s)`);
          } else {
            setBusyNotice(null);
          }
        },
      });

      setScanResults(res.daftar_slot);
      setLastScanTime(res.analyzed_at);
      setLastInferenceMs(res.inference_ms);
      setLastEngine(res.engine);
      setIsResultFromCache(Boolean(res.fromCache));
      setBusyNotice(null);
      setShowBoxes(true);

      if (res.isFallbackCache) {
        onNotify("info", "API sedang sibuk. Menampilkan hasil tersimpan terakhir.");
      } else if (res.fromCache) {
        onNotify("info", "Hasil tersimpan (tidak pakai kuota).");
      } else if (res.total_petak_terdeteksi === 0) {
        onNotify(
          "info",
          "Gemini Vision tidak menemukan petak parkir pada gambar ini. Pastikan foto memperlihatkan marka/garis parkir dengan jelas."
        );
      } else {
        onNotify(
          "success",
          `${res.total_petak_terdeteksi} slot terdeteksi di foto: ${res.jumlah_terisi} Terisi, ${res.jumlah_kosong} Kosong.`
        );
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (err instanceof GeminiBusyNoCacheError) {
        // Jangan tampilkan error merah untuk 429 — tampilkan info halus saja
        setBusyNotice(err.message);
        onNotify("info", err.message);
        return;
      }
      const message =
        err instanceof Error ? err.message : "Gagal menjalankan deteksi slot parkir.";
      onNotify("error", message);
    } finally {
      setIsScanning(false);
      setWait429Sec(0);
      // Cooldown 30 detik setelah scan Gemini Vision
      if (sourceMode !== "simulasi") {
        setScanCooldownSec(POST_SCAN_COOLDOWN_SEC);
      }
    }
  }, [
    isScanning,
    wait429Sec,
    scanCooldownSec,
    sourceMode,
    slots,
    draftRois,
    uploadedDataUrl,
    cameraActive,
    geminiApiKey,
    onNotify,
  ]);

  const handleToggleScanResultStatus = (slotNumber: number) => {
    setScanResults((prev) =>
      prev.map((item) =>
        item.slotNumber === slotNumber
          ? { ...item, status: item.status === "Kosong" ? "Terisi" : "Kosong" }
          : item
      )
    );
  };

  const handleSyncToSheets = async () => {
    if (scanResults.length === 0) return;
    setIsSyncing(true);
    try {
      const sortedResults = [...scanResults].sort(
        (a, b) => a.slotNumber - b.slotNumber
      );
      const countToMap = Math.min(sortedResults.length, slots.length);
      const updates = sortedResults.slice(0, countToMap).map((item, idx) => {
        const targetSheetSlot = slots[idx];
        return {
          kode_slot: targetSheetSlot.kode_slot,
          status: item.status,
          plat_nomor:
            item.status === "Terisi"
              ? targetSheetSlot.plat_nomor || "MOBIL-AI"
              : "",
        };
      });
      await onBatchSync(updates);
    } finally {
      setIsSyncing(false);
    }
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

  const scanDisabled = isScanning || wait429Sec > 0 || scanCooldownSec > 0;

  const scanButtonLabel = useMemo(() => {
    if (wait429Sec > 0) {
      return `API sibuk, mencoba ulang dalam 60s... (${wait429Sec}s)`;
    }
    if (isScanning) {
      return sourceMode === "simulasi"
        ? "Mendeteksi Slot Simulasi..."
        : "Menganalisis dengan Gemini Vision...";
    }
    if (scanCooldownSec > 0 && sourceMode !== "simulasi") {
      return `Scan tersedia dalam ${scanCooldownSec}s...`;
    }
    return sourceMode === "simulasi"
      ? "Scan Warna Slot Simulasi"
      : "Scan & Deteksi dengan AI";
  }, [wait429Sec, isScanning, scanCooldownSec, sourceMode]);

  return (
    <div className="space-y-5">
      {/* Status Mesin Deteksi Hybrid + Pilihan Mode Algoritma */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {sourceMode === "simulasi" ? (
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <Palette className="w-4 h-4 text-[#10B981]" />
              <span>Simulasi Kanvas • Deteksi Warna Slot Langsung</span>
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                <Sparkles className="w-4 h-4 text-[#10B981]" />
                <span>Gemini Vision AI Siap • Kompresi 512×512 + Cache</span>
              </span>
              <span
                className={`inline-flex items-center px-2.5 py-1.5 rounded-xl border text-xs font-semibold ${
                  geminiApiKey.trim()
                    ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                    : "bg-indigo-50 border-indigo-200 text-indigo-700"
                }`}
              >
                {geminiApiKey.trim()
                  ? "✅ Menggunakan API Key Pribadi"
                  : "⚡ Menggunakan API Bawaan AI Studio"}
              </span>
            </>
          )}
        </div>

        {sourceMode !== "simulasi" && (
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100"
              role="radiogroup"
              aria-label="Mode Deteksi"
            >
              <button
                type="button"
                onClick={() => setAlgorithmMode("auto")}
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
                Pemetaan Berurutan ke Sheets
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mode Sumber Gambar & Kontrol Viewfinder */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl overflow-x-auto whitespace-nowrap w-full sm:w-auto"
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
            onClick={() => setSourceMode("simulasi")}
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

        {/* Toggle Kotak Deteksi */}
        {scanResults.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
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
          </div>
        )}
      </div>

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

        {/* Container Viewfinder */}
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
                Unggah foto top-down / aerial area parkir. Gambar dikompresi maksimal 512×512px JPEG (60%) dan hasil tersimpan otomatis di cache agar tidak memakan kuota saat scan ulang.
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
            <div className="relative inline-block mx-auto max-w-full rounded-xl overflow-hidden border border-slate-800 bg-slate-950 leading-none select-none">
              {sourceMode === "upload" && uploadedDataUrl && (
                <img
                  ref={uploadedImgRef}
                  src={uploadedDataUrl}
                  alt="Foto area parkir untuk deteksi Gemini Vision"
                  className="block max-w-full max-h-[68vh] w-auto h-auto"
                />
              )}

              {sourceMode === "kamera" && (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`block max-w-full max-h-[68vh] w-auto h-auto ${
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
                    className="block w-full max-w-full h-auto"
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

              {/* Overlay Bounding Box */}
              {showBoxes && scanResults.length > 0 && (
                <div className="absolute inset-0 z-10 pointer-events-none">
                  {scanResults.map((slot) => {
                    const [ymin, xmin, ymax, xmax] = slot.box_2d;
                    const topPct = ymin / 10;
                    const leftPct = xmin / 10;
                    const heightPct = Math.max(2, (ymax - ymin) / 10);
                    const widthPct = Math.max(2, (xmax - xmin) / 10);
                    const isEmpty = slot.status === "Kosong";

                    return (
                      <div
                        key={slot.slotNumber}
                        title={`Slot #${slot.slotNumber} (${slot.kode_slot}) - ${
                          isEmpty ? "KOSONG" : "TERISI"
                        } (${slot.keyakinan}%)`}
                        style={{
                          top: `${topPct}%`,
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        className={`absolute rounded-md border-2 flex items-start justify-start p-0.5 ${
                          isEmpty
                            ? "border-[#10B981] bg-emerald-500/20"
                            : "border-[#EF4444] bg-rose-500/20"
                        }`}
                      >
                        <span
                          className={`px-1 py-0.5 rounded text-[9px] sm:text-[10px] font-mono font-bold leading-none text-white shadow-xs whitespace-nowrap ${
                            isEmpty ? "bg-[#10B981]" : "bg-[#EF4444]"
                          }`}
                        >
                          {slot.slotNumber}·{isEmpty ? "KO" : "TE"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Laser Scan Animation */}
              {isScanning && (
                <div className="absolute inset-0 z-30 pointer-events-none bg-indigo-950/20">
                  <div className="w-full h-1.5 bg-gradient-to-r from-emerald-400/20 via-emerald-400 to-emerald-400/20 shadow-[0_0_20px_4px_rgba(16,185,129,0.7)] animate-scan-laser" />
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-sm text-center px-4 py-2 rounded-xl bg-slate-900/95 text-emerald-300 text-xs font-semibold border border-emerald-500/40 shadow-lg">
                    {wait429Sec > 0
                      ? `API sibuk, mencoba ulang dalam 60s... (${wait429Sec}s)`
                      : sourceMode === "simulasi"
                      ? "Mendeteksi warna slot di kanvas simulasi..."
                      : "Mendeteksi marka & slot parkir dengan Gemini Vision..."}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Status Info Non-Error Saat Menunggu 60s (429) */}
        {busyNotice && (
          <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs sm:text-sm font-semibold text-amber-900">
            <Timer className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{busyNotice}</span>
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
              {isResultFromCache && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold">
                  <Database className="w-3 h-3" />
                  Hasil tersimpan (tidak pakai kuota)
                </span>
              )}
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Label overlay: TE = Terisi (Merah) · KO = Kosong (Hijau)
            </span>
          </div>
        )}

        {/* Tombol Aksi Utama Scan & Sinkronisasi */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={handleScanAi}
            disabled={scanDisabled}
            className="flex-1 min-h-[52px] px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-65 text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            {isScanning || wait429Sec > 0 ? (
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            ) : scanCooldownSec > 0 && sourceMode !== "simulasi" ? (
              <Timer className="w-5 h-5 shrink-0" />
            ) : (
              <ScanLine className="w-5 h-5 shrink-0" />
            )}
            <span>{scanButtonLabel}</span>
          </button>

          {scanResults.length > 0 && (
            <button
              type="button"
              onClick={handleSyncToSheets}
              disabled={isSyncing}
              className="min-h-[52px] px-6 py-3 rounded-xl bg-[#10B981] hover:bg-emerald-600 disabled:opacity-60 text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
            >
              <CloudUpload className="w-5 h-5" />
              <span>
                {isSyncing
                  ? "Menyinkronkan..."
                  : isConnectedSheets
                  ? "Sinkronkan ke Google Sheets"
                  : "Terapkan Hasil ke Peta Slot"}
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
                {isResultFromCache
                  ? "Dari cache lokal"
                  : lastInferenceMs
                  ? `Waktu ${lastInferenceMs}ms`
                  : "Selesai"}
              </p>
            </div>
          </section>

          <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    {lastEngine === "canvas-color"
                      ? "Hasil Deteksi Warna Slot (Kanvas Simulasi)"
                      : "Hasil Deteksi Visual Berbasis Foto (Gemini Vision)"}
                  </h2>
                  {isResultFromCache && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold">
                      Hasil tersimpan (tidak pakai kuota)
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  Urutan slot foto (1, 2, 3...) dipetakan otomatis ke slot Sheets ({slots[0]?.kode_slot || "A-01"}, dst.). Ketuk kartu untuk koreksi manual.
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
                const mappedSheetSlot = slots[idx]?.kode_slot;

                return (
                  <button
                    key={res.slotNumber}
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
                        #{res.slotNumber}
                        {mappedSheetSlot ? ` → ${mappedSheetSlot}` : ""}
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
