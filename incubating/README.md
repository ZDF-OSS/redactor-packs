# Incubating packs

Packs that are correct, reviewed and validated — and that would do **nothing** if you
installed them today, because Redactor Desk does not act on their capabilities yet.

The client applies `prompts` and `enhancers`. It validates `detectors` and `advisories`
at load and then ignores them (`APPLIED` in the client's pack loader; the Packs view
labels such a capability "noch ohne Wirkung" / "not applied yet"). A pack whose only
capabilities are those two therefore loads, appears in the list, switches on — and
changes nothing.

Publishing such a pack in `packs/` would put it in `index.json` beside `de-einstieg`,
where nothing distinguishes "works" from "waits". Somebody installs it, nothing happens,
and the reasonable conclusion is that the pack format is broken.

So they wait here instead. They are:

- **validated on every run** — `npm run validate` walks this directory too, and their
  slash commands take part in the cross-pack collision check, so a command reserved here
  cannot be taken by a published pack in the meantime;
- **not indexed** — `tools/build-index.mjs` only walks `packs/`, so they never appear in
  `index.json` or `index.canonical.txt`;
- **one command from coming back** — `git mv incubating/<id> packs/<id>`, then
  `npm run index`.

## What is here

| Pack | Waiting for |
|---|---|
| `bank-de` | Pack-contributed **detectors and advisories** being applied by the client. |
