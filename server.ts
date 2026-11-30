import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const PARKING_PROMPT = `Kamu adalah sistem Computer Vision presisi tinggi untuk inspeksi area parkir tampak atas (top-down / bird's-eye / aerial view).

ANALISIS GAMBAR INI DARI AWAL SECARA INDEPENDEN:
1. Identifikasi seluruh petak/slot parkir individual yang BENAR-BENAR TERLIHAT berdasarkan garis marka pembatas (putih, kuning, abu-abu, sejajar, serong/diagonal, horizontal, maupun vertikal).
2. Jika ada beberapa baris atau kolom parkir (2 baris, 4 baris, dsb.), periksa SETIAP baris/kolom satu per satu dari kiri ke kanan, atas ke bawah.
3. ATURAN KETAT SLOT PARKIR:
   - Satu kotak slot = SATU petak parkir (lebar 1 kendaraan). JANGAN PERNAH menggabungkan 2 slot menjadi 1 kotak, dan JANGAN memecah 1 slot menjadi 2 kotak.
   - Bounding box slot HARUS menempel tepat pada garis batas petak parkir (tidak melebar ke jalan raya, trotoar, atau panah jalur).
   - Jangan memaksakan jumlah slot tetap (misal 16). Hitung HANYA slot yang terlihat jelas di gambar.
   - Jangan membuat jumlah slot berdasarkan jumlah mobil; slot kosong tanpa mobil tetap dihitung sebagai slot KOSONG.
4. ATURAN KETAT DETEKSI KENDARAAN:
   - Hitung setiap kendaraan unik SATU kali saja.
   - Abaikan bayangan mobil di sebelah petak, garis marka, panah jalan, tambalan/retakan aspal, rumput, dan logo/watermark teks (seperti shutterstock/alamy/Flystock/dll.).
   - Kendaraan yang sedang melintas/parkir liar di jalur jalan tengah DI LUAR petak parkir diberi inside_parking_slot = false dan TIDAK boleh membuat petak kosong menjadi TERISI.
5. KLASIFIKASI STATUS TIAP SLOT:
   - TERISI: Ada kendaraan nyata berada di dalam petak (memiliki bodi, kaca, atap, bayangan di bawah bodi).
   - KOSONG: Hanya permukaan aspal/beton kosong (meski ada noda, bayangan tipis, atau watermark).
   - PERLU_PEMERIKSAAN: Hanya jika sangat buram/tertutup pohon/bayangan ekstrem sehingga statusnya meragukan.
6. Jika gambar bukan foto area parkir atau terlalu buram/rusak untuk dibaca, isi unreadable_reason dan kosongkan slots.
7. Semua koordinat bbox gunakan format [ymin, xmin, ymax, xmax] skala integer 0-1000.

Balas HANYA dalam format JSON sesuai skema.`;

const PARKING_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    total_visible_slots: {
      type: Type.INTEGER,
      description: "Jumlah total petak parkir individual yang terlihat di foto.",
    },
    vehicle_count: {
      type: Type.INTEGER,
      description: "Jumlah seluruh kendaraan unik yang terlihat di foto.",
    },
    occupied_count: {
      type: Type.INTEGER,
      description: "Jumlah petak parkir berstatus TERISI.",
    },
    empty_count: {
      type: Type.INTEGER,
      description: "Jumlah petak parkir berstatus KOSONG.",
    },
    uncertain_count: {
      type: Type.INTEGER,
      description: "Jumlah petak parkir berstatus PERLU_PEMERIKSAAN.",
    },
    unreadable_reason: {
      type: Type.STRING,
      description: "Kosongkan string jika gambar terbaca; isi alasan singkat jika gambar bukan area parkir atau tidak terbaca.",
    },
    slots: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          slot_number: { type: Type.INTEGER },
          status: {
            type: Type.STRING,
            enum: ["TERISI", "KOSONG", "PERLU_PEMERIKSAAN"],
          },
          confidence: { type: Type.NUMBER },
          bbox: {
            type: Type.ARRAY,
            items: { type: Type.NUMBER },
            description: "[ymin, xmin, ymax, xmax] skala 0-1000 tepat di garis batas petak parkir",
          },
        },
        required: ["slot_number", "status", "confidence", "bbox"],
      },
    },
    vehicles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          vehicle_id: { type: Type.INTEGER },
          inside_parking_slot: { type: Type.BOOLEAN },
          confidence: { type: Type.NUMBER },
          bbox: {
            type: Type.ARRAY,
            items: { type: Type.NUMBER },
            description: "[ymin, xmin, ymax, xmax] skala 0-1000 tepat mengelilingi bodi kendaraan",
          },
        },
        required: ["vehicle_id", "inside_parking_slot", "bbox"],
      },
    },
  },
  required: [
    "total_visible_slots",
    "vehicle_count",
    "occupied_count",
    "empty_count",
    "slots",
  ],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "8mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      mode: "gemini-4-hydrogen-with-ondevice-fallback",
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post("/api/scan-parking", async (req, res) => {
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      res.status(503).json({
        ok: false,
        fallback: true,
        error: "GEMINI_API_KEY tidak tersedia di server.",
      });
      return;
    }

    const { imageBase64, mimeType, algorithmMode } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      algorithmMode?: string;
    };

    if (!imageBase64 || typeof imageBase64 !== "string") {
      res.status(400).json({
        ok: false,
        fallback: false,
        error: "Data gambar base64 tidak valid.",
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const modeHint =
        algorithmMode === "roi"
          ? "\nCatatan: Tetap deteksi setiap petak parkir individual dan setiap kendaraan unik beserta koordinat bounding box masing-masing secara presisi."
          : "";

      const candidateModels = [
        { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.MEDIUM },
        { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.LOW },
      ];

      let parsed: Record<string, unknown> | null = null;
      let usedModel = candidateModels[0].model;
      let lastErrorMsg = "Gagal memanggil Gemini Vision.";

      for (const candidate of candidateModels) {
        try {
          const response = await ai.models.generateContent({
            model: candidate.model,
            contents: [
              {
                role: "user",
                parts: [
                  { text: `${PARKING_PROMPT}${modeHint}` },
                  {
                    inlineData: {
                      mimeType: mimeType || "image/jpeg",
                      data: imageBase64,
                    },
                  },
                ],
              },
            ],
            config: {
              thinkingConfig: {
                thinkingLevel: candidate.thinkingLevel,
              },
              responseMimeType: "application/json",
              responseSchema: PARKING_SCHEMA,
            },
          });

          const text = (response.text || "").trim();
          if (!text) {
            lastErrorMsg = `Respons ${candidate.model} kosong.`;
            continue;
          }

          const cleaned = text
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();
          const candidateParsed = JSON.parse(cleaned);
          if (!candidateParsed || !Array.isArray(candidateParsed.slots)) {
            lastErrorMsg = `${candidate.model} tidak mengembalikan struktur slot yang valid.`;
            continue;
          }

          parsed = candidateParsed;
          usedModel = candidate.model;
          break;
        } catch (err: unknown) {
          lastErrorMsg =
            err instanceof Error ? err.message : "Gagal memanggil Gemini Vision.";
        }
      }

      if (!parsed) {
        res.status(503).json({
          ok: false,
          fallback: true,
          error: lastErrorMsg,
        });
        return;
      }

      res.json({
        ok: true,
        model: usedModel,
        data: parsed,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Gagal memanggil Gemini Vision.";
      res.status(503).json({
        ok: false,
        fallback: true,
        error: msg,
      });
    }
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
