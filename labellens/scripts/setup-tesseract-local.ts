/**
 * setup-tesseract-local.ts
 *
 * Copies tesseract.js worker, WASM cores (SIMD + non-SIMD + LSTM), and eng.traineddata into public/
 * so the offline OCR engine runs with zero CDN fetches.
 *
 * Run: npx tsx scripts/setup-tesseract-local.ts
 */

import { cpSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(ROOT, "..");

const PUBLIC_TESSDATA = join(PROJECT_ROOT, "public", "tessdata");
const PUBLIC_TESSERACT = join(PROJECT_ROOT, "public", "tesseract");

// Ensure target directories exist
mkdirSync(PUBLIC_TESSDATA, { recursive: true });
mkdirSync(PUBLIC_TESSERACT, { recursive: true });

// --- eng.traineddata ---
const trainedDataSrc = join(PROJECT_ROOT, "node_modules", "tesseract.js-data", "4.0.0", "eng.traineddata.gz");
const trainedDataSrcAlt = join(PROJECT_ROOT, "node_modules", "tesseract.js-data", "eng.traineddata.gz");

const possibleTrainedData = [trainedDataSrc, trainedDataSrcAlt];

let foundTrainedData = false;
for (const src of possibleTrainedData) {
  if (existsSync(src)) {
    cpSync(src, join(PUBLIC_TESSDATA, "eng.traineddata.gz"), { force: true });
    console.log(`✅ Copied eng.traineddata.gz from ${src}`);
    foundTrainedData = true;
    break;
  }
}

if (!foundTrainedData && !existsSync(join(PUBLIC_TESSDATA, "eng.traineddata.gz"))) {
  console.log(
    "⚠️  eng.traineddata.gz not found in node_modules.\n" +
      "   Please manually download eng.traineddata from:\n" +
      "   https://github.com/naptha/tessdata/raw/gh-pages/4.0.0/eng.traineddata.gz\n" +
      "   and place it at: public/tessdata/eng.traineddata.gz"
  );
}

// --- tesseract.js worker ---
const workerSrc = join(PROJECT_ROOT, "node_modules", "tesseract.js", "dist", "worker.min.js");
if (existsSync(workerSrc)) {
  cpSync(workerSrc, join(PUBLIC_TESSERACT, "worker.min.js"), { force: true });
  console.log("✅ Copied worker.min.js");
} else {
  console.log("⚠️  worker.min.js not found — will use CDN fallback (not ideal for offline)");
}

// --- tesseract-core WASM (ALL .wasm.js and .wasm variants: SIMD, non-SIMD, LSTM) ---
const coreSources = [
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core-simd.wasm.js"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core-simd.wasm"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core.wasm.js"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core.wasm"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core-simd-lstm.wasm.js"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core-simd-lstm.wasm"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core-lstm.wasm.js"),
  join(PROJECT_ROOT, "node_modules", "tesseract.js-core", "tesseract-core-lstm.wasm"),
];

for (const src of coreSources) {
  if (existsSync(src)) {
    const filename = src.split(/[\\/]/).pop()!;
    cpSync(src, join(PUBLIC_TESSERACT, filename), { force: true });
    console.log(`✅ Copied ${filename}`);
  } else {
    console.warn(`⚠️ Missing core variant: ${src}`);
  }
}

console.log("\n🏁 Tesseract local setup complete.");
console.log("   public/tessdata/   — trained language data");
console.log("   public/tesseract/  — worker + WASM core variants");
