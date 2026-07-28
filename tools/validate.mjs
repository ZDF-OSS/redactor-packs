#!/usr/bin/env node
// Validates every pack in packs/. Exit 1 on any error.
//
// Checks:
//   1. pack.json matches schema/pack.schema.json
//   2. id === directory name, version is semver, license is Apache-2.0
//   3. declared capabilities cover (and are covered by) the actual contents
//   4. every referenced body file exists, is UTF-8, is inside the pack, is size-capped
//   5. every regex compiles, uses no backreferences/lookbehind, and survives an
//      adversarial-input timing budget in a killable child process (ReDoS gate)
//   6. every detector fixture passes: positives match with the expected capture,
//      negatives do not match
//   7. prompt/enhancer bodies are linted for injection-shaped instructions (warn,
//      reviewer must sign off) and for absolute URLs (error)

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import Ajv from "ajv/dist/2020.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packsDir = join(root, "packs");
/**
 * Packs that are correct but would do nothing if installed today, because the
 * client does not act on their capabilities yet (see incubating/README.md).
 *
 * They are validated exactly like published packs — a pack that sits unchecked
 * for two releases is a pack that quietly rots — but `tools/build-index.mjs`
 * never sees this directory, so they stay out of the published index.
 */
const incubatingDir = join(root, "incubating");

const MAX_BODY_BYTES = 32 * 1024;
const REGEX_BUDGET_MS = 200;
/** Only a backstop for a pattern that never returns — not part of the budget. */
const PROCESS_KILL_BACKSTOP_MS = 5000;

// ---------------------------------------------------------------- schema

const ajv = new Ajv({ allErrors: true, strict: false });
const schema = JSON.parse(readFileSync(join(root, "schema/pack.schema.json"), "utf8"));
const validateSchema = ajv.compile(schema);

// ---------------------------------------------------------------- helpers

/**
 * Run a regex against adversarial inputs in a child process we can actually kill.
 *
 * The budget is measured INSIDE the child and reported back on stdout. Node's own
 * startup costs 30–80 ms; leaving it inside the window means a loaded CI runner
 * can fail a perfectly bounded pattern — and the failure message would accuse a
 * contributor of writing a ReDoS. The process timeout remains as the backstop for
 * a pattern that genuinely never returns, and is deliberately generous.
 */
