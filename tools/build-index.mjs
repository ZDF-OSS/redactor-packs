#!/usr/bin/env node
// Builds index.json: one entry per pack with a content hash over every file in
// the pack directory, in canonical (sorted-key, no-whitespace) JSON.
//
// The `signature` field is deliberately present and null. Nothing is signed yet
// — but the canonical form and the hash tree are fixed now, so signing later is
// an added field, not a format break.

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packsDir = join(root, "packs");

/** Deterministic JSON: keys sorted at every level, no insignificant whitespace. */
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(abs));
    else out.push(abs);
  }
  return out;
}

function hashPack(packDir) {
  const h = createHash("sha256");
  for (const file of walk(packDir)) {
    h.update(relative(packDir, file).replaceAll("\\", "/"));
    h.update("\0");
    h.update(readFileSync(file));
    h.update("\0");
  }
  return "sha256:" + h.digest("hex");
}

const entries = readdirSync(packsDir)
  .filter((d) => statSync(join(packsDir, d)).isDirectory() && !d.startsWith("_"))
  .sort()
  .map((d) => {
    const m = JSON.parse(readFileSync(join(packsDir, d, "pack.json"), "utf8"));
    return {
      id: m.id,
      version: m.version,
      name: m.name,
      description: m.description,
      // Carried into the index so a browser can group by purpose without
      // fetching every manifest.
      category: m.category,
      capabilities: m.capabilities,
      locales: m.locales ?? ["en"],
      authors: m.authors ?? [],
      path: `packs/${d}`,
      hash: hashPack(join(packsDir, d)),
    };
  });

/**
 * No `generatedAt`. The CI step rebuilds the index and diffs it against the
 * committed copy to prove the index is derived from the tree — a timestamp would
 * make that diff fail on every day the tree did not change, and the usual fix is
 * to delete the check. Provenance belongs in the signature, not in a date field.
 */
const index = {
  schemaVersion: 1,
  packs: entries,
  signature: null,
};

const body = canonical(index);
writeFileSync(join(root, "index.json"), JSON.stringify(index, null, 2) + "\n");
writeFileSync(join(root, "index.canonical.txt"), body);

console.log(`index.json: ${entries.length} pack(s), canonical digest sha256:${createHash("sha256").update(body).digest("hex")}`);
