# redactor-packs

Prompts, enhancer rules, detectors and advisories for [Redactor Desk](https://redactor-desk.zerodotfive.io/) — the desktop client for Claude that replaces secrets and personal data with local placeholders before anything reaches the model.

This repository holds **pack content only**, under Apache-2.0. Redactor Desk and Redactor themselves are closed-source products and are not covered by this licence.

---

## Packs are data, not code

A pack is a directory with a `pack.json` manifest and Markdown bodies. Nothing in it executes.

A pack **cannot**: define tools, open a socket, read a file, run a script, change the tool permission gate, switch a session from plan to build mode, or alter which detector kinds are blocked. Those are properties of the client, and a pack has no reach into them. This is not a policy — it is what the format makes expressible.

That constraint is the reason a community repository can exist at all for a product used in regulated environments.

### The four extension points

| Capability | What it is | Where it runs |
|---|---|---|
| `prompts` | Parameterised templates behind a slash command | Inserted as **user-turn** content, never as a system prompt |
| `enhancers` | Rulesets for the optional prompt-enhancement pass | Placeholder space only, on the session's **own** model provider; result shown as a diff and accepted by the user |
| `detectors` | Additional rules in the engine's `DetectorRule` shape | The local detection pass, alongside the built-in detectors |
| `advisories` | Display-only hints matched against the answer | Renderer; cannot block, cannot write |

**Detectors: scope.** The core German identifiers (IBAN, Steuer-IdNr., Sozialversicherungsnummer) belong in the engine, not in an optional pack — the product claims them, so the product must ship them. Packs are for the long tail: sector conventions, house-specific identifier formats, niche credential shapes.

**Validators are a closed set.** A detector may *select* a validator (`entropy`, `checksum`, `stopwords`, `allowlist`) implemented in the engine. It may never supply one. See [`schema/pack.schema.json`](schema/pack.schema.json).

---

## Two axes: capability and category

`capabilities` says what is **inside** a pack. `category` says what it is **for**. Both are required, and conflating them produces a taxonomy in which one entry describes construction and the next describes intent: "prompt enhancing" is a capability, "saving tokens" is a purpose that happens to be implemented as an enhancer.

Exactly one category per pack, from a closed enum:

| Category | For |
|---|---|
| `onboarding` | Getting started, for people new to working with an AI assistant |
| `prompt-quality` | Sharper requests: more context, clearer goals |
| `token-economy` | Shorter prompts, tighter context, lower cost |
| `domain` | A professional field: banking, insurance, health |
| `compliance` | Regulatory advisories: GDPR, NIS2, professional secrecy |

The enum is closed on purpose. A free-text field accumulates forty synonyms for "prompts" within a year and stops being useful to filter by. A pack that would claim four categories has no purpose and is usually two packs.

---

## Trust model

Three tiers, from the client's point of view. **Only the first two exist today:**

1. **Bundled** — ships inside the app, signed with the app.
2. **Local** — a directory the user points the client at. No network, and the user carries the trust.
3. **Remote** *(not built yet)* — this repository, fetched via a signed `index.json`.

`index.json` carries a content hash per pack and a `signature` field that is **currently `null`**. Nothing is signed yet, and the client does not fetch anything from here. The canonical serialisation and the hash tree are fixed now so that adding a signature later is an added field rather than a format break.

That ordering is deliberate. A pack is prompt text that flows into a model holding five file-writing tools, so a remote pack is untrusted input to an agent with write access. Fetching that over the network without a chain of custody is a supply chain with no provenance — so signing is a precondition of tier 3, not a follow-up to it.

---

## The conformance corpus

[`conformance/`](conformance/) holds packs together with the verdict they must produce. Each case is a pack tree plus an `expect.json` naming that verdict, and why it matters.

Two reasons this exists rather than a paragraph of prose. The validator proves itself, so a refactor that silently stops checking something fails here instead of in a contributor's pull request. And the Redactor Desk pack loader tests against the same corpus — so "a pack whose contents exceed its manifest is refused" is one assertion shared by both sides, not two descriptions that drift apart.

### Tiers

Sharing a corpus across two codebases only works if it says *who* must refuse. The governing invariant is that **this validator's refusal set is a strict superset of the client loader's**: a pack CI accepts must load in the client, a pack CI refuses may still load.

- **`tier: "loader"`** — both must refuse. The rule exists on both sides.
- **`tier: "ci"`** — this validator refuses and the client loader **must accept**. These are the checks the client deliberately omits: the ReDoS budget needs a killable child process, which is right for CI and wrong for app start, and fixture matching is an authoring concern rather than a loading one.

A `ci`-only rule can be added here unilaterally and ships at once. Promoting one to `loader` is a sequence — add it at `ci`, implement it in the client, then flip the tier — and the client's own test is what makes the middle step visible: it asserts that every `ci` case still loads, so building the rule into the loader turns that test red until the tier is corrected here. A one-release lag, visible in the corpus, is the honest steady state for two repositories with different release cadences.

| Case | Tier | Verdict |
|---|---|---|
| `undeclared-detector` | loader | ships a detector while declaring only prompts |
| `dead-capability` | loader | declares a capability it has no content for |
| `body-not-markdown` | loader | a body path outside the pack, caught by the schema |
| `body-escape` | loader | a body path outside the pack, caught at read time |
| `literal-placeholder` | loader | a `__REDACTED_…__` token written into a **prompt** body |
| `undeclared-variable` | loader | a `{{variable}}` the manifest never declares |
| `bad-category` | loader | a category outside the enum |
| `lookbehind` | loader | a construct the engine's regex flavour rejects |
| `enhancer-documents-placeholder` | loader | **accepted** — an enhancer rule may spell out the placeholder grammar |
| `absolute-url` | ci | a body that sends the reader somewhere |
| `redos-detector` | ci | nested quantifiers over an overlapping class |
| `negative-fixture-matches` | ci | a near-miss the pack claims is excluded, but is not |

The one acceptance case earns its place. An enhancer rule has to be able to write `__REDACTED_KIND_NN__` in order to instruct a model to preserve it — `de-einstieg` does exactly that. So the client's placeholder ban applies to prompt bodies only, not to enhancer system texts. That asymmetry looks like an oversight and is not: the engine's real grammar requires at least two trailing digits, so the documentation form never rehydrates. Move the ban into the shared body reader to "tidy up" and the only real pack stops loading. This case holds the asymmetry down rather than leaving it to memory.

---

## Adding a pack

```bash
npm ci
cp -r packs/_template packs/my-pack
# edit packs/my-pack/pack.json + bodies, pick a category
npm run check          # tests the gates, validates, rebuilds the index
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the review bar.

## What CI enforces

- `pack.json` validates against the schema; `id` equals the directory name
- declared `capabilities` match the actual contents exactly — no undeclared surface, no empty claims
- every referenced body exists, is UTF-8, stays inside the pack, and is under 32 KB
- every regex compiles, uses no backreferences and no lookbehind, and survives an adversarial-input timing budget in a killable child process (ReDoS gate)
- every detector ships at least three positive and three negative fixtures; positives must match **with the expected capture group**, negatives must not match
- prompt and enhancer bodies are linted for injection-shaped instructions (warning, requires reviewer sign-off) and for absolute URLs (error)
- the gates themselves are tested: the ReDoS check is handed `^(a+)+$` and must refuse it
- `index.json` and `index.canonical.txt` are reproducible from the tree — the index carries no
  timestamp, so the rebuild-and-diff check means what it says
- no executable file anywhere under `packs/`
- no two packs claim the same slash command — a check only possible here, since a single
  pack directory (and the client's loader) can only see its own

## What is not published yet

[`incubating/`](incubating/) holds packs that are correct and validated but would do
**nothing** if you installed them today, because the client does not act on their
capabilities yet. Redactor Desk applies `prompts` and `enhancers`; it validates
`detectors` and `advisories` and then ignores them.

They are validated on every run and their slash commands are reserved, but
`tools/build-index.mjs` never walks that directory, so they stay out of `index.json`. A
catalogue where nothing distinguishes "works" from "waits" teaches the wrong lesson the
first time somebody installs a pack and sees no effect.
- every case in [`conformance/`](conformance/) is still rejected, and for the documented reason
- every commit in a pull request is signed off (DCO) and names a person, not a tool, as author

One rule is asserted from *both* sides. The Redactor Desk pack loader runs against the
same [`conformance/`](conformance/) corpus, and each case says which side must refuse it —
see [Tiers](#tiers). So "a pack whose contents exceed its manifest is refused" is one
assertion shared by two repositories rather than two descriptions that drift apart.

## Languages

Packs carry `de` and/or `en` bodies. German packs are the point, not an afterthought — this is written for German-speaking teams. Repository documentation is English so that contributions are not gated on language.

---

## Who maintains this

[ZERODOTFIVE Hamburg GmbH (haftungsbeschränkt)](https://zerodotfive.com), Hamburg — specialists in cloud and AI for regulated environments, and an **AWS Select Tier Services Partner** (Services path, validated).

The same people build Redactor Desk, so a pack that is merged here is a pack the client's maintainers have read. Reviews are done by hand; see [CONTRIBUTING.md](CONTRIBUTING.md).

Before contributing, please read [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). To report
something that should not be discussed in public first, see [SECURITY.md](SECURITY.md) —
it also states plainly what is *not* solved yet, starting with the fact that packs are
not signed.