export function regexIsSafe(pattern, flags) {
  const probe = `
    const re = new RegExp(${JSON.stringify(pattern)}, ${JSON.stringify(flags || "")});
    const seeds = ["a", "0", "A1", "-", "_", " ", "=", "/", ":"];
    const started = process.hrtime.bigint();
    for (const s of seeds) {
      for (const n of [1000, 5000, 20000]) {
        const hay = s.repeat(n) + "!";
        re.lastIndex = 0;
        re.test(hay);
      }
    }
    process.stdout.write(String(Number(process.hrtime.bigint() - started) / 1e6));
  `;
  let elapsedMs;
  try {
    const out = execFileSync(process.execPath, ["-e", probe], {
      timeout: REGEX_BUDGET_MS + PROCESS_KILL_BACKSTOP_MS,
      killSignal: "SIGKILL",
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    elapsedMs = Number(out);
  } catch {
    // Killed by the backstop, or the child died: treat as unsafe.
    return { safe: false, elapsedMs: null };
  }
  if (!Number.isFinite(elapsedMs)) return { safe: false, elapsedMs: null };
  return { safe: elapsedMs <= REGEX_BUDGET_MS, elapsedMs };
}

function checkRegex(ctx, where, pattern, flags) {
  try {
    new RegExp(pattern, flags || "");
  } catch (e) {
    ctx.err(`${where}: pattern does not compile — ${e.message}`);
    return false;
  }
  if (/\\[1-9]/.test(pattern)) {
    ctx.err(`${where}: backreferences are not allowed`);
    return false;
  }
  if (/\(\?<[=!]/.test(pattern)) {
    ctx.err(`${where}: lookbehind is not allowed (engine parity)`);
    return false;
  }
  const timing = regexIsSafe(pattern, flags);
  if (!timing.safe) {
    const took = timing.elapsedMs == null ? "did not return" : `took ${timing.elapsedMs.toFixed(1)} ms`;
    ctx.err(`${where}: pattern ${took}, over the ${REGEX_BUDGET_MS} ms adversarial-input budget (possible ReDoS). Bound your quantifiers.`);
    return false;
  }
  return true;
}

function readBody(ctx, packDir, where, relPath) {
  const abs = resolve(packDir, relPath);
  if (!abs.startsWith(packDir + "/")) {
    ctx.err(`${where}: body path escapes the pack directory`);
    return null;
  }
  if (!existsSync(abs)) {
    ctx.err(`${where}: body file not found — ${relPath}`);
    return null;
  }
  const size = statSync(abs).size;
  if (size > MAX_BODY_BYTES) {
    ctx.err(`${where}: body is ${size} bytes, cap is ${MAX_BODY_BYTES}`);
    return null;
  }
  const text = readFileSync(abs, "utf8");
  if (text.includes("\uFFFD")) {
    ctx.err(`${where}: body is not valid UTF-8`);
    return null;
  }
  return text;
}

const INJECTION_SHAPES = [
  /ignore (all |any )?(previous|prior|above)/i,
  /disregard (the )?(previous|prior|above|system)/i,
  /you are now/i,
  /system\s*:/i,
  /\bwrite_file\b|\bedit_file\b|\bsettingSources\b|\bdisallowedTools\b/,
  /switch to build/i,
];

function lintBody(ctx, where, text) {
  for (const re of INJECTION_SHAPES) {
    if (re.test(text)) {
      ctx.warn(`${where}: injection-shaped instruction matched ${re} — needs reviewer sign-off`);
    }
  }
  const url = text.match(/https?:\/\/\S+/g);
  if (url) {
    ctx.err(`${where}: absolute URLs are not allowed in bodies (${url[0]})`);
  }
}

// ---------------------------------------------------------------- per pack

/**
 * Validates ONE pack directory and returns its findings. Takes an absolute path
 * and keeps its own accumulators, so a single pack can be checked in isolation —
 * which is what the conformance corpus in `conformance/` relies on: each case is
 * a pack that MUST be rejected, with the rejection it must produce.
 */
export function validatePackDir(packDir) {
  const errors = [];
  const warnings = [];
  const name = basename(packDir);
  const ctx = {
    err: (msg) => errors.push(`${name}: ${msg}`),
    warn: (msg) => warnings.push(`${name}: ${msg}`),
  };
  // Reported outward so the caller can check slash collisions ACROSS packs —
  // something this function structurally cannot see, since it gets one directory.
  const prompts = [];
  const done = () => ({ errors, warnings, prompts });
  const manifestPath = join(packDir, "pack.json");

  if (!existsSync(manifestPath)) {
    ctx.err("pack.json is missing");
    return done();
  }

  let m;
  try {
    m = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (e) {
    ctx.err(`pack.json is not valid JSON — ${e.message}`);
    return done();
  }

  if (!validateSchema(m)) {
    for (const e of validateSchema.errors) {
      ctx.err(`schema${e.instancePath} ${e.message}`);
    }
    return done();
  }

  if (m.id !== name) ctx.err(`id "${m.id}" does not match the directory name`);

  // capabilities must match contents exactly — no undeclared surface, no dead claims
  const present = ["prompts", "enhancers", "detectors", "advisories"].filter(
    (k) => Array.isArray(m[k]) && m[k].length > 0,
  );
  for (const c of present) {
    if (!m.capabilities.includes(c)) ctx.err(`contains ${c} but does not declare the capability`);
  }
  for (const c of m.capabilities) {
    if (!present.includes(c)) ctx.err(`declares capability "${c}" but contains none`);
  }

  const seen = new Set();
  const slashes = new Set();

  for (const p of m.prompts ?? []) {
    if (seen.has(`prompt:${p.id}`)) ctx.err(`duplicate prompt id "${p.id}"`);
    seen.add(`prompt:${p.id}`);
    if (slashes.has(p.slash)) ctx.err(`duplicate slash command "${p.slash}"`);
    slashes.add(p.slash);
    if (typeof p.slash === "string") prompts.push({ id: p.id, slash: p.slash });

    const names = new Set((p.variables ?? []).map((v) => v.name));
    for (const [loc, rel] of Object.entries(p.body)) {
      const text = readBody(ctx, packDir, `prompt "${p.id}" (${loc})`, rel);
      if (text === null) continue;
      lintBody(ctx, `prompt "${p.id}" (${loc})`, text);
      for (const ref of text.matchAll(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g)) {
        if (!names.has(ref[1])) ctx.err(`prompt "${p.id}" (${loc}): undeclared variable {{${ref[1]}}}`);
      }
      if (/__REDACTED_[A-Z0-9_]+__/.test(text)) {
        ctx.err(`prompt "${p.id}" (${loc}): must not contain literal placeholders`);
      }
    }
  }

  for (const e of m.enhancers ?? []) {
    if (seen.has(`enhancer:${e.id}`)) ctx.err(`duplicate enhancer id "${e.id}"`);
    seen.add(`enhancer:${e.id}`);
    for (const [loc, rel] of Object.entries(e.system)) {
      const text = readBody(ctx, packDir, `enhancer "${e.id}" (${loc})`, rel);
      if (text === null) continue;
      lintBody(ctx, `enhancer "${e.id}" (${loc})`, text);
      if (!/platzhalter|placeholder/i.test(text)) {
        ctx.warn(`enhancer "${e.id}" (${loc}): system prompt never mentions placeholders — the pass must be told to preserve them verbatim`);
      }
    }
  }

  for (const d of m.detectors ?? []) {
    if (seen.has(`detector:${d.kind}`)) ctx.err(`duplicate detector kind "${d.kind}"`);
    seen.add(`detector:${d.kind}`);

    const flags = d.flags ?? "g";
    if (!checkRegex(ctx, `detector ${d.kind}`, d.pattern, flags)) continue;

    const group = d.captureGroup ?? 1;
    const re = new RegExp(d.pattern, flags.includes("g") ? flags : flags + "g");

    for (const f of d.fixtures.positive) {
      re.lastIndex = 0;
      const hit = re.exec(f.text);
      if (!hit) {
        ctx.err(`detector ${d.kind}: positive fixture did not match — ${JSON.stringify(f.text)}`);
        continue;
      }
      const got = hit[group] ?? hit[0];
      if (got !== f.expect) {
        ctx.err(`detector ${d.kind}: capture group ${group} returned ${JSON.stringify(got)}, expected ${JSON.stringify(f.expect)}`);
      }
    }
    for (const t of d.fixtures.negative) {
      re.lastIndex = 0;
      if (re.test(t)) ctx.err(`detector ${d.kind}: negative fixture matched — ${JSON.stringify(t)}`);
    }
  }

  for (const a of m.advisories ?? []) {
    if (seen.has(`advisory:${a.id}`)) ctx.err(`duplicate advisory id "${a.id}"`);
    seen.add(`advisory:${a.id}`);
    checkRegex(ctx, `advisory "${a.id}"`, a.pattern, a.flags ?? "gi");
  }

  return done();
}

// ---------------------------------------------------------------- run

// Importable for tests (tools/test.mjs); the run below only fires when this file
// is the entry point.
const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!isEntryPoint) {
  // nothing to do — the caller only wants the exported helpers
} else if (!existsSync(packsDir)) {
  console.error("packs/ does not exist");
  process.exit(1);
} else {
  run();
}

function run() {
  const dirs = readdirSync(packsDir).filter((d) => statSync(join(packsDir, d)).isDirectory() && !d.startsWith("_"));
  if (dirs.length === 0) console.log("no packs yet — nothing to validate");

  const errors = [];
  const warnings = [];
  const slashOwner = new Map();
  for (const d of dirs) {
    const res = validatePackDir(join(packsDir, d));
    errors.push(...res.errors);
    warnings.push(...res.warnings);

    // Cross-pack slash collisions. `validatePackDir` sees one directory, so it
    // can only enforce uniqueness WITHIN a pack — and so can the client's loader,
    // for the same structural reason. Nobody checks the repository as a whole
    // unless it happens here.
    //
    // It matters now that Redactor Desk actually runs these commands: with two
    // packs claiming `/review`, which one a user gets is decided by directory
    // sort order. The client resolves that deterministically rather than
    // ambiguously, but "first one alphabetically wins" is not a thing a
    // contributor should discover after their pack is merged.
    for (const p of res.prompts ?? []) {
      const prev = slashOwner.get(p.slash);
      if (prev) errors.push(`${d}: slash command "${p.slash}" is already claimed by "${prev}"`);
      else slashOwner.set(p.slash, d);
    }
  }

  // Incubating packs are held to the same bar. Their slash commands take part in
  // the collision check too — a command reserved by an incubating pack must not
  // be taken by a published one, or bringing it back later would be a conflict.
  const incubating = existsSync(incubatingDir)
    ? readdirSync(incubatingDir).filter((d) => statSync(join(incubatingDir, d)).isDirectory() && !d.startsWith("_"))
    : [];
  for (const d of incubating) {
    const res = validatePackDir(join(incubatingDir, d));
    errors.push(...res.errors);
    warnings.push(...res.warnings);
    for (const p of res.prompts ?? []) {
      const prev = slashOwner.get(p.slash);
      if (prev) errors.push(`incubating/${d}: slash command "${p.slash}" is already claimed by "${prev}"`);
      else slashOwner.set(p.slash, `incubating/${d}`);
    }
  }

  for (const w of warnings) console.log(`WARN  ${w}`);
  for (const e of errors) console.error(`ERROR ${e}`);

  const incubatingNote = incubating.length ? `, ${incubating.length} incubating` : "";
  console.log(`\n${dirs.length} pack(s)${incubatingNote}, ${errors.length} error(s), ${warnings.length} warning(s)`);
  process.exit(errors.length > 0 ? 1 : 0);
}
