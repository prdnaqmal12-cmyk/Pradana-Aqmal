import React, { useEffect, useState } from "react";
import { Car, CheckCircle2, Clock, X } from "lucide-react";
import { ParkingSlot, SlotStatus } from "../types/parking";
import { formatDurationSince, formatTimeShort } from "../constants/parking";

interface SlotActionSheetProps {
  slot: ParkingSlot | null;
  onClose: () => void;
  onSave: (kode_slot: string, status: SlotStatus, plat_nomor: string) => Promise<void>;
  isSaving: boolean;
}

export function SlotActionSheet({
  slot,
  onClose,
  onSave,
  isSaving,
}: SlotActionSheetProps) {
  const [status, setStatus] = useState<SlotStatus>("Kosong");
  const [platNomor, setPlatNomor] = useState("");

  useEffect(() => {
    if (slot) {
      setStatus(slot.status);
      setPlatNomor(slot.plat_nomor || "");
    }
  }, [slot]);

  if (!slot) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(slot.kode_slot, status, status === "Terisi" ? platNomor.trim().toUpperCase() : "");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="slot-sheet-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {slot.zona} · {slot.jenis_kendaraan}
            </p>
            <h2 id="slot-sheet-title" className="text-lg font-bold text-slate-900 font-mono">
              Update Slot {slot.kode_slot}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
            aria-label="Tutup modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {slot.status === "Terisi" && slot.waktu_masuk && (
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
              <span className="flex items-center gap-1.5 font-medium">
                <Clock className="w-4 h-4 text-slate-400" />
                Masuk pukul {formatTimeShort(slot.waktu_masuk)}
              </span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                Durasi {formatDurationSince(slot.waktu_masuk)}
              </span>
            </div>
          )}

          <div>
            <label className="block text-sm font-semibold text-slate-800 mb-2">
              Status Slot Parkir
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setStatus("Kosong")}
                className={`min-h-[52px] px-4 py-3 rounded-xl border-2 font-semibold text-sm flex items-center justify-center gap-2 transition-all ${
                  status === "Kosong"
                    ? "bg-emerald-50 border-emerald-500 text-emerald-700 shadow-xs"
                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Kosong</span>
              </button>
              <button
                type="button"
                onClick={() => setStatus("Terisi")}
                className={`min-h-[52px] px-4 py-3 rounded-xl border-2 font-semibold text-sm flex items-center justify-center gap-2 transition-all ${
                  status === "Terisi"
                    ? "bg-rose-50 border-rose-500 text-rose-700 shadow-xs"
                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                }`}
              >
                <Car className="w-4 h-4" />
                <span>Terisi</span>
              </button>
            </div>
          </div>

          {status === "Terisi" && (
            <div>
              <label
                htmlFor="plat-nomor-input"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                Plat Nomor Kendaraan (Opsional)
              </label>
              <input
                id="plat-nomor-input"
                type="text"
                value={platNomor}
                onChange={(e) => setPlatNomor(e.target.value.toUpperCase())}
                placeholder="Contoh: B 1234 XYZ"
                maxLength={15}
                className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white font-mono text-base font-semibold tracking-wider text-slate-900 placeholder:text-slate-400 placeholder:font-sans placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
              <p className="mt-1.5 text-xs text-slate-500">
                Jika dikosongkan, sistem akan mencatat otomatis sebagai kendaraan terdeteksi.
              </p>
            </div>
          )}

          <div className="flex items-center gap-3 pt-1 pb-safe">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-[1.5] min-h-[48px] px-5 py-2.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {isSaving ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
