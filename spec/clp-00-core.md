# CLP-00. Counter Ledger Protocol (clp/1): core

| | |
|---|---|
| Document | clp-00, the core of clp/1 |
| Status | **Draft**: open for review and for trial implementations; it may still change before a first release |
| Version | 1.0-draft.1, 2026-11-02 |
| Name | "Counter Ledger Protocol"; the protocol identifier is `clp/1` |
| License | the text under CC BY 4.0, the schemas, examples, test vectors and tools under Apache-2.0 (`../LICENSE.md`) |
| Machine-readable form | `../schemas/clp.schema.json` (normative for shapes) |

## 1. Abstract

The Counter Ledger Protocol (clp/1) is an HTTP interface for services that keep a trader's record of Steam item
trades and serve inventories from a cache. A conforming server can be any or all of the following:

- an **inventory cache**: Steam's `IEconItems_440/GetPlayerItems` answered from a cache, with freshness metadata, a
  change feed, webhooks and batch reads;
- a **ledger**: a trader's book of accounts, trades, units (one item across its asset ids), deals, cost basis,
  disposals and corrections, portable as JSON Lines;
- a **valuation router**: backpack and item valuations from pluggable providers, where observed facts and
  opinions are kept in separate, labelled parts of the schema;
- a **notary**: signed, selectively disclosable trade statements in an append-only transparency log, anchored in
  public, and designed to be cosigned by independent witnesses (none runs yet, clp-05 §7);
- a **sharing hub**: consented, per-part sharing; k-anonymous aggregates; opt-in public profiles; a reviewed public
  dataset of account associations;
- an **offer assistant**: offer proposals with risk signals. A person always accepts an offer; the protocol has no
  accept operation.

The protocol is written so that a second ledger, a second notary or a second valuation provider can implement it
from these documents and the published schemas alone, and so that ledgers can check each other's records.

## 2. Status of this document

This is a **draft**. It describes an interface the reference implementation (the TF2 Price Assistant ledger) partly
serves today under other paths, and partly does not serve yet. Each endpoint table says which: **EXISTS** means the
reference implementation serves it today, **NEW** marks what is specified here first. Where the reference
implementation and this text disagree, this text describes the intended protocol and the difference is listed in the
chapter.

