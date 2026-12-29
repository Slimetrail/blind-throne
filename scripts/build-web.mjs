#!/usr/bin/env node
// Builds flavor-specific static web assets from web/:
//   --flavor internal : includes per-bot adaptive learning + anonymous stats export (for /docs Pages & internal AAB)
//   --flavor store    : omits all learner & stats code completely (for store AAB)
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
function getArg(flag, def = null) {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
}

const flavor = getArg("--flavor", "internal");
const outDir = getArg("--out");
if (!outDir || !["internal", "store"].includes(flavor)) {
  console.error("Usage: node scripts/build-web.mjs --flavor <internal|store> --out <dir>");
  process.exit(1);
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const srcDir = path.join(repoRoot, "web");
const destDir = path.resolve(repoRoot, outDir);

fs.rmSync(destDir, { recursive: true, force: true });
fs.mkdirSync(destDir, { recursive: true });

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

copyDir(srcDir, destDir);

if (flavor === "store") {
  // 1. Remove internal-only module completely
  const internalMod = path.join(destDir, "src", "internal-features.js");
  if (fs.existsSync(internalMod)) fs.unlinkSync(internalMod);

  // 2. Write store compile-time flavor module
  fs.writeFileSync(
    path.join(destDir, "src", "flavor.js"),
    `// Store flavor constants
export const FLAVOR = "store";
export const ADAPTIVE_LEARNING = false;
`
  );

  // 3. Replace adaptive-bridge.js with a minimal store no-op stub (zero learner/stats code)
  fs.writeFileSync(
    path.join(destDir, "src", "adaptive-bridge.js"),
    `// Store build stub: no-op exports.
export const LEARNING_BOUNDS = null;
export function loadBotWeights() { return null; }
export function resetAllBotLearning() {}
export function recordBotChoice() {}
export function updateBotLearningAfterMatch() { return null; }
export function recordAnonymousMatchStats() { return null; }
export function downloadStatsExportJson() { return null; }
`
  );

  // 4. Strip INTERNAL_ONLY HTML block from index.html
  const htmlPath = path.join(destDir, "index.html");
  let html = fs.readFileSync(htmlPath, "utf8");
  html = html.replace(/\s*<!-- INTERNAL_ONLY_START -->[\s\S]*?<!-- INTERNAL_ONLY_END -->\s*/g, "\n");
  fs.writeFileSync(htmlPath, html);

  // 4b. Strip /* INTERNAL_ONLY_START */ ... /* INTERNAL_ONLY_END */ from JS & CSS
  for (const rel of ["src/ui.js", "styles.css"]) {
    const p = path.join(destDir, rel);
    if (fs.existsSync(p)) {
      const txt = fs.readFileSync(p, "utf8").replace(/\s*\/\* INTERNAL_ONLY_START \*\/[\s\S]*?\/\* INTERNAL_ONLY_END \*\/\s*/g, "\n");
      fs.writeFileSync(p, txt);
    }
  }

  // 5. Remove internal-features.js from sw.js CORE_ASSETS if sw.js is present
  const swPath = path.join(destDir, "sw.js");
  if (fs.existsSync(swPath)) {
    let sw = fs.readFileSync(swPath, "utf8");
    sw = sw.replace(/\s*"\.\/src\/internal-features\.js",?\n/g, "\n");
    fs.writeFileSync(swPath, sw);
  }
}

console.log(`Built ${flavor} web bundle -> ${destDir}`);
