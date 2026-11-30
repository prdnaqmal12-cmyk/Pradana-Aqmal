import React, { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Camera, Search, UserCheck } from "lucide-react";
import { ParkingLog } from "../types/parking";
import { formatRupiah, formatTimeShort } from "../constants/parking";

interface HistoryViewProps {
  logs: ParkingLog[];
}

export function HistoryView({ logs }: HistoryViewProps) {
  const [filterAksi, setFilterAksi] = useState<"Semua" | "MASUK" | "KELUAR">("Semua");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      const matchesAksi = filterAksi === "Semua" || log.aksi === filterAksi;
      const matchesSearch =
        !q ||
        log.kode_slot.toLowerCase().includes(q) ||
        log.plat_nomor.toLowerCase().includes(q) ||
        log.zona.toLowerCase().includes(q);
      return matchesAksi && matchesSearch;
    });
  }, [logs, filterAksi, searchQuery]);

  const stats = useMemo(() => {
    const masuk = logs.filter((l) => l.aksi === "MASUK").length;
    const keluar = logs.filter((l) => l.aksi === "KELUAR").length;
    const totalBiaya = logs.reduce((acc, l) => acc + (Number(l.estimasi_biaya) || 0), 0);
    return { masuk, keluar, totalBiaya };
  }, [logs]);

  return (
    <div className="space-y-5">
      {/* Ringkasan Log */}
      <section className="grid grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Kendaraan Masuk</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-blue-600">
            {stats.masuk}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Kendaraan Keluar</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600">
            {stats.keluar}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Estimasi Tarif</p>
          <p className="mt-1 text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 truncate">
            {formatRupiah(stats.totalBiaya)}
          </p>
        </div>
      </section>

      {/* Filter & Pencarian */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-4">
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl w-fit">
          {(["Semua", "MASUK", "KELUAR"] as const).map((tab) => {
            const active = filterAksi === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterAksi(tab)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab}
              </button>
            );
          })}
        </div>

        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari plat nomor atau slot..."
            className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </section>

      {/* Daftar Riwayat */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            Riwayat Keluar-Masuk Kendaraan
          </h2>
          <span className="text-xs font-medium text-slate-500 font-mono tabular-nums">
            {filteredLogs.length} catatan
          </span>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Belum ada riwayat aktivitas kendaraan yang sesuai dengan filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredLogs.map((log) => {
              const isMasuk = log.aksi === "MASUK";
              const isAi = log.sumber_deteksi.toLowerCase().includes("ai");

              return (
                <div
                  key={log.id_log}
                  className="p-4 sm:px-5 hover:bg-slate-50/70 transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="flex items-start sm:items-center gap-3.5">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        isMasuk
                          ? "bg-blue-50 text-blue-700 border-blue-200"
                          : "bg-amber-50 text-amber-700 border-amber-200"
                      }`}
                    >
                      {isMasuk ? (
                        <ArrowDownLeft className="w-5 h-5" />
                      ) : (
                        <ArrowUpRight className="w-5 h-5" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                            isMasuk
                              ? "bg-blue-50 text-blue-700 border-blue-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                        >
                          {log.aksi}
                        </span>
                        <span className="font-mono font-bold text-sm text-slate-900">
                          {log.kode_slot}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono font-semibold text-sm text-slate-800">
                          {log.plat_nomor || "-"}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                        <span>{log.zona}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Masuk {formatTimeShort(log.waktu_masuk)}
                          {log.waktu_keluar ? ` · Keluar ${formatTimeShort(log.waktu_keluar)}` : ""}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 pl-13 sm:pl-0">
                    <div className="text-right">
                      {!isMasuk ? (
                        <p className="font-mono font-bold text-sm text-emerald-700 tabular-nums">
                          {formatRupiah(log.estimasi_biaya || 0)}
                        </p>
                      ) : (
                        <p className="text-xs font-semibold text-blue-700">
                          Sedang Parkir
                        </p>
                      )}
                      {log.durasi_menit > 0 && (
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                          Durasi {log.durasi_menit} menit
                        </p>
                      )}
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                        isAi
                          ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                          : "bg-slate-100 text-slate-700 border-slate-200"
                      }`}
                    >
                      {isAi ? (
                        <Camera className="w-3 h-3" />
                      ) : (
                        <UserCheck className="w-3 h-3" />
                      )}
                      <span>{log.sumber_deteksi}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
