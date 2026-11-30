export type SlotStatus = "Kosong" | "Terisi";

export interface RoiBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ParkingSlot {
  id_slot: string;
  kode_slot: string;
  zona: string;
  jenis_kendaraan: string;
  status: SlotStatus;
  plat_nomor: string;
  waktu_masuk: string;
  sumber_deteksi: string;
  koordinat_roi: string;
}

export interface ParkingLog {
  id_log: string;
  tanggal: string;
  kode_slot: string;
  zona: string;
  aksi: "MASUK" | "KELUAR" | string;
  plat_nomor: string;
  waktu_masuk: string;
  waktu_keluar: string;
  durasi_menit: number;
  estimasi_biaya: number;
  sumber_deteksi: string;
}

export interface ParkingSummary {
  total_slot: number;
  kosong: number;
  terisi: number;
  okupansi_persen: number;
}

export interface ParkingApiResponse {
  status: string;
  message?: string;
  updated_at?: string;
  tarif_per_jam?: number;
  ringkasan: ParkingSummary;
  slots: ParkingSlot[];
  logs: ParkingLog[];
}

export type DetectionAlgorithmMode = "auto" | "roi";

export type VisionEngineType = "gemini-vision" | "canvas-vision" | "canvas-color";

export type AiScanStatus = SlotStatus | "Perlu Pemeriksaan";

export interface AiScanResultItem {
  slotNumber: number;
  kode_slot: string;
  status: AiScanStatus;
  keyakinan: number;
  vehicleLabel?: string;
  box_2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] skala 0-1000
  catatan?: string;
}

export interface VisionScanResponse {
  status: "success" | "unreadable";
  engine: VisionEngineType;
  modelLabel: string;
  fallbackUsed?: boolean;
  inference_ms: number;
  analyzed_at: string;
  total_petak_terdeteksi: number;
  jumlah_kendaraan?: number;
  jumlah_kosong: number;
  jumlah_terisi: number;
  jumlah_perlu_pemeriksaan?: number;
  warningMessage?: string;
  daftar_slot: AiScanResultItem[];
}

export type NavTab = "beranda" | "kamera" | "riwayat" | "pengaturan";

export interface ToastMessage {
  id: string;
  type: "success" | "error" | "info";
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}
