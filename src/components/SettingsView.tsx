import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { ParkingSlot } from "../types/parking";
import { DEFAULT_API_URL } from "../constants/parking";
import { testAppsScriptConnection } from "../services/parkingApi";

interface SettingsViewProps {
  slots: ParkingSlot[];
  apiUrl: string;
  geminiApiKey: string;
  onSaveApiUrl: (url: string) => Promise<void>;
  onSaveGeminiApiKey: (key: string) => void;
  onAddSlot: (params: {
    kode_slot: string;
    zona: string;
    jenis_kendaraan: string;
  }) => Promise<void>;
  onDeleteSlot: (kode_slot: string) => Promise<void>;
  onResetAllSlots: () => Promise<void>;
}

export function SettingsView({
  slots,
  apiUrl,
  geminiApiKey,
  onSaveApiUrl,
  onSaveGeminiApiKey,
  onAddSlot,
  onDeleteSlot,
  onResetAllSlots,
}: SettingsViewProps) {
  const [urlInput, setUrlInput] = useState(apiUrl || DEFAULT_API_URL);
  const [geminiKeyInput, setGeminiKeyInput] = useState(geminiApiKey);
  const [showGeminiKey, setShowGeminiKey] = useState(false);

  const [testingUrl, setTestingUrl] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [kodeSlot, setKodeSlot] = useState("");
  const [zona, setZona] = useState("Zona C (Basement)");
  const [jenisKendaraan, setJenisKendaraan] = useState("Mobil");
  const [addingSlot, setAddingSlot] = useState(false);

  const [deletingCode, setDeletingCode] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    setGeminiKeyInput(geminiApiKey);
  }, [geminiApiKey]);

  const handleTestConnection = async () => {
    setTestingUrl(true);
    setTestFeedback(null);
    try {
      const result = await testAppsScriptConnection(urlInput);
      setTestFeedback({
        ok: result.ok,
        text: result.message,
      });
    } finally {
      setTestingUrl(false);
    }
  };

  const handleSaveUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUrl(true);
    try {
      await onSaveApiUrl(urlInput.trim() || DEFAULT_API_URL);
    } finally {
      setSavingUrl(false);
    }
  };

  const handleSaveGeminiKeySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveGeminiApiKey(geminiKeyInput.trim());
  };

  const handleClearGeminiKey = () => {
    setGeminiKeyInput("");
    onSaveGeminiApiKey("");
  };

  const handleAddSlotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kodeSlot.trim()) return;
    setAddingSlot(true);
    try {
      await onAddSlot({
        kode_slot: kodeSlot.trim().toUpperCase(),
        zona: zona.trim() || "Zona A (Depan)",
        jenis_kendaraan: jenisKendaraan,
      });
      setKodeSlot("");
    } finally {
      setAddingSlot(false);
    }
  };

  const handleDelete = async (kode: string) => {
    setDeletingCode(kode);
    try {
      await onDeleteSlot(kode);
    } finally {
      setDeletingCode(null);
    }
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await onResetAllSlots();
      setConfirmResetOpen(false);
    } finally {
      setResetting(false);
    }
  };

  const hasSavedGeminiKey = Boolean(geminiApiKey.trim());

  return (
    <div className="space-y-6">
      {/* Status Otomatis Gemini Vision API */}
      <section className="bg-white rounded-2xl border border-emerald-200 p-5 shadow-xs flex items-center gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
          <Sparkles className="w-5 h-5" />
        </div>
        <div>
          <p className="text-sm font-bold text-slate-900">
            ✅ Gemini Vision API aktif otomatis (ditenagai Google AI Studio)
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Deteksi slot parkir top-down pada mode Upload Foto dan Kamera Live siap digunakan langsung tanpa konfigurasi API Key manual.
          </p>
        </div>
      </section>

      {/* Card Gunakan API Key Sendiri (Opsional) */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Gunakan API Key Sendiri (Opsional)
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Jika API bawaan terkena batas kuota, masukkan API Key pribadi Anda untuk limit lebih tinggi (15 req/menit, gratis).
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border whitespace-nowrap ${
              hasSavedGeminiKey
                ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                : "bg-indigo-50 border-indigo-200 text-indigo-700"
            }`}
          >
            {hasSavedGeminiKey
              ? "✅ Menggunakan API Key Pribadi"
              : "⚡ Menggunakan API Bawaan AI Studio"}
          </span>
        </div>

        <form onSubmit={handleSaveGeminiKeySubmit} className="space-y-3">
          <div>
            <label
              htmlFor="settings-gemini-api-key"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Gemini API Key Pribadi
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="settings-gemini-api-key"
                type={showGeminiKey ? "text" : "password"}
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
                placeholder="Tempel API Key pribadi (AIzaSy...)"
                autoComplete="off"
                className="w-full h-11 pl-10 pr-12 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowGeminiKey((prev) => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label={showGeminiKey ? "Sembunyikan API Key" : "Tampilkan API Key"}
              >
                {showGeminiKey ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              Simpan API Key
            </button>
            {hasSavedGeminiKey && (
              <button
                type="button"
                onClick={handleClearGeminiKey}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-semibold cursor-pointer"
              >
                Hapus
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Pengaturan Koneksi Google Apps Script */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Link2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Koneksi Google Apps Script (Google Sheets)
            </h2>
            <p className="text-xs text-slate-500">
              Tempel URL Web App deployment dari Google Apps Script untuk sinkronisasi otomatis ke spreadsheet Anda.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveUrlSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="settings-api-url"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              URL Web App Google Apps Script
            </label>
            <input
              id="settings-api-url"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://script.google.com/macros/s/AKfycb.../exec"
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {testFeedback && (
            <div
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                testFeedback.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
            >
              {testFeedback.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              <span>{testFeedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testingUrl || savingUrl}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              {testingUrl && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Test Koneksi</span>
            </button>
            <button
              type="submit"
              disabled={savingUrl}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              {savingUrl ? "Menyimpan..." : "Simpan URL & Sinkronkan"}
            </button>
          </div>
        </form>
      </section>

      {/* Form Tambah Slot Baru + Reset Cepat */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Tambah Slot Parkir Baru
            </h2>
            <p className="text-xs text-slate-500">
              Daftarkan slot parkir mobil baru beserta zona dan jenis kendaraannya.
            </p>
          </div>

          <form onSubmit={handleAddSlotSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="new-kode-slot"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Kode Slot
              </label>
              <input
                id="new-kode-slot"
                type="text"
                required
                value={kodeSlot}
                onChange={(e) => setKodeSlot(e.target.value.toUpperCase())}
                placeholder="C-01"
                maxLength={10}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="new-zona"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Nama Zona
              </label>
              <input
                id="new-zona"
                type="text"
                required
                value={zona}
                onChange={(e) => setZona(e.target.value)}
                placeholder="Zona C (Basement)"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="new-jenis"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Jenis Kendaraan
              </label>
              <select
                id="new-jenis"
                value={jenisKendaraan}
                onChange={(e) => setJenisKendaraan(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="Mobil">Mobil</option>
                <option value="VIP / EV">VIP / EV</option>
              </select>
            </div>

            <div className="sm:col-span-3 pt-1">
              <button
                type="submit"
                disabled={addingSlot}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{addingSlot ? "Menambahkan..." : "Tambah Slot"}</span>
              </button>
            </div>
          </form>
        </section>

        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Reset Sesi Parkir
            </h2>
            <p className="mt-1 text-xs text-slate-500 leading-relaxed">
              Kosongkan seluruh slot parkir sekaligus saat pergantian shift atau memulai sesi pemantauan baru.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset Semua Slot Menjadi Kosong</span>
          </button>
        </section>
      </div>

      {/* Daftar Manajemen Slot */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            Daftar Seluruh Slot Terdaftar
          </h2>
          <span className="text-xs font-mono font-semibold text-slate-500 tabular-nums">
            {slots.length} slot
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Kode Slot</th>
                <th className="py-3 px-4">Zona</th>
                <th className="py-3 px-4">Jenis</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {slots.map((slot) => (
                <tr key={slot.kode_slot} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono font-bold text-slate-900">
                    {slot.kode_slot}
                  </td>
                  <td className="py-3 px-4 text-slate-700">{slot.zona}</td>
                  <td className="py-3 px-4 text-slate-600">{slot.jenis_kendaraan}</td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                        slot.status === "Kosong"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                      }`}
                    >
                      {slot.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleDelete(slot.kode_slot)}
                      disabled={deletingCode === slot.kode_slot}
                      className="min-h-[38px] min-w-[38px] px-3 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                      aria-label={`Hapus slot ${slot.kode_slot}`}
                    >
                      <Trash2 className="w-4 h-4" />
                      <span className="hidden sm:inline">
                        {deletingCode === slot.kode_slot ? "Menghapus..." : "Hapus"}
                      </span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dialog Konfirmasi Reset Semua Slot */}
      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Reset Semua Slot Menjadi Kosong?
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Seluruh slot yang sedang berstatus Terisi akan dikosongkan dan dicatat sebagai kendaraan keluar di riwayat log.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                disabled={resetting}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                disabled={resetting}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer"
              >
                {resetting ? "Mereset..." : "Ya, Reset Semua"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
