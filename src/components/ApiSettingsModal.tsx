import React, { useEffect, useState } from "react";
import { CheckCircle2, Link2, Loader2, X } from "lucide-react";
import { DEFAULT_API_URL } from "../constants/parking";
import { testAppsScriptConnection } from "../services/parkingApi";

interface ApiSettingsModalProps {
  isOpen: boolean;
  currentUrl: string;
  onClose: () => void;
  onSaveUrl: (newUrl: string) => Promise<void>;
}

export function ApiSettingsModal({
  isOpen,
  currentUrl,
  onClose,
  onSaveUrl,
}: ApiSettingsModalProps) {
  const [urlInput, setUrlInput] = useState(currentUrl);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setUrlInput(currentUrl || DEFAULT_API_URL);
      setTestResult(null);
    }
  }, [isOpen, currentUrl]);

  if (!isOpen) return null;

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testAppsScriptConnection(urlInput);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleaned = urlInput.trim();
      await onSaveUrl(cleaned || DEFAULT_API_URL);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h2 id="api-modal-title" className="text-base font-bold text-slate-900">
                Pengaturan API Google Sheets
              </h2>
              <p className="text-xs text-slate-500">
                Hubungkan Google Apps Script Web App secara real-time
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Tutup pengaturan"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div>
            <label
              htmlFor="apps-script-url"
              className="block text-sm font-semibold text-slate-800 mb-1.5"
            >
              URL Web App Google Apps Script
            </label>
            <input
              id="apps-script-url"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
              URL wajib diawali <span className="font-mono">https://script.google.com/</span>. Jika dikosongkan, aplikasi otomatis memakai URL backend default ParkirKu AI.
            </p>
            <button
              type="button"
              onClick={() => setUrlInput(DEFAULT_API_URL)}
              className="mt-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              Gunakan URL Default
            </button>
          </div>

          {testResult && (
            <div
              className={`px-3.5 py-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                testResult.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
            >
              {testResult.ok && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 pb-safe">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing || saving}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-sm font-semibold flex items-center gap-2 transition-colors"
            >
              {testing && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Test Koneksi</span>
            </button>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
              >
                {saving ? "Menyimpan..." : "Simpan & Sinkronkan"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
