# Contributing

Issues and pull requests are welcome: a question about the text, an ambiguity, a bug in a vector or a tool, another
implementation's report.

- **Before a pull request,** run the offline checks (`npm ci && npm test`). A change to a vector also needs the
  reference implementation to agree; say so in the pull request and the maintainers regenerate it.
- **lcp/1's bytes do not change** ([VERSIONING.md](VERSIONING.md)). A proposal that would change a signed byte is an
  lcp/2 proposal: open an issue first.
- **Normative words** (MUST, SHOULD, MAY) are RFC 2119's. Keep sentences plain and short; one rule per sentence.
- **Implementations.** If you implement clp/1 or lcp/1, open an issue with what you claim (the conformance classes of
  clp-00 §3.2) and how your verifier did on `test-vectors/notary/`.
- **Witnesses and notaries.** Independent witnesses and notaries are not open yet. An issue saying you would run one
  is welcome; nothing is promised by it.
- **Licence of contributions.** By contributing you agree that your contribution to the specification text is
  licensed under CC BY 4.0, and your contribution to schemas, examples, vectors and tools under the Apache License
  2.0 (its section 5), as [LICENSE.md](LICENSE.md) describes.
- **Privacy.** Never put a real SteamID, trade, inventory or person's data in an example, a vector or an issue. Use
  the documentation range (SteamIDs below 76561197960265728) and `.example` hosts.
