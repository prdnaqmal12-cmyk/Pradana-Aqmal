import React, { useMemo, useState } from "react";
import { Search, Camera, ArrowUpRight, Zap } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { ParkingSlot, ParkingSummary } from "../types/parking";
import { formatDurationSince, formatRupiah } from "../constants/parking";
import { TopDownCarSvg } from "./TopDownCarSvg";

interface HomeViewProps {
  slots: ParkingSlot[];
  summary: ParkingSummary;
  tarifPerJam: number;
  updatedAt?: string;
  onSelectSlot: (slot: ParkingSlot) => void;
  onNavigateCamera: () => void;
}

const CAR_COLORS = ["#E11D48", "#334155", "#2563EB", "#475569", "#B91C1C", "#0F766E"];

function getCarColor(kodeSlot: string): string {
  let sum = 0;
  for (let i = 0; i < kodeSlot.length; i++) {
    sum += kodeSlot.charCodeAt(i);
  }
  return CAR_COLORS[sum % CAR_COLORS.length];
}

export function HomeView({
  slots,
  summary,
  tarifPerJam,
  updatedAt,
  onSelectSlot,
  onNavigateCamera,
}: HomeViewProps) {
  const [selectedZone, setSelectedZone] = useState<string>("Semua Zona");
  const [searchQuery, setSearchQuery] = useState("");

  const zones = useMemo(() => {
    const unique = Array.from(new Set(slots.map((s) => s.zona).filter(Boolean)));
    return ["Semua Zona", ...unique];
  }, [slots]);

  const filteredSlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return slots.filter((slot) => {
      const matchesZone =
        selectedZone === "Semua Zona" || slot.zona === selectedZone;
      const matchesSearch =
        !q ||
        slot.kode_slot.toLowerCase().includes(q) ||
        slot.plat_nomor.toLowerCase().includes(q) ||
        slot.zona.toLowerCase().includes(q);
      return matchesZone && matchesSearch;
    });
  }, [slots, selectedZone, searchQuery]);

  const slotsByZone = useMemo(() => {
    const map = new Map<string, ParkingSlot[]>();
    filteredSlots.forEach((slot) => {
      const z = slot.zona || "Zona Umum";
      const list = map.get(z) || [];
      list.push(slot);
      map.set(z, list);
    });
    return Array.from(map.entries());
  }, [filteredSlots]);

  const chartData = useMemo(() => {
    const zoneMap = new Map<string, { zona: string; Kosong: number; Terisi: number }>();
    slots.forEach((slot) => {
      const label = slot.zona.replace(/\s*\(.*?\)\s*/g, "").trim() || slot.zona;
      const current = zoneMap.get(slot.zona) || {
        zona: label,
        Kosong: 0,
        Terisi: 0,
      };
      if (slot.status === "Kosong") current.Kosong += 1;
      else current.Terisi += 1;
      zoneMap.set(slot.zona, current);
    });
    return Array.from(zoneMap.values());
  }, [slots]);

  return (
    <div className="space-y-6">
      {/* Hero KPI Panel */}
      <section
        aria-label="Ringkasan Kapasitas Parkir"
        className="grid grid-cols-1 lg:grid-cols-12 gap-4"
      >
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col justify-between">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-500">
                Slot Parkir Tersedia
              </p>
              <div className="mt-2 flex items-baseline gap-3">
                <span className="text-6xl sm:text-7xl font-extrabold font-mono tabular-nums tracking-tight text-[#10B981]">
                  {summary.kosong}
                </span>
                <span className="text-sm font-semibold text-emerald-700">
                  Slot Kosong
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onNavigateCamera}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Scan AI</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-80" />
            </button>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            Tarif berlaku {formatRupiah(tarifPerJam)}/jam
            {updatedAt
              ? ` · Diperbarui ${new Date(updatedAt).toLocaleTimeString("id-ID", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}`
              : ""}
          </p>
        </div>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col justify-between gap-5">
          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200/80">
              <p className="text-xs font-medium text-rose-700">Terisi</p>
              <p className="mt-1 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#EF4444]">
                {summary.terisi}
              </p>
              <p className="mt-0.5 text-[11px] text-rose-600/80">Mobil parkir</p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs font-medium text-slate-600">Total Kapasitas</p>
              <p className="mt-1 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.total_slot}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">Semua zona</p>
            </div>
            <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200/70">
              <p className="text-xs font-medium text-indigo-700">Okupansi</p>
              <p className="mt-1 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-indigo-700">
                {summary.okupansi_persen}%
              </p>
              <p className="mt-0.5 text-[11px] text-indigo-600/80">
                {summary.okupansi_persen >= 85
                  ? "Hampir penuh"
                  : summary.okupansi_persen >= 50
                  ? "Cukup ramai"
                  : "Leluasa"}
              </p>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 mb-2">
              <span>Tingkat Keterisian Area Parkir</span>
              <span className="font-mono tabular-nums text-slate-900">
                {summary.terisi} / {summary.total_slot} slot ({summary.okupansi_persen}%)
              </span>
            </div>
            <div className="w-full h-3 bg-emerald-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  summary.okupansi_persen >= 85
                    ? "bg-[#EF4444]"
                    : summary.okupansi_persen >= 60
                    ? "bg-amber-500"
                    : "bg-[#10B981]"
                }`}
                style={{ width: `${Math.min(100, summary.okupansi_persen)}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Filter Zona & Pencarian Cepat */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-4">
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 no-scrollbar"
          role="tablist"
          aria-label="Filter Zona Parkir"
        >
          {zones.map((zone) => {
            const active = selectedZone === zone;
            return (
              <button
                key={zone}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedZone(zone)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? "bg-[#0F172A] text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
                }`}
              >
                {zone}
              </button>
            );
          })}
        </div>

        <div className="relative sm:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari kode slot atau plat nomor..."
            className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </section>

      {/* Peta Grid Parkir Interaktif (Visual Top-Down) */}
      <section className="space-y-5" aria-label="Peta Slot Parkir Interaktif">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Peta Slot Parkir Real-Time
            </h2>
            <p className="text-xs text-slate-500">
              Ketuk kotak slot mana saja untuk mengubah status atau mencatat plat nomor secara manual.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-sm bg-emerald-100 border border-dashed border-emerald-500 inline-block" />
              Kosong (Tersedia)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-sm bg-rose-100 border border-rose-400 inline-block" />
              Terisi
            </span>
          </div>
        </div>

        {slotsByZone.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
            <p className="text-sm font-semibold text-slate-700">
              Tidak ada slot parkir yang cocok dengan pencarian "{searchQuery}".
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSelectedZone("Semua Zona");
              }}
              className="mt-3 min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
            >
              Tampilkan Semua Slot
            </button>
          </div>
        ) : (
          slotsByZone.map(([zoneName, zoneSlots]) => {
            const half = Math.ceil(zoneSlots.length / 2);
            const topRow = zoneSlots.slice(0, half);
            const bottomRow = zoneSlots.slice(half);
            const emptyInZone = zoneSlots.filter((s) => s.status === "Kosong").length;

            return (
              <div
                key={zoneName}
                className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="text-base font-bold text-slate-900">
                    {zoneName}
                  </h3>
                  <span className="text-xs font-medium text-slate-500 font-mono tabular-nums">
                    {emptyInZone} kosong · {zoneSlots.length - emptyInZone} terisi
                  </span>
                </div>

                {/* Baris Atas */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {topRow.map((slot) => (
                    <ParkingSlotTile
                      key={slot.kode_slot}
                      slot={slot}
                      onClick={() => onSelectSlot(slot)}
                    />
                  ))}
                </div>

                {/* Marka Jalan Tengah */}
                {bottomRow.length > 0 && (
                  <div className="relative py-3 px-4 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-between overflow-hidden">
                    <span className="text-[11px] font-mono tracking-wider uppercase text-slate-400">
                      Masuk →
                    </span>
                    <div className="flex-1 mx-4 border-t-2 border-dashed border-amber-400/70" />
                    <span className="text-[11px] font-medium text-slate-300 whitespace-nowrap">
                      Jalur Kendaraan
                    </span>
                    <div className="flex-1 mx-4 border-t-2 border-dashed border-amber-400/70" />
                    <span className="text-[11px] font-mono tracking-wider uppercase text-slate-400">
                      → Keluar
                    </span>
                  </div>
                )}

                {/* Baris Bawah */}
                {bottomRow.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {bottomRow.map((slot) => (
                      <ParkingSlotTile
                        key={slot.kode_slot}
                        slot={slot}
                        onClick={() => onSelectSlot(slot)}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Grafik Ringkas Perbandingan per Zona */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Perbandingan Slot Kosong vs Terisi per Zona
            </h2>
            <p className="text-xs text-slate-500">
              Distribusi kapasitas parkir aktif di seluruh zona pemantauan
            </p>
          </div>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="zona"
                tick={{ fill: "#475569", fontSize: 12 }}
                axisLine={{ stroke: "#CBD5E1" }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "#475569", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: "#F1F5F9" }}
                contentStyle={{
                  borderRadius: "12px",
                  border: "1px solid #E2E8F0",
                  boxShadow: "0 4px 12px rgba(15, 23, 42, 0.08)",
                  fontSize: "12px",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
              <Bar
                dataKey="Kosong"
                name="Slot Kosong"
                fill="#10B981"
                radius={[6, 6, 0, 0]}
                maxBarSize={48}
              />
              <Bar
                dataKey="Terisi"
                name="Slot Terisi"
                fill="#EF4444"
                radius={[6, 6, 0, 0]}
                maxBarSize={48}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}

function ParkingSlotTile({
  slot,
  onClick,
}: {
  slot: ParkingSlot;
  onClick: () => void;
}) {
  const isEmpty = slot.status === "Kosong";
  const isVipOrEv = slot.jenis_kendaraan.toLowerCase().includes("vip") || slot.jenis_kendaraan.toLowerCase().includes("ev");

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative min-h-[132px] p-3 rounded-xl text-left flex flex-col justify-between transition-all cursor-pointer active:scale-[0.98] ${
        isEmpty
          ? "bg-emerald-50/80 hover:bg-emerald-100/80 border-2 border-dashed border-emerald-400 text-emerald-800"
          : "bg-rose-50/85 hover:bg-rose-100/80 border border-rose-200 text-rose-800"
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="font-mono font-bold text-base tracking-tight">
          {slot.kode_slot}
        </span>
        {isVipOrEv && (
          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-indigo-700">
            <Zap className="w-3 h-3" />
            {slot.jenis_kendaraan}
          </span>
        )}
      </div>

      {isEmpty ? (
        <div className="my-auto py-3 text-center">
          <p className="text-xs font-extrabold tracking-wider text-emerald-700">
            TERSEDIA
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-600/80">
            Ketuk untuk isi
          </p>
        </div>
      ) : (
        <div className="my-1 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="font-mono font-bold text-xs text-slate-900 truncate">
              {slot.plat_nomor || "TERISI"}
            </p>
            <p className="mt-1 text-[11px] font-medium text-rose-700 font-mono tabular-nums">
              {slot.waktu_masuk ? `Durasi ${formatDurationSince(slot.waktu_masuk)}` : "Terisi"}
            </p>
            <p className="mt-0.5 text-[10px] text-slate-500 truncate">
              {slot.sumber_deteksi}
            </p>
          </div>
          <TopDownCarSvg
            color={getCarColor(slot.kode_slot)}
            className="w-9 h-14 shrink-0 transition-transform group-hover:scale-105"
          />
        </div>
      )}
    </button>
  );
}
