# Security policy

## What lives here

This repository holds **pack content only** — a `pack.json` manifest and Markdown
bodies per pack, plus the schema, the validator and the conformance corpus. Nothing
in `packs/` executes. A pack cannot define a tool, open a socket, read a file, run a
script, change the tool permission gate, switch a session from plan to build mode, or
alter which detector kinds are blocked. That is a property of the format, not a
promise about behaviour, and CI asserts it (`Assert packs contain no code`).

Redactor Desk and Redactor themselves are closed-source products and are **not** in
scope for this repository. Report anything about the applications through
<https://redactor.zerodotfive.io/security.html>.

## In scope here

- A pack whose content is designed to manipulate the assistant against the user's
  interest — prompt injection, instructions to exfiltrate, wording that talks a
  reader into pasting a credential.
- A detector or advisory pattern that hangs the local detection pass (catastrophic
  backtracking). CI has a budget for this; a pattern that gets past it is a finding.
- A gap in `tools/validate.mjs` that lets a pack through which the Redactor Desk
  loader would refuse — the two are meant to agree, and CI's refusal set is meant to
  be a superset of the client's.
- Anything in the schema or validator that could be used to make a pack look narrower
  than it is.

## Reporting

Please use GitHub's **private vulnerability reporting** on this repository, or email
[security@zerodotfive.com](mailto:security@zerodotfive.com). Preferred languages:
German, English.

Do not open a public issue for something that could be acted on before it is fixed —
a malicious pack is content, and content spreads by being read.

We aim to acknowledge within three working days. Coordinated disclosure after a fix,
or 90 days from the report, whichever comes first. If you would like credit, say so;
if you would rather not be named, that is fine too.

## What is deliberately not solved yet

Packs are **not signed**. `index.json` carries a `signature` field that is `null`,
and nothing verifies provenance today. The trust model is exactly two things: packs
bundled with Redactor Desk ride inside a notarized application, and a local pack is
one you put in the folder yourself and switched on after reading it. Treat a pack
from anywhere else the way you would treat any other text you are about to hand to an
assistant.
