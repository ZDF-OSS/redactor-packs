#!/usr/bin/env node
/**
 * Tests for the gates themselves.
 *
 * A validator nobody tests is a validator nobody can trust. The ReDoS gate in
 * particular is a claim about behaviour under adversarial input — the only way to
 * back that claim is to hand it a pattern that is known to blow up and watch it
 * refuse. Without this file, `README.md` asserts something unproven.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { regexIsSafe, validatePackDir } from "./validate.mjs";

const here = dirname(fileURLToPath(import.meta.url));

test("the ReDoS gate rejects catastrophic backtracking", () => {
  // The textbook case: nested quantifiers over an overlapping character class.
  // On a 20k run of "a" with a trailing "!" this never finishes in human time.
  const verdict = regexIsSafe("^(a+)+$", "");
  assert.equal(verdict.safe, false, "^(a+)+$ must not pass the budget");
});

test("the ReDoS gate rejects a second catastrophic shape", () => {
  // Alternation inside a quantifier, same failure mode, different syntax — so the
  // gate is not passing by accident on one hard-coded pattern.
  assert.equal(regexIsSafe("^(a|aa)+$", "").safe, false);
});

test("the ReDoS gate accepts the bounded patterns real detector packs use", () => {
  // Both are inlined rather than read from a pack, so the test survives a pack
  // moving between packs/ and incubating/. They come from `incubating/bank-de`
  // — the only detector pack written so far. A gate that only ever sees the
  // pathological cases above proves it refuses; these prove it does not refuse
  // everything, which is the half that makes it usable.
  const bic = regexIsSafe("\\b([A-Z]{4}DE[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\\b", "g");
  assert.equal(bic.safe, true, "the DE_BIC detector must pass");
  const advisory = regexIsSafe("(commit|einchecken|pushe|push)[^.\\n]{0,40}\\.env", "gi");
  assert.equal(advisory.safe, true, "the env-commit advisory must pass");
});

test("the budget excludes process startup", () => {
  // A trivial pattern must report a few milliseconds of *regex* time, not the
  // 30–80 ms that node needs to boot. If startup leaked into the measurement
  // this number would be an order of magnitude larger — and a loaded CI runner
  // would start failing innocent contributions.
  const trivial = regexIsSafe("^abc$", "");
  assert.equal(trivial.safe, true);
  assert.ok(trivial.elapsedMs != null, "elapsed time must be reported");
  assert.ok(
    trivial.elapsedMs < 25,
    `a trivial pattern reported ${trivial.elapsedMs} ms — process startup is leaking into the budget`,
  );
});

test("validatePackDir reports its slash commands, so collisions can be caught across packs", () => {
  // The cross-pack check in run() is only possible because this is reported
  // outward. Uniqueness *within* a pack is all a single directory can prove —
  // and that is the same blind spot the client's loader has.
  const { prompts } = validatePackDir(join(here, "..", "packs", "de-einstieg"));
  assert.deepEqual(
    prompts.map((p) => p.slash).sort(),
    ["/fehler", "/kontext", "/review"],
    "de-einstieg's slash commands must be visible to the caller",
  );
});

// ---------------------------------------------------------------- conformance

/**
 * Every directory under `conformance/` is a pack together with the verdict it
 * must produce. Two reasons this exists rather than a paragraph in the README:
 *
 *  - the validator proves itself, so a refactor that silently stops checking
 *    something fails here instead of in a contributor's pull request;
 *  - `redactor-desk` tests its pack loader against the same corpus, so
 *    "a pack whose contents exceed its manifest is refused" becomes one
 *    assertion shared by both sides instead of prose that drifts apart.
 *
 * ## The two tiers
 *
 * Sharing a corpus across two codebases only works if it says *who* must refuse.
 * The governing invariant is that **this validator's refusal set is a strict
 * superset of the client loader's**: a pack CI accepts must load in the client, a
 * pack CI refuses may still load.
 *
 *   tier "loader" — both must refuse. The rule exists on both sides.
 *   tier "ci"     — this validator refuses; the client loader MUST accept. These
 *                   are the checks the client deliberately omits, because they
 *                   need a killable child process (the ReDoS budget) or belong to
 *                   authoring rather than to loading (detector fixtures, link
 *                   hygiene).
 *
 * `rejected: false` cases are accepted by *both* and pin behaviour that must not
 * be "tidied up" into a refusal.
 *
 * A CI-only rule can be added unilaterally and ships at once. Promoting one to
 * `loader` is a sequence — add at `ci`, implement in the client, then flip the
 * tier — and the client's own test is what makes the middle step visible: it
 * asserts that every `ci` case still loads, so building the rule into the loader
 * turns that test red until the tier is corrected here.
 */
const conformanceDir = join(here, "..", "conformance");
const cases = existsSync(conformanceDir)
  ? readdirSync(conformanceDir).filter((d) => statSync(join(conformanceDir, d)).isDirectory()).sort()
  : [];

test("the conformance corpus is not empty", () => {
  assert.ok(cases.length >= 5, `expected a corpus, found ${cases.length} case(s)`);
});

const TIERS = ["loader", "ci"];

test("every conformance case declares a tier", () => {
  // Without a tier the case is unusable to the client, which is half the point
  // of keeping the corpus as data rather than as two test files.
  for (const name of cases) {
    const expect = JSON.parse(readFileSync(join(conformanceDir, name, "expect.json"), "utf8"));
    assert.ok(TIERS.includes(expect.tier), `${name}: tier must be one of ${TIERS.join(", ")}`);
    assert.equal(typeof expect.rejected, "boolean", `${name}: rejected must be a boolean`);
    assert.ok(expect.why, `${name}: a case without a reason cannot be reviewed`);
    if (expect.rejected) assert.ok(expect.mustReject, `${name}: a rejection needs its reason`);
  }
});

test("the corpus carries both tiers", () => {
  // A corpus of only "loader" cases would let the client's documented omissions
  // rot unnoticed — those are exactly what the "ci" tier pins.
  const tiers = new Set(
    cases.map((n) => JSON.parse(readFileSync(join(conformanceDir, n, "expect.json"), "utf8")).tier),
  );
  for (const tier of TIERS) assert.ok(tiers.has(tier), `no case at tier "${tier}"`);
});

for (const name of cases) {
  const expect = JSON.parse(readFileSync(join(conformanceDir, name, "expect.json"), "utf8"));
  const verdict = expect.rejected ? "is rejected" : "is accepted";

  test(`conformance: ${name} ${verdict} (tier ${expect.tier})`, () => {
    const { errors } = validatePackDir(join(conformanceDir, name));

    if (!expect.rejected) {
      assert.deepEqual(errors, [], `${name} must be accepted — ${expect.why}`);
      return;
    }

    assert.ok(errors.length > 0, `${name} produced no error at all — ${expect.why}`);
    assert.ok(
      errors.some((e) => e.includes(expect.mustReject)),
      `${name} was rejected, but not for the documented reason.\n` +
        `  expected to contain: ${expect.mustReject}\n` +
        `  actual: ${errors.join("\n          ")}`,
    );
  });
}