The notary wire format (statements, disclosures, the log, confirmation) is **lcp/1**, the Ledger Confirmation
Protocol (`lcp-1.md`). clp-05 incorporates it and writes down its one revision, lcp/1.1 (leaf layout 2, the answer's
`log_index`, a revoked key's `void_from_index`, the identity-bound Steam proof), which is what the reference
implementation runs; every lcp/1.0 record still verifies. Its domain-separation strings (`lcp/1/leaf`,
`lcp/1/statement`, ...) stay as they are.

Some core requirements below are not yet met by the reference implementation: it has no `/.well-known/counter-ledger`
document, its errors are `{"detail": ...}` rather than RFC 9457 problem documents, its 429 answers carry no
`Retry-After`, its public notary answers carry no ETag, and a withdrawn share answers 200 with `withdrawn: true`
rather than 410. They are listed in `../OPEN-ISSUES.md`.

## 3. Conformance

### 3.1 Requirements language

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED",
"NOT RECOMMENDED", "MAY" and "OPTIONAL" in these documents are to be interpreted as described in BCP 14 (RFC 2119,
RFC 8174) when, and only when, they appear in all capitals, as shown here.

### 3.2 Conformance classes

A server claims classes in its discovery document (§8). Each class is the set of requirements its chapter marks
with that class's name. A server MUST meet every requirement of each class it claims, and of `core`.

| class | chapter | what it means |
|---|---|---|
| `core` | clp-00, clp-01 §2–3, clp-10 | discovery, errors, pagination, limits, caching, the privacy baseline. Always claimed |
| `identity` | clp-01 | Steam OpenID sign-in, OAuth 2.1 authorization server, consents, API keys |
| `inventory` | clp-02 §4–7 | native inventory reads with freshness, batch, refresh |
| `inventory-compat` | clp-02 §3 | the GetPlayerItems-compatible paths |
| `feed` | clp-02 §8–9 | the change feed, SSE and webhooks |
| `records` | clp-03 | a book's records, corrections, audit, import and export |
| `valuation` | clp-04 §2–5 | the valuation endpoints |
| `provider` | clp-04 §6 | the provider interface (a provider claims this, not a ledger) |
| `notary` | clp-05 §2–6, §8 | lcp/1 issuing, the log, anchoring, verification |
| `notary-confirm` | clp-05 §5 | answering lcp/1 confirmation questions |
| `notary-witness` | clp-05 §7 | cosigning another log's checkpoints (a witness claims this) |
| `sharing` | clp-06 | sharing parts, aggregates, profiles, the shared-data feed |
| `associations` | clp-07 | the association dataset and its review |
| `offers` | clp-08 | offers, proposals, bot consent |

A **client** conforms when it meets the requirements addressed to clients ("a client MUST ...") of the classes it
uses. A **verifier** conforms when it implements clp-05 §6 exactly.

## 4. Terminology

- **Account**: a Steam account, named by its 64-bit SteamID written as a decimal string.
- **Asset id**: Steam's id of one item copy in one inventory. A trade, a market listing or an in-place change gives
  the item a new asset id; its **original id** stays.
- **Unit**: one item however many asset ids it had: the chain of its ids (clp-03 §4).
- **Book**: one user's ledger: their accounts and everything recorded about them. A book has one **owner**, the
  signed-in user who made it.
- **Owner**: the user a book belongs to. In clp-02 also the person in control of a Steam account.
- **Look**: what an item is for pricing and matching: defindex, quality, effect, killstreak tier, spells, paint and
  the rest (the `Look` model). Two copies with the same look are interchangeable to a trader.
- **Trade**: a completed Steam trade (`IEconService/GetTradeHistory`), or a non-Steam exchange a source reports.
- **Deal**: one exchange with one partner, made of one or more trades and events (a split trade, a brokered pair, a
  cash deal).
- **Basis**: what a unit cost when it came into the book; **proceeds**: what it brought when it left; a
  **disposal** is a unit leaving with its gain.
- **Correction**: the owner's word over a value the ledger derived, kept across every rebuild.
- **Fact**: something observed at a source, with the source and when it was read. **Opinion**: anything a model or
  a person concluded from facts. clp/1 never puts the two in one field (clp-04 §3).
- **Freshness**: when a cached copy was last confirmed against its source, from which source, and until when it may
  be treated as current.
- **Public data**: what Steam or another public site shows to anyone without the owner's credential. **Private
  data**: everything else a server knows about a user, including what it read with the user's own credential.
- **Share** (verb): a book's owner turning on a sharing part; (noun) a notary disclosure link.
- **Operator**: whoever runs a server. **Partner**: a third party with an API key or an OAuth client.
  **Provider**: a valuation service behind the router (clp-04). **Notary**: a server that signs statements and keeps
  a log (clp-05); also, in lcp/1 §8, a TLSNotary notary server. **Witness**: an independent party that cosigns a
  log's checkpoints.
- **k**: the minimum number of distinct ledgers an aggregate draws on (clp-06 §4).

## 5. Architecture

```
            Steam Web API / community            backpack.tf, marketplace.tf, other sources
                   │  (the only reads of Steam)          │
                   ▼                                      ▼
   ┌───────────────────────────── clp/1 server ─────────────────────────────┐
   │ inventory cache ── change feed ── webhooks/SSE      notary log ── OTS   │
   │        │                                              ▲    │           │
   │        ▼                                              │    ▼           │
   │ books (records, basis, corrections, audit) ── shares ─┘  witnesses     │
   │        │                       │                                       │
   │        │                 sharing hub ── k-anon aggregates, profiles,   │
   │        │                       │        association dataset            │
   │        ▼                       ▼                                       │
   │   valuation router ──► providers (provider #1: the price assistant)    │
   └────────────────────────────────────────────────────────────────────────┘
         ▲            ▲                ▲                     ▲
      the owner   partners (API key,  other ledgers       anyone with a share
      (session,   OAuth clients)      (lcp/1 confirm)     link (a verifier)
       OAuth)
```

The protocol separates three kinds of data and never lets one leak into another's answers (clp-10):

1. **public data** (what Steam and public sites show): served to anyone within limits, cacheable in shared caches;
2. **private data** (a book): served only to its owner, or to a client the owner granted, never cached in a shared
   cache;
3. **shared data** (rows of a book its owner turned on a part for): served only to approved partners, as rows that
   disappear when the part is turned off, and to users only as k-anonymous aggregates.

## 6. Versioning and extensions

### 6.1 Versions

- The protocol is `clp/1`. Paths carry the major version (`/v1/...`). A server MAY serve more than one major
  version at once, each under its own prefix.
- Minor revisions (`1.0`, `1.1`, ...) only add. A server lists the minor revisions it serves in discovery
  (`versions`). A client MUST NOT require a minor revision the server does not list.
- lcp/1 messages carry `v: 1` and keep lcp/1's own rules. A change to a signed message's bytes is a new lcp version,
  never a minor revision of clp/1.

### 6.2 Compatible changes

A minor revision MAY add: endpoints, optional request members, response members, enum values to an open enum,
problem types, registry entries, conformance classes. It MUST NOT remove or rename anything, change a member's type
or meaning, make an optional request member required, or change the bytes a signature covers.

Clients MUST ignore response members they do not know, and MUST accept values of an open enum (every union in the
TypeSpec that includes `string`) they do not know, treating them as "other". Servers MUST ignore request members they
do not know, except inside signed messages, where an unknown member is part of what the signature covers and MUST be
kept.

### 6.3 Extensions

- An extension is named `<registered-name>` (clp-11 §4.27) or, before registration, `x-<domain>-<name>` with a domain
  its author controls (`x-ledger.example-snapshots`).
- An extension MAY add members to a response, prefixed with its name and an underscore when it adds them to a core
  model (`x_ledger_example_snapshots_count`), endpoints under `/v1/ext/<name>/`, and values to open enums.
- An extension MUST NOT change the meaning of a core member, and MUST NOT relax a MUST of this specification. A
  server lists the extensions it serves in discovery (`extensions`).
- Registries (clp-11) take new values by the procedure each names; an unregistered value MUST be prefixed `x-`.

### 6.4 Deprecation

- A server that will stop serving an endpoint, a member or a value MUST announce it at least 180 days before (90
  days for a member of a NEW endpoint during this draft), by the `Deprecation` header (RFC 9745) on every response
  that uses it, a `Sunset` header (RFC 8594) with the date it stops, and a `Link` with `rel="deprecation"` to a
  human-readable note.
- After the sunset date the server SHOULD answer `410 Gone` with problem type `gone` for a removed endpoint.
- Deprecating anything in clp/1 itself takes a minor revision that marks it, and removal takes `clp/2`.

## 7. Encodings

- **JSON.** Request and response bodies are JSON (RFC 8259), UTF-8, unless an endpoint says otherwise. JSON Lines
  (`application/x-ndjson`, one JSON value per line, `\n`-terminated) for exports and datasets.
- **Identifiers.** SteamIDs, asset ids, trade ids, trade offer ids and every other 64-bit id are **strings** of
  decimal digits in every clp/1 model. The one exception is the GetPlayerItems-compatible body (clp-02 §3), which
  is Steam's and keeps Steam's numbers.
- **Amounts.** Keys are decimal strings with at most 6 decimal places (`KeysDecimal`); metal is whole scrap (9 scrap
  per refined, 3 per reclaimed); US money is whole cents. A value is never a JSON number with a fraction. A client
  MUST NOT parse an amount as a binary float when it adds amounts.
- **Times.** RFC 3339 with an offset (`2026-11-02T09:14:05Z`) everywhere except inside lcp/1 signed messages, which
  use Unix seconds as integers.
- **Canonical JSON** (for anything signed or hashed) is lcp/1's: clp-05 §2.1.
- **Example data.** Every example and test vector uses SteamIDs below `76561197960265728` (the first individual
  account), so they cannot name a real account; hosts under `.example` (RFC 2606); and ids that are made up.

## 8. Discovery

A server MUST serve `GET /.well-known/counter-ledger` (the `ServerConfiguration` model), anonymously, with
`Cache-Control: public, max-age=3600`. It names the protocol and minor revisions, the classes and extensions it
claims, its API base, the OAuth metadata (RFC 8414) when it claims `identity`, the lcp/1 discovery document when it
claims `notary`, the GetPlayerItems-compatible base when it claims `inventory-compat`, the schema bundle, the
providers it routes to, a security contact, and its documented limits. A server SHOULD also serve
`/.well-known/security.txt` (RFC 9116).

Example: [`examples/ServerConfiguration--reference.json`](../examples/ServerConfiguration--reference.json).

## 9. Pagination

- Lists are cursor-paginated: `?cursor=&limit=`. The answer is `{items: [...], next?}`; `next` is absent on the last
  page. Cursors are opaque (a client MUST NOT parse or build one) and SHOULD stay valid for at least 24 hours (feeds:
  clp-02 §8.2, longer).
- `limit` defaults to 100 and a server MAY cap it (it MUST accept at least 100 and SHOULD accept 1000 on feeds).
- Lists are ordered: by the order the endpoint names, else newest first. A list that a client walks to the end while
  items are added MUST NOT skip or repeat an item that existed when the walk began.
- `since` (an RFC 3339 instant) MAY be offered beside `cursor` for a first read; a cursor wins when both are sent.

## 10. Rate limits and quotas

- Limits are per credential (anonymous by client IP, API key, OAuth client and user) and per **policy**: a named
  family of endpoints (`read`, `inventory`, `valuation`, `notary-confirm`, `notary-verify`, `import`, `offers`). A
  server publishes each tier's policies in discovery (`limits`).
- Every answer of a limited endpoint SHOULD carry the IETF RateLimit fields (`RateLimit-Policy` and `RateLimit`, as
  in draft-ietf-httpapi-ratelimit-headers), and MUST carry `Retry-After` on a 429.
- A 429 uses problem type `rate-limited` with `retry_after`. A 503 caused by an upstream's limit (Steam's) uses
  `upstream-paused` with `retry_after`: it is not the caller's quota and MUST NOT count against it.
