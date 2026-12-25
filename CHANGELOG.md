# Changelog

Dates are UTC. The format follows [Keep a Changelog](https://keepachangelog.com/).

## clp/1 draft, 2026-12-24 (the first public copy)

- The thirteen chapters of clp/1 (clp-00 to clp-12) and lcp/1, prepared for publication: the references to the
  reference implementation's private code and records were taken out; the protocol is unchanged.
- The JSON Schema bundle, the worked examples (4 that must fail), the 19 notary test-vector files, the independent
  vector verifier and the example checker.
- New: `tools/check-log.mjs`, which checks a live ledger's signed heads, consistency and anchors.
- Open issues listed in [OPEN-ISSUES.md](OPEN-ISSUES.md).

## clp/1 draft, 2026-11-26

- lcp/1 additions within version 1 (clp-05 §12): a confirmation answer may carry its `log_index` and is logged as a
  record of kind `answer`; a key may be revoked with reason `rule_tightened`; a revoke record and a key row may carry
  `void_from_index`; anchors need two agreeing block-header sources; the tier is presented as the ledger's word.

## clp/1 draft, 2026-11-02

- The first draft of clp/1.

## lcp/1, 2026-10-22

- Version 1 of the Ledger Confirmation Protocol. lcp/1.1 (leaf layout 2: the trade's currency in one leaf, padding to
  a power of two of at least 16) followed within version 1.
