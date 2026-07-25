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
import { regexIsSafe } from "./validate.mjs";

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

test("the ReDoS gate accepts the bounded patterns the seed packs ship", () => {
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