- **Upstream discipline.** A server MUST NOT turn a client's request into an unbounded number of Steam calls. Reads
  of Steam go through one limiter per upstream and per key, shared by every process of the server; a 429 from Steam
  pauses that gate, it never marks a key as bad.
- `GET /v1/quota` returns the caller's own remaining quota as a body, for clients that cannot read headers.

Reference values today: lcp/1 confirm 30/minute and 2,000/day per client IP, verify 60/5,000; API keys by subscription tier.

## 11. Errors

- Every 4xx and 5xx answer of a clp/1 endpoint carries an RFC 9457 problem-details body
  (`application/problem+json`, the `ProblemDetails` model), except the GetPlayerItems-compatible paths, which answer
  as Steam does (clp-02 §3.4).
- `type` is a URI from the problem-type registry (clp-11 §3); a server MAY serve it under its own origin
  (`https://ledger.example/problems/inventory-private`) and MUST keep the registered last segment, which is also
  `code`.
- `detail` is for people and MUST NOT carry private data of anyone but the caller, a secret, or a Steam key (even
  the caller's own).
- `steam_status` carries Steam's own status (EResult, or GetPlayerItems' status) when the problem came from Steam.
- `errors` lists per-member problems of a rejected body as JSON Pointers.

| status | when | problem types (clp-11 §3) |
|---|---|---|
| 400 | malformed request | `bad-request`, `bad-cursor` |
| 401 | no or bad credential | `unauthenticated`, `token-expired` |
| 403 | credential lacks a scope or consent; private data | `forbidden`, `scope-missing`, `consent-missing`, `inventory-private` |
| 404 | not found, or not visible to the caller (indistinguishable) | `not-found` |
| 409 | conflicts with the current state | `conflict`, `idempotency-conflict` |
| 410 | withdrawn share, sunset endpoint | `withdrawn`, `gone` |
| 412 | `If-Match` failed | `precondition-failed` |
| 413 | body or batch too large | `too-large` |
| 422 | well-formed but refused | `invalid`, `scope-refused`, `proof-refused`, `steam-key-sent` |
| 428 | `If-Match` or `Idempotency-Key` required | `precondition-required`, `idempotency-key-required` |
| 429 | the caller's limit | `rate-limited` |
| 502 | an upstream answered wrongly | `upstream-bad` |
| 503 | an upstream is paused or the server is | `upstream-paused`, `not-cached`, `unavailable` |

