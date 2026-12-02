/**
 * setup-offline-ocr-models.ts
 *
 * Downloads and bundles self-hosted PaddleOCR PP-OCRv5 mobile ONNX models
 * and ONNX Runtime Web WASM runtime files into public/ocr-models/ and public/ort/
 * so offline OCR runs with ZERO external CDN/network fetches.
 *
 * Run: npx tsx scripts/setup-offline-ocr-models.ts [--force]
 */

import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(ROOT, "..");

const PUBLIC_MODELS = join(PROJECT_ROOT, "public", "ocr-models");
const PUBLIC_ORT = join(PROJECT_ROOT, "public", "ort");

const FORCE = process.argv.includes("--force");

mkdirSync(PUBLIC_MODELS, { recursive: true });
mkdirSync(PUBLIC_ORT, { recursive: true });

interface RemoteModelAsset {
  filename: string;
  url: string;
  fallbackUrl?: string;
  minBytes: number;
}

const MODEL_ASSETS: RemoteModelAsset[] = [
  {
    filename: "det.onnx",
    url: "https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/main/inference.onnx",
    fallbackUrl: "https://huggingface.co/monkt/paddleocr-onnx/resolve/main/detection/v3/det.onnx",
    minBytes: 1_000_000,
  },
  {
    filename: "rec.onnx",
    url: "https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx/resolve/main/inference.onnx",
    fallbackUrl: "https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/english/rec.onnx",
    minBytes: 1_000_000,
  },
  {
    filename: "dict.txt",
    url: "https://huggingface.co/monkt/paddleocr-onnx/raw/main/languages/english/dict.txt",
    minBytes: 500,
  },
];

async function downloadAsset(asset: RemoteModelAsset): Promise<void> {
  const dest = join(PUBLIC_MODELS, asset.filename);
  if (!FORCE && existsSync(dest) && statSync(dest).size >= asset.minBytes) {
    const sizeMb = (statSync(dest).size / (1024 * 1024)).toFixed(2);
    console.log(`⏭️  Already bundled ${asset.filename} (${sizeMb} MB)`);
    return;
  }

  const urls = asset.fallbackUrl ? [asset.url, asset.fallbackUrl] : [asset.url];
  let lastErr: Error | null = null;

  for (const url of urls) {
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
      console.log(`✅ Saved public/ocr-models/${asset.filename} (${sizeLabel})`);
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
  console.log("🚀 Setting up self-hosted PaddleOCR PP-OCRv5 ONNX & ORT assets...\n");
  for (const asset of MODEL_ASSETS) {
    await downloadAsset(asset);
  }
  console.log("");
  copyOrtAssets();
  console.log("\n🏁 Offline PaddleOCR ONNX setup complete!");
}

main().catch((err) => {
  console.error("❌ setup-offline-ocr-models failed:", err);
  process.exit(1);
});
