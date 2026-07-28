# Writing a pack

A pack is a directory with a `pack.json` manifest and Markdown bodies. It contributes
prompts, enhancer rules, detectors and advisories to Redactor Desk — and it cannot do
anything else, because there is nothing else the format can express.

**The normative definition is [`schema/pack.schema.json`](../schema/pack.schema.json).**
This document explains it and adds the rules the schema cannot state; where the two
appear to disagree, the schema and `tools/validate.mjs` are right.

---

## Five minutes

```bash
npm ci
cp -r packs/_template packs/mein-pack
$EDITOR packs/mein-pack/pack.json
npm run check
```

`npm run check` runs the gate tests, validates every pack, and rebuilds the index to
prove it is reproducible. It is the same gate CI runs — if it passes locally it passes
in the pull request.

---

## The manifest

| Field | Required | Notes |
|---|---|---|
| `schemaVersion` | ✓ | Exactly `1`. Not "1 or higher" — the loader tests for identity. |
| `id` | ✓ | Lowercase kebab, and it **must equal the directory name**. |
| `name` | ✓ | Localized object, e.g. `{ "de": "…", "en": "…" }`. Never a bare string. |
| `version` | ✓ | Semver. Bump it when the content changes; it is what a trace records. |
| `license` | ✓ | `Apache-2.0`. Contributions are licensed to everyone or they are not contributions. |
| `description` | ✓ | Localized. Say what the pack is *for*, not what it contains. |
| `category` | ✓ | Exactly one of `onboarding`, `prompt-quality`, `token-economy`, `domain`, `compliance`. |
| `capabilities` | ✓ | What is inside. Enforced in both directions — see below. |
| `authors` | | `[{ "name": "…", "url": "…" }]`. |
| `locales` | | Which locales the bodies cover. CI checks this against the actual files. |
| `prompts`, `enhancers`, `detectors`, `advisories` | | The content itself. |

### Capabilities are not the category

**Category** says what the pack is *for*; it is a browsing axis. **Capabilities** say
what is *inside*; they are technical and enforceable. "Prompt enhancing" is a
capability, "saving tokens" is a purpose that happens to be implemented as an enhancer.

The rule people trip on is that capabilities are enforced **in both directions**:

- carry `detectors` without declaring the capability → refused;
- declare `advisories` and ship none → also refused.

The second direction surprises people, so it is worth the sentence: a declared
capability list that nobody enforces is decoration, and the client shows that list to a
user *before* they enable a pack. An empty promise there is worse than a missing
feature.

---

## Prompts

A prompt is a parameterised template behind a slash command. In Redactor Desk, typing
the command on its own opens a short form for the variables; the filled-in text lands in
the composer for the user to read and send. It is never sent on their behalf.

```json
{
  "id": "kontext",
  "slash": "/kontext",
  "title": { "de": "Aufgabe mit Kontext", "en": "Task with context" },
  "description": { "de": "…", "en": "…" },
  "body": { "de": "prompts/kontext.de.md", "en": "prompts/kontext.en.md" },
  "suggestedMode": "plan",
  "variables": [
    { "name": "aufgabe", "label": { "de": "Aufgabe", "en": "Task" }, "type": "text", "required": true }
  ]
}
```

- `slash` matches `^/[a-z0-9]+(-[a-z0-9]+)*$` and must be unique — within your pack
  (the loader enforces it) and across the repository (CI enforces it).
- `body` maps a locale to a **relative path inside the pack**, always `.md`.
- `suggestedMode` is a *suggestion* surfaced in the UI. A pack can never set the mode
  itself; switching a session to build mode stays an explicit, audited user action.

### Variables

`type` is `string` (one line), `text` (several) or `choice`. A `choice` needs a
non-empty `choices` list, and a `default` must be one of them.

Reference a variable in a body as `{{name}}`. Every `{{name}}` must be declared, and
`name` must match `^[a-z][a-z0-9_]{0,30}$` — the substitution only recognises that
shape, so a name outside it would sit in the form and do nothing.

