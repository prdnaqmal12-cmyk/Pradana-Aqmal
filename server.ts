import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_VISION_MODEL = "gemini-4-hydrogen";

interface ScanParkingBody {
  imageBase64?: string;
  mimeType?: string;
}

interface GeminiParkingSlotRaw {
  slot_number: number;
  status: "TERISI" | "KOSONG";
  confidence: number;
  bbox: [number, number, number, number];
}

interface GeminiParkingResponseRaw {
  total_visible_slots: number;
  occupied_count: number;
  empty_count: number;
  slots: GeminiParkingSlotRaw[];
}

function getHttpStatusFromError(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null) {
    const record = err as Record<string, unknown>;
    if (typeof record.status === "number") return record.status;
    if (typeof record.code === "number") return record.code;
  }
  return undefined;
}

function isRetryableError(err: unknown): boolean {
  const status = getHttpStatusFromError(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("resource_exhausted") ||
    msg.includes("timeout")
  );
}

function formatGeminiErrorMessage(err: unknown): { status: number; message: string } {
  const rawMsg = err instanceof Error ? err.message : "Gagal memanggil Gemini Vision API.";
  const lower = rawMsg.toLowerCase();
  const code = getHttpStatusFromError(err);

  if (
    code === 400 ||
    code === 401 ||
    code === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied")
  ) {
    return {
      status: 401,
      message:
        "Gemini API Key di environment server tidak valid atau ditolak. Periksa API key pada panel Settings > Secrets.",
    };
  }

  if (code === 429 || lower.includes("resource_exhausted") || lower.includes("quota")) {
    return {
      status: 429,
      message:
        "Kuota Gemini API terlampaui (429). Coba lagi beberapa saat atau periksa kuota di Settings > Secrets.",
    };
  }

  return {
    status: 502,
    message: `Gagal menganalisis gambar dengan Gemini Vision: ${rawMsg}`,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "15mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", mode: "hybrid-gemini-vision" });
  });

  app.post("/api/scan-parking", async (req, res) => {
    const body = (req.body || {}) as ScanParkingBody;
    const effectiveApiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.API_KEY ||
      ""
    ).trim();

    if (!effectiveApiKey) {
      res.status(500).json({
        status: "error",
        message:
          "GEMINI_API_KEY belum tersedia pada environment server. Silakan periksa panel Settings > Secrets.",
      });
      return;
    }

    if (!body.imageBase64 || typeof body.imageBase64 !== "string") {
      res.status(400).json({
        status: "error",
        message: "Data gambar tidak ditemukan.",
      });
      return;
    }

    const mimeType =
      typeof body.mimeType === "string" && body.mimeType.startsWith("image/")
        ? body.mimeType
        : "image/jpeg";

    const promptText = `Kamu adalah sistem deteksi slot parkir presisi tinggi.
Analisis foto parkir dari sudut atas (top-down/aerial view) ini.

TUGAS:
- Hitung HANYA slot parkir yang BENAR-BENAR TERLIHAT di foto ini (berdasarkan garis pembatas/marka putih yang ada di gambar)
- Jangan asumsikan jumlah slot dari database, gunakan HANYA yang terlihat secara visual
- Untuk setiap slot yang terlihat, tentukan: TERISI (ada kendaraan) atau KOSONG (tidak ada kendaraan, hanya aspal)
- Berikan koordinat bounding box setiap slot dalam format [ymin, xmin, ymax, xmax] dengan skala 0-1000 yang membingkai tepat area petak parkir tersebut
- Urutkan slot secara rapi (baris atas ke bawah, kiri ke kanan) dengan slot_number: 1, 2, 3, ...

Balas dalam JSON:
{
  "total_visible_slots": N,
  "occupied_count": N,
  "empty_count": N,
  "slots": [
    {
      "slot_number": 1,
      "status": "TERISI" atau "KOSONG",
      "confidence": 0.0-1.0,
      "bbox": [ymin, xmin, ymax, xmax]
    }
  ]
}`;

    const ai = new GoogleGenAI({
      apiKey: effectiveApiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const maxAttempts = 3;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: GEMINI_VISION_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: body.imageBase64,
                },
              },
              {
                text: promptText,
              },
            ],
          },
          config: {
            responseMimeType: "application/json",
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                total_visible_slots: { type: Type.INTEGER },
                occupied_count: { type: Type.INTEGER },
                empty_count: { type: Type.INTEGER },
                slots: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      slot_number: { type: Type.INTEGER },
                      status: { type: Type.STRING },
                      confidence: { type: Type.NUMBER },
                      bbox: {
                        type: Type.ARRAY,
                        items: { type: Type.INTEGER },
                      },
                    },
                    required: ["slot_number", "status", "confidence", "bbox"],
                  },
                },
              },
              required: [
                "total_visible_slots",
                "occupied_count",
                "empty_count",
                "slots",
              ],
            },
          },
        });

        const rawText = (response.text ?? "{}").trim();
        const parsed = JSON.parse(rawText) as Partial<GeminiParkingResponseRaw>;
        const slotsList = Array.isArray(parsed.slots) ? parsed.slots : [];
        const occupiedCount = slotsList.filter(
          (s) => String(s.status).toUpperCase() === "TERISI"
        ).length;
        const emptyCount = slotsList.length - occupiedCount;

        res.json({
          status: "success",
          model: GEMINI_VISION_MODEL,
          total_visible_slots: slotsList.length,
          occupied_count: occupiedCount,
          empty_count: emptyCount,
          slots: slotsList,
        });
        return;
      } catch (err: unknown) {
        lastError = err;
        if (attempt < maxAttempts && isRetryableError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 650 * attempt));
          continue;
        }
        break;
      }
    }

    const formatted = formatGeminiErrorMessage(lastError);
    res.status(formatted.status).json({
      status: "error",
      message: formatted.message,
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`ParkirKu AI server berjalan di http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Gagal menjalankan server:", err);
  process.exit(1);
});