A server MUST answer `404 not-found`, never 403, for a private resource the caller may not know exists (another
user's book, a trade, an entry's owner view), so that existence does not leak.

## 12. Caching and conditional requests

- **Public answers** (inventories of public accounts, public associations, notary keys, entries, proofs, the
  discovery document) carry a strong `ETag` and `Cache-Control: public` with a `max-age` the endpoint sets, and
  answer `If-None-Match` with 304. Immutable things (a log record, a full feed page, a proof between fixed sizes)
  SHOULD be `max-age=31536000, immutable`.
- **Private answers** (anything under `/v1/me/`, anything a token's private scope unlocked, any answer that differs
  by who asks) MUST carry `Cache-Control: private, no-store` and `Vary: Authorization, Cookie`, end to end, through
  every proxy the operator runs. They MUST NOT be stored in a shared cache, a server-side query cache, or a
  service worker.
- An answer that a private scope could change (a private inventory copy served to its owner) MUST be private even
  when its content happens to equal the public one.
- Writes MAY take `If-Match` with the ETag of what the client read; a mismatch answers 412.

## 13. Idempotency

- A write that creates something (an import, a correction, a cash deal, a proposal, a move, a valuation that will
  be stored) MUST accept an `Idempotency-Key` header (draft-ietf-httpapi-idempotency-key-header), and the endpoints
  marked so in the TypeSpec MUST require it (428 without it).