Give every variable a `label`. The loader falls back to the raw name if you omit one,
but that fallback exists for packs already in the wild, not as licence to ship a form
that asks for `fertig`.

---

## Enhancers

An enhancer is a system prompt for the optional rewrite pass. Understand where it runs
before you write one:

1. The user's prompt is **sanitized first**. Secrets and personal data are already
   replaced by placeholders of the form `__REDACTED_KIND_NN__`.
2. Your rule sees only that sanitized text — never the real values — and runs on the
   session's **own** model provider.
3. The result is checked mechanically, then shown to the user as a diff. They decide.

### The placeholder contract

This is the part to get right. The client counts three failure modes in your rewrite:

| | Meaning | Consequence |
|---|---|---|
| `dropped` | a placeholder from the input is gone | reported; the user judges from the diff |
| `corrupted` | a placeholder-shaped fragment that no longer parses | **proposal discarded** |
| `invented` | a well-formed placeholder that was not in the input | **proposal discarded** |

`invented` is the dangerous one: the vault spans the whole project, so a fabricated
`__REDACTED_BEARER_TOKEN_01__` may well resolve to a real credential from an earlier
turn. Rehydration would splice that secret into a sentence the user never wrote.

The last two discard the rewrite **before the user is even asked**. So your system
prompt must instruct the model to reproduce placeholder-shaped strings character for
character, to drop none and to invent none. Telling a model that is worth doing — but
it is an instruction, not a control. The count is the control. A rule that lets the
model paraphrase placeholders does not produce a wrong answer; it produces no answer at
all, every time.

Writing `__REDACTED_KIND_NN__` in your enhancer body is allowed, and necessary, in order
to explain the grammar. Prompt bodies may **not** contain a placeholder token — see the
refusal catalogue.

---

## Detectors and advisories — validated, not yet applied

Both are checked at load time: the pattern must compile, and backreferences and
lookbehind are refused. CI additionally runs an adversarial-input timing budget.

**Neither is applied by any shipped client today.** Redactor Desk acts on `prompts` and
`enhancers`; detectors and advisories load and then sit inert, and the Packs view labels
them "noch ohne Wirkung" / "not applied yet". Writing one means writing for a future
release. That is worth knowing before you spend an evening on fixtures.

Detector scope: the core German identifiers — IBAN, Steuer-Identifikationsnummer,
Sozialversicherungsnummer — belong in the engine, not in an optional pack. The product
claims them, so the product ships them. Packs are for the long tail: sector conventions,
house-specific identifier formats, niche credential shapes.

A detector may *select* a validator (`entropy`, `checksum`, `stopwords`, `allowlist`)
implemented in the engine. It may never supply one.

---

## The refusal catalogue

A pack that does not hold up is **refused visibly, with a reason** — never silently
skipped. The reason is what the user reads in the Packs view, and it is what
`npm run check` prints. Here is every one, and what to do about it.

### Manifest

| Reason | Fix |
|---|---|
| `pack.json is missing` | The directory has no manifest. Every pack directory needs one. |
| `pack.json is not valid JSON — …` | Usually a trailing comma or a smart quote. |
| `unsupported schemaVersion …` | Must be exactly `1`. |
| `id "x" does not match the directory name "y"` | Rename one of them. The id *is* the directory. |
| `version "x" is not semver` | Three numeric parts: `0.1.0`. |
| `name and description must be localized strings` | `{ "en": "…" }`, not `"…"`. |
| `unknown category "x"` | One of the five. The enum is closed on purpose. |
| `capabilities must be declared` | Non-empty array, even for a single-prompt pack. |
| `unknown capability "x"` | One of `prompts`, `enhancers`, `detectors`, `advisories`. |
| `contains X but does not declare the capability` | Add it to `capabilities`. |
| `declares capability "X" but contains none` | Remove it, or ship the content. |

### Bodies

