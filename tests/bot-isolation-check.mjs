#!/usr/bin/env node
// Static isolation check for web/src/bots.js (BT-B2-V6):
// Fails if bots.js:
//   1. references `state` as an identifier or `state.` anywhere in code
//   2. imports any rules.js state helper (only pure helpers like canBeat are allowed)
//   3. imports adaptive-bridge or internal-features
import fs from "node:fs";
import path from "node:path";

const target = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(path.dirname(new URL(import.meta.url).pathname), "../web/src/bots.js");

const raw = fs.readFileSync(target, "utf8");

// Strip JS comments and string literals so we check actual code tokens/imports accurately
function stripCommentsAndStrings(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out += " ";
      i++;
      while (i < n && src[i] !== quote) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const violations = [];

// Check imports from raw (with comments stripped)
const noComments = raw
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
  .replace(/\/\/[^\n]*/g, "");

const ALLOWED_RULES_IMPORTS = new Set(["canBeat"]);
const importRe = /import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
for (const m of noComments.matchAll(importRe)) {
  const clause = m[1];
  const mod = m[2];
  if (/adaptive-bridge|internal-features/.test(mod)) {
    violations.push(`Forbidden telemetry/learner import: ${mod}`);
  }
  if (/rules\.js$/.test(mod)) {
    const braceMatch = clause.match(/\{([\s\S]*?)\}/);
    if (!braceMatch) {
      violations.push(`Non-named import from rules.js is forbidden: ${clause.trim()}`);
    } else {
      const names = braceMatch[1]
        .split(",")
        .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
        .filter(Boolean);
      for (const name of names) {
        if (!ALLOWED_RULES_IMPORTS.has(name)) {
          violations.push(`Forbidden rules.js state helper import: ${name}`);
        }
      }
    }
  }
}

// Check for `state` identifier or `state.` in code (comments & strings stripped)
const codeOnly = stripCommentsAndStrings(raw);
const lines = codeOnly.split("\n");
for (let idx = 0; idx < lines.length; idx++) {
  const line = lines[idx];
  if (/\bstate\b/.test(line)) {
    violations.push(`Identifier/reference 'state' on line ${idx + 1}: ${raw.split("\n")[idx].trim()}`);
  }
}

if (violations.length > 0) {
  console.error(`FAIL bot-isolation-check (${target}): ${violations.length} violation(s)`);
  for (const v of violations) console.error("  - " + v);
  process.exit(1);
}

console.log(`PASS bot-isolation-check (${target}): 0 violations (no 'state' refs, no rules.js state helpers, no adaptive-bridge)`);