- The server keeps a key with the request's fingerprint for at least 24 hours. A repeat with the same key and the
  same body answers what the first answered; the same key with another body answers 409 `idempotency-conflict`.
- Records also carry **natural keys** (clp-03 §8.3), so a record imported twice through two keys is still one
  record.

## 14. Security and privacy baseline

Every server, in every class: TLS 1.2 or later (1.3 RECOMMENDED) on every endpoint; HSTS; no credential in a URL
except the Steam-compatible `key` parameter (clp-02 §3.3); no secret in a log; the privacy rules of clp-10 §2.
clp-10 holds the security and privacy considerations of the whole protocol.

## 15. Document map

| document | covers |
|---|---|
| clp-00 (this) | abstract, status, conformance, terminology, versioning, encodings, discovery, pagination, limits, errors, caching, idempotency, deprecation |
| [clp-01](clp-01-identity.md) | identity and authorization |
| [clp-02](clp-02-inventory.md) | inventory: GetPlayerItems-compatible cache, freshness, change feed, webhooks |
| [clp-03](clp-03-records.md) | ledger records, corrections and audit, portable format |
| [clp-04](clp-04-valuation.md) | valuation partner API and providers |
| [clp-05](clp-05-notary.md) | notary: statements, log, anchoring, Steam proofs, witnesses, the verifier |
| [clp-06](clp-06-sharing.md) | sharing, aggregates, reciprocity, profiles, the shared-data feed |
| [clp-07](clp-07-associations.md) | account associations |
| [clp-08](clp-08-offers.md) | offers, proposals, bot consent |
| [clp-09](clp-09-interop.md) | interoperability: Steam, backpack.tf, marketplace.tf, counter.tf, other ledgers |
| [clp-10](clp-10-security-privacy.md) | security and privacy considerations |
| [clp-11](clp-11-registries.md) | registries |
| [clp-12](clp-12-conformance.md) | conformance test plan |

## 16. References

Normative: RFC 2119, RFC 8174 (requirements language); RFC 8259 (JSON); RFC 3339 (times); RFC 9110 (HTTP
semantics, ETags, conditional requests); RFC 9111 (caching); RFC 9457 (problem details); RFC 8594 (Sunset);
RFC 9745 (Deprecation header); RFC 6749, draft-ietf-oauth-v2-1, RFC 7636 (PKCE), RFC 8414, RFC 7009, RFC 7662,
RFC 7591, RFC 9449 (DPoP) (clp-01); RFC 9162 (Certificate Transparency 2.0, its Merkle tree), RFC 8032 (Ed25519),
C2SP tlog-checkpoint, signed-note, tlog-cosignature, tlog-witness (clp-05); the OpenTimestamps proof format;
lcp/1 (`lcp-1.md`); Standard Webhooks v1 (clp-02 §9); the W3C Server-Sent
Events section of the HTML standard.

Informative: draft-ietf-httpapi-ratelimit-headers; draft-ietf-httpapi-idempotency-key-header; RFC 9116
(security.txt); RFC 2606 (example domains); TLSNotary; the Steam Web API documentation (IEconItems_440,
IEconService); the tf2-sku string format used by tf2-automatic.
