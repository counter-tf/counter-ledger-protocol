# Open issues

What the draft has not settled. Each says what the draft assumes until it is decided. The chapters cite them as
"open issue Q-n"; the numbers have gaps where a question was settled or is not a question about the protocol.

## Settled

- **Q-1. The name.** Kept: the Counter Ledger Protocol (clp/1), with the Ledger Confirmation Protocol (lcp/1) as its
  notary format ([README](README.md#two-names-one-standard)).
- **Q-2. Licence and venue.** The specification text under CC BY 4.0, the schemas and tools under Apache-2.0, in this
  repository ([LICENSE.md](LICENSE.md)).

## Sharing

**Q-3. Sharing uses.** clp-06 splits each sharing part into two consents: `aggregate` (displays over at least three
sharers) and `pricing` (row-level use by approved partners' models). Should shared rows be allowed to move a
**public** estimate at all below three sharers per look? *Assumed: two consents, and no k rule on the pricing use.*

## Inventory

**Q-5. The GetPlayerItems-compatible endpoint.** Served at Steam's own path? Default staleness (`stale_after`): 1 hour
for evented accounts, 24 hours otherwise? *Assumed: yes, at Steam's path; those defaults.*

## Notary

**Q-7. Holding statements.** A new notary kind: "account A held these assets when read at T", selectively disclosable
(clp-05 §9). It needs an lcp/1 minor revision. *Assumed: proposed only.*

**Q-8. Witnesses.** Who runs independent witnesses, and how many cosignatures should a verifier require? A witness run
by the operator of the log is never independent (clp-05 §7.2, clp-09 §4). *Assumed: one independent witness
recommended for heads older than a day; none required. None runs yet.*

**Q-9. Recording which ledger confirmed a `double_ledgered` revision** (`confirmed_by`, clp-05 §7.3): add it as an
lcp/1 minor extension? *Assumed: yes, proposed.*

**Q-20. The log origin.** The reference log's origin is `tf2-price-assistant/assured`. A ledger of its own at
`ledger.counter.tf` would start a new log under a new origin (old entries stay valid under the old one). *Assumed: at
that move, with both logs published.*

## Offers

**Q-10. Declining and sending.** clp/1 has no decline and no "send a new offer to a third party" scope (only `cancel`,
`resend`, `move`; never accept). Should declining an incoming offer, or sending a drafted offer, ever become an
opt-in scope? *Assumed: no.*

## Valuation

**Q-11. Latency targets.** Proposed p50/p95: a cached pack 150/400 ms, 100 items 100/300 ms, a provider call
80/250 ms, a router deadline of 800 ms. *Assumed: proposals.*

**Q-12. Third-party providers.** Open the provider registry to other pricing services (with probation), and show
their opinions as `alternatives`? *Assumed: open, operator-approved.*

## Identity and access

**Q-13. The ledger as an identity provider.** A clp/1 ledger may issue OpenID Connect identities that other services
sign in through (clp-01 §4.3). *Assumed: yes.*

**Q-14. Scope granularity.** The draft's scopes are coarse (`ledger:read` covers accounts, holdings, trades, basis).
Finer ones would let a widget read holdings without costs. *Assumed: coarse in 1.0; finer ones in a minor revision.*

## Data

**Q-16. The association dataset's licence and display.** Publish counted account associations as open data, with
provenance? *Assumed: public, open data with attribution.*

**Q-17. Exports carry partners' SteamIDs.** A book's export includes its counterparties' public SteamIDs (the owner
already holds them), with a warning. *Assumed: kept.*

**Q-18. Erasure and the notary log.** Erasing a book deletes everything but the log's salted statements, which name
no one and cannot be removed without breaking the log. *Assumed: acceptable.*

## Process

**Q-19. The conformance suite.** Only the offline checks exist (the vectors, an independent verifier, schema
validation). Build the black-box suite of clp-12, here, beside the specification? *Assumed: later.*

**Q-21. The API definition.** The schema bundle is generated from the reference implementation's API definition
(TypeSpec, emitted as OpenAPI 3.0), which is not in this repository yet. *Assumed: added in a later draft.*

**Q-22. Where the reference implementation falls short of this text.** Today it serves no `/.well-known/counter-ledger`
document (clp-00 §8); its errors are `{"detail": ...}`, not RFC 9457 problem documents (clp-00 §10); its 429 answers
carry no `Retry-After` (clp-00 §11); its public notary answers carry no ETag (clp-00 §12); a withdrawn share answers
200 with `withdrawn: true` instead of 410 (clp-05 §6 step 18); its notary paths sit under `/api/v1/assured/` rather than
`/v1/notary/` (clp-05 §11); it reaches `double_ledgered` only between books it keeps itself (clp-05 §7.3); and two of
its issuing rules are looser than clp-05 §2.4 says (an OpenID sign-in counts whenever it happened; a page whose key
record was removed qualifies on the account's own inventory evidence). *Assumed: the implementation moves to the text,
except where a later draft changes the text.*
