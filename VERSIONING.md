# Versions

Two identifiers, each with its own promise.

## lcp/1 (Ledger Confirmation Protocol, version 1)

- **Stable since 2026-10-22.** Records signed under lcp/1 exist and cannot change, so lcp/1's bytes do not change: the
  domain-separation strings (`lcp/1/leaf\0`, `lcp/1/statement\0`, `lcp/1/probe\0`, `lcp/1/fact\0`), the canonical JSON
  profile (clp-05 §2.1), the leaf, root, statement, signature, log leaf and checkpoint formats.
- **Minor revisions** (lcp/1.1, ...) only add: a new optional statement member, a new record kind, a new leaf layout
  named in the statement (`"layout": 2` is lcp/1.1). An older verifier either ignores an addition safely or refuses
  it at clp-05 §6 step 1 ("unknown version"); it never accepts something it cannot check. clp-05 §12 lists each one.
- A change that would make an existing signed record mean something else needs **lcp/2**, under new domain strings.

## clp/1 (Counter Ledger Protocol, version 1)

- **Draft.** The interface may still change before clp/1 is declared final; the date at the top of
  [CHANGELOG.md](CHANGELOG.md) names the draft. Its notary chapter incorporates lcp/1 unchanged, so the draft status of
  clp/1 never touches lcp/1's bytes.
- Once final, clp/1 follows clp-00 §6: compatible changes (a new optional member, a new endpoint, a new registry
  value, a new conformance class) are minor revisions within clp/1; servers announce what they implement in discovery;
  anything incompatible is clp/2, served beside clp/1 for the deprecation period of clp-00 §6.4.
- Registries (clp-11) grow under their own rules without a new version.
