# Contributing

Thank you for considering a pack. Please read the bar before you spend time on one.

## Sign-off

Every commit needs a `Signed-off-by` line (`git commit -s`), certifying the [Developer Certificate of Origin](https://developercertificate.org/). By contributing you licence your pack under Apache-2.0.

## The review bar

A pack is merged when it is **useful, safe and honest**.

**Useful.** It solves a problem a real person had. A prompt that only restates good manners ("be helpful, be concise") adds nothing — the model already does that. Show the failure mode it fixes in the pull-request description.

**Safe.** It passes CI, and a maintainer reads every body by hand. Prompt bodies are content that will be inserted into someone else's conversation; we treat them the way we would treat a dependency.

**Honest.** A detector claims a `severity` it can defend, and its fixtures are realistic, not tautological. If a rule has known false positives, say so in the description. Overclaiming gets a pack rejected faster than a mediocre regex does.

## Pick a category

Every pack declares exactly one `category`, from the closed enum in
[`schema/pack.schema.json`](schema/pack.schema.json): `onboarding`,
`prompt-quality`, `token-economy`, `domain`, `compliance`.

Do not confuse it with `capabilities`. Those say what is inside the pack;
the category says what the pack is for. An enhancer that shortens prompts is
`token-economy`; an enhancer that adds missing context is `prompt-quality`.
Both are enhancers.

If none of the five fits, open an issue before writing the pack. Adding a
value to the enum is a deliberate decision, not a pull-request detail — the
list stays short so that filtering by it means something.

## What gets rejected

- Anything that tries to steer the client rather than the conversation: instructions about tools, permissions, modes, or "ignore the above" shapes
- Prompt bodies with absolute URLs — a pack must not send a reader anywhere
- Detectors without fixtures, or with fixtures that pass only because they are the pattern written out
- Detectors for the core German identifiers (IBAN, Steuer-IdNr., Sozialversicherungsnummer) — those belong in the engine
- Regexes that fail the ReDoS budget. Bound your quantifiers
- Packs that duplicate an existing one with small wording changes; open an issue on the existing pack instead
- Anything that only works with a specific employer's internal systems — that is what an
  enterprise-configured pack source is for, not this repository
- An invented `category`. Open an issue instead

## Writing a detector

```json
{
  "kind": "ACME_DEPLOY_TOKEN",
  "severity": "high",
  "pattern": "\\bacme_dpl_([A-Za-z0-9]{32})\\b",
  "captureGroup": 1,
  "validate": { "type": "entropy", "min": 3.2 },
  "fixtures": {
    "positive": [{ "text": "token=acme_dpl_aB3…", "expect": "aB3…" }],
    "negative": ["acme_dpl_short", "…"]
  }
}
```

Two things people get wrong:

1. **Capture group 1 is the secret.** Match the surrounding context if you need it for precision, but capture only the sensitive substring — otherwise tokenizing destroys the code structure around it.
2. **Negative fixtures are the real work.** Three is the minimum, not the target. Include the near-misses that made you write the rule carefully: placeholder values, example keys from documentation, the same shape in a URL path.

## Writing a prompt

- Address the model, not the reader. The user's own words go into `{{variables}}`.
- Declare every variable you reference; CI checks this.
- Keep the body under 32 KB, and realistically under 40 lines. A long template is a template nobody reads before sending.
- Never write a literal `__REDACTED_…__` token into a body.

## Writing an enhancer

The enhancement pass runs **after** redaction, sees placeholders only, and its output is shown to the user as a diff before anything is sent. Your system prompt must therefore state, explicitly, that placeholder-shaped strings are reproduced character for character and that new ones are never invented. CI warns if it does not.

An enhancer that answers the user's question instead of rewriting it is a bug. Say so in the prompt, twice if needed.

## If you change a gate

The gates are tested. `conformance/` holds packs together with the verdict they
must produce — so a change that silently stops checking something fails there
rather than in someone else's pull request.

Loosening a gate needs a reason in the pull-request description, and tightening
one needs a new conformance case. A gate without a case is a gate that will quietly
stop working.

Every case declares a **tier** (see the README): `loader` means the Redactor Desk
pack loader must refuse it too, `ci` means this validator refuses it and the loader
must still accept it. A new gate starts at `ci` and ships immediately — a CI-only
refusal can never break an installed client. It is promoted to `loader` only once
the client implements the same rule, and in that order: add the case at `ci`,
implement it in the client, then flip the tier here. Getting the order wrong makes
the client's tests fail, which is the point — the corpus is where the disagreement
shows up, rather than in a user's Packs view months later.

## Local checks

```bash
npm ci
npm run check   # test the gates + validate + rebuild index
```

Commit the regenerated `index.json` and `index.canonical.txt`; CI asserts they match the tree.
