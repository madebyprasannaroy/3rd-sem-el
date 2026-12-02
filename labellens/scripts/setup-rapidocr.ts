/**
 * setup-rapidocr.ts
 *
 * Downloads and bundles official Apache-2.0 RapidOCR PP-OCRv4 ONNX models
 * (ch_PP-OCRv4_det_infer.onnx, ch_ppocr_mobile_v2.0_cls_infer.onnx,
 * en_PP-OCRv4_rec_infer.onnx, en_dict.txt) into public/rapidocr/
 * and ONNX Runtime Web WASM/MJS files into public/ort/
 * so offline OCR runs 100% locally with ZERO network/CDN calls.
 *
 * Run: npx tsx scripts/setup-rapidocr.ts [--force]
 */

import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(ROOT, "..");

const PUBLIC_RAPIDOCR = join(PROJECT_ROOT, "public", "rapidocr");
const PUBLIC_ORT = join(PROJECT_ROOT, "public", "ort");

const FORCE = process.argv.includes("--force");

mkdirSync(PUBLIC_RAPIDOCR, { recursive: true });
mkdirSync(PUBLIC_ORT, { recursive: true });

interface RemoteModelAsset {
  filename: string;
  urls: string[];
  minBytes: number;
}

const MODEL_ASSETS: RemoteModelAsset[] = [
  {
    filename: "ch_PP-OCRv4_det_infer.onnx",
    urls: [
      "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx",
      "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv4/det/ch_PP-OCRv4_det_mobile.onnx",
    ],
    minBytes: 3_000_000,
  },
  {
    filename: "ch_ppocr_mobile_v2.0_cls_infer.onnx",
    urls: [
      "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv1/ch_ppocr_mobile_v2.0_cls_infer.onnx",
      "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv4/cls/ch_ppocr_mobile_v2.0_cls_mobile.onnx",
    ],
    minBytes: 400_000,
  },
  {
    filename: "en_PP-OCRv4_rec_infer.onnx",
    urls: [
      "https://huggingface.co/cycloneboy/en_PP-OCRv4_rec_infer/resolve/main/model.onnx",
      "https://huggingface.co/tobiichioriguchi/en_PP-OCRv4_mobile_rec_onnx/resolve/main/inference.onnx",
      "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv4/rec/en_PP-OCRv4_rec_mobile.onnx",
    ],
    minBytes: 5_000_000,
  },
  {
    filename: "en_dict.txt",
    urls: [
      "https://huggingface.co/cycloneboy/en_PP-OCRv4_rec_infer/raw/main/en_dict.txt",
      "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv4/rec/en_PP-OCRv4_rec_mobile/en_dict.txt",
    ],
    minBytes: 150,
  },
];

async function downloadAsset(asset: RemoteModelAsset): Promise<void> {
  const dest = join(PUBLIC_RAPIDOCR, asset.filename);
  if (!FORCE && existsSync(dest) && statSync(dest).size >= asset.minBytes) {
    const sizeLabel =
      statSync(dest).size >= 1024 * 1024
        ? `${(statSync(dest).size / (1024 * 1024)).toFixed(2)} MB`
        : `${(statSync(dest).size / 1024).toFixed(1)} KB`;
    console.log(`⏭️  Already bundled ${asset.filename} (${sizeLabel})`);
    return;
  }

  let lastErr: Error | null = null;
  for (const url of asset.urls) {
    try {
      console.log(`⬇️  Downloading ${asset.filename} from ${url} ...`);
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < asset.minBytes) {
        throw new Error(`Downloaded ${asset.filename} too small (${buf.length} bytes)`);
      }
      writeFileSync(dest, buf);
      const sizeLabel =
        buf.length >= 1024 * 1024
          ? `${(buf.length / (1024 * 1024)).toFixed(2)} MB`
          : `${(buf.length / 1024).toFixed(1)} KB`;
      console.log(`✅ Saved public/rapidocr/${asset.filename} (${sizeLabel})`);
      return;
    } catch (err) {
      lastErr = err as Error;
      console.warn(`⚠️  Failed downloading from ${url}: ${lastErr.message}`);
    }
  }

  throw new Error(`Could not bundle ${asset.filename}: ${lastErr?.message || "unknown error"}`);
}

function copyOrtAssets(): void {
  const ortDist = join(PROJECT_ROOT, "node_modules", "onnxruntime-web", "dist");
  if (!existsSync(ortDist)) {
    throw new Error(`onnxruntime-web dist folder not found at ${ortDist}. Run npm install first.`);
  }

  const ortFiles = [
    "ort.all.min.mjs",
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.wasm",
    "ort-wasm-simd-threaded.jsep.mjs",
    "ort-wasm-simd-threaded.jsep.wasm",
  ];

  for (const file of ortFiles) {
    const src = join(ortDist, file);
    const dest = join(PUBLIC_ORT, file);
    if (!existsSync(src)) {
      console.warn(`⚠️  Missing ORT runtime asset: ${src}`);
      continue;
    }
    cpSync(src, dest, { force: true });
    const sizeLabel =
      statSync(dest).size >= 1024 * 1024
        ? `${(statSync(dest).size / (1024 * 1024)).toFixed(2)} MB`
        : `${(statSync(dest).size / 1024).toFixed(1)} KB`;
    console.log(`✅ Copied public/ort/${file} (${sizeLabel})`);
  }
}

async function main() {
  console.log("🚀 Setting up self-hosted RapidOCR ONNX (PP-OCRv4) & ORT assets...\n");
  for (const asset of MODEL_ASSETS) {
    await downloadAsset(asset);
  }
  console.log("");
  copyOrtAssets();
  console.log("\n🏁 Offline RapidOCR ONNX setup complete!");
}

main().catch((err) => {
  console.error("❌ setup-rapidocr failed:", err);
  process.exit(1);
});