| Reason | Fix |
|---|---|
| `body path is not a markdown file inside the pack: …` | Relative, lowercase, ends in `.md`. No URLs, no absolute paths. |
| `body path escapes the pack directory: …` | No `../`. A pack may only read its own files. |
| `body file is missing: …` | The manifest names a file that is not there. Check the spelling and the locale suffix. |
| `body is over 32768 bytes: …` | Split the prompt, or cut it. A body over 32 KB is not a template, it is a document. |
| `body is not valid UTF-8: …` | Re-save the file as UTF-8. |
| `prompt "x" (de): body contains a literal placeholder` | A prompt body may not contain `__REDACTED_…__`. It would be rehydrated into a real value the user never supplied. Enhancer system prompts *may* — they have to explain the grammar. |
| `prompt "x" (de): undeclared variable {{y}}` | Declare `y` in that prompt's `variables`, or fix the typo. |
| `prompt "x": no body` | At least one locale. |
| `enhancer "x": no system prompt` | Same, for `system`. |

### Prompts and variables

| Reason | Fix |
|---|---|
| `prompt "x": slash "y" is not a command` | Must match `^/[a-z0-9]+(-[a-z0-9]+)*$`. |
| `duplicate slash command "y"` | Two prompts in one pack claim it. CI also refuses a collision *across* packs. |
| `prompt "x", variable "y": name is not usable in {{…}}` | `^[a-z][a-z0-9_]{0,30}$`. No dashes, no capitals. |
| `… unknown type "y"` | `string`, `text` or `choice`. |
| `… type "choice" needs a non-empty choices list` | Give it options, or use `string`. |
| `… choices are only meaningful for type "choice"` | Remove `choices`, or set `type`. |
| `… default "y" is not one of its choices` | The default must be selectable. |

### Patterns

| Reason | Fix |
|---|---|
| `detector K: pattern must be a string` | Patterns are strings in JSON, with doubled backslashes. |
| `… pattern does not compile — …` | Test it in a JS regex first. |
| `… backreferences are not allowed` | `\1`–`\9`. They are a common route to catastrophic backtracking. |
| `… lookbehind is not allowed` | `(?<=`, `(?<!`. Not supported across the engine's targets. |
| `… adversarial-input budget` (CI only) | The pattern backtracks catastrophically. Usually nested quantifiers over an overlapping class: `(\w+)+`. |
| `negative fixture matched` (CI only) | A case you claimed is excluded is matched anyway. Tighten the pattern or correct the claim. |

---

## Installing a pack locally

Drop the directory here and it appears in the Packs view:

```
~/Library/Application Support/Redactor Desk/packs/<pack-id>/
```

macOS only today. Four things to know:

- **Local packs are off by default.** Bundled packs are on; a local directory is not a
  reviewed pull request, so it never applies itself. Enable it in the Packs view after
  reading its content — which that view shows in full, before you switch it on.
- **The client re-validates everything**, including packs it shipped itself. What does
  not hold up is refused with a reason rather than skipped.
- Directories starting with `_` are ignored. That is the `_template` convention.
- On an id collision the **local pack wins** over a bundled one — your own directory is
  the more specific statement of intent.

Nothing is fetched. There is no catalogue to install from yet; you place a directory and
the client reads it locally.

---

## Submitting

1. Fork, branch, and make `npm run check` pass.
2. Sign off every commit: `git commit -s`. That is the Developer Certificate of Origin,
   and CI enforces it. CI also rejects a commit that names a tool as co-author —
   authorship runs on the person who takes responsibility for the change. Mentioning
   Claude or Anthropic as a *product* in a message is fine.
3. In the pull-request description, say **what failure the pack fixes**. "Four prompts
   for onboarding" is a summary; "new colleagues ask context-free questions and get
   plausible-sounding answers about the wrong stack" is a reason.
4. A human reads it. The same people build Redactor Desk, so a merged pack is a pack the
   client's maintainers have read.

If you change a **gate** rather than a pack, read the promotion procedure in
[CONTRIBUTING.md](../CONTRIBUTING.md): a new rule starts CI-only, and moves to the
client's loader in a defined order.
