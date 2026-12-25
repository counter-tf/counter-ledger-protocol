# CLP-12. Conformance test plan

*clp/1, draft. What a test suite checks before a server, a client, a provider, a witness or a verifier may claim
conformance. Each test has an id, the class it belongs to, what it does, and what passes. "Today" says what exists in
this repository to run it.*

## 1. How the suite runs

- **Black box** against a server under test (`SUT`), from its discovery document: the suite reads
  `/.well-known/counter-ledger`, runs the tests of each claimed class, and reports per test `pass`, `fail` or
  `n/a`.
- **Fixtures**: the suite brings its own synthetic data: the notary vectors (`test-vectors/notary/`), the examples
  (`examples/`), and a **fake Steam** (a local HTTP server answering GetPlayerItems, GetTradeHistory,
  GetTradeOffers, GetPlayerSummaries from fixtures, including Steam's failure shapes: 5xx, `result`-less 200s, 429,
  status 15). A SUT that can be pointed at an upstream base URL is tested end to end; one that cannot is tested on
  what it serves.
- **Accounts**: test users and SteamIDs from the documentation range (below 76561197960265728). A SUT under test
  MUST accept a configuration that signs these in without Steam (a test-only OpenID stub), and MUST refuse that
  configuration in production.
- **No live Steam calls** from the suite, ever.

## 2. Offline checks (any implementation, no server)

In this repository: `npm test` runs `node tools/verify-vectors.mjs`; `node tools/check-examples.mjs` checks the examples.
The "today" column says whether this repository holds the check.

| id | checks | passes when | today |
|---|---|---|---|
| T-SCHEMA-1 | every example validates against its schema | `tools/check-examples.mjs` exits 0 (60 documents) | yes |
| T-SCHEMA-2 | the schemas are not vacuous | every file in `examples/invalid/` is refused (4) | yes |
| T-SCHEMA-3 | the reference implementation's TypeSpec compiles and the bundle is current | succeeds; regenerating `schemas/clp.schema.json` changes nothing | no (the reference implementation's; not in this repository) |
| T-VEC-1 | the vectors match the reference implementation | the reference implementation's generator, run in check mode, exits 0 | no (the reference implementation's) |
| T-VEC-2 | an independent verifier accepts them, and refuses every `invalid.json` and `revocation.json` case with its step's reason | `tools/verify-vectors.mjs` exits 0 (100 checks) | yes |
| T-VEC-3 | the three reference verifiers agree (clp-05 §6) | a differential fuzz of the three and of the canonical encoder finds 0 disagreements | no (the reference implementation's) |
| T-CTL-1 | a borrowed Web API key, a pasted or unvalidated session, or a proof made by another account's session yields no signed record or tier | the reference implementation's tests refuse each case | no (the reference implementation's) |
| T-CTL-2 | `double_ledgered` needs two operators; a self-trade earns no tier | the reference implementation's tests refuse both | no (the reference implementation's) |
| T-VEC-4 | lcp/1's appendix vector is unchanged | the appendix vector in `lcp-1.md` still verifies | no (the reference implementation's test) |

## 3. Core (`core`)

| id | test | passes when |
|---|---|---|
| T-CORE-1 | discovery | `/.well-known/counter-ledger` validates as `ServerConfiguration`, lists `core`, anonymous, `Cache-Control: public` |
| T-CORE-2 | problem details | for each forced error (bad cursor, missing scope, unknown id, oversize batch, rate limit), the status matches clp-00 §11 and the body validates as `ProblemDetails` with a registered `code` |
| T-CORE-3 | existence does not leak | another user's trade, entry or book answers 404 with the same body as a random id |
| T-CORE-4 | pagination | walking a list while items are added neither skips nor repeats an item that existed at the start; `next` absent on the last page |
| T-CORE-5 | private caching | every `/v1/me/...` answer and every token-scoped private answer has `Cache-Control: private, no-store` and `Vary` naming Authorization and Cookie; a shared cache in front of the SUT stores none of them |
| T-CORE-6 | rate limits | exceeding a policy answers 429 with `Retry-After` and `rate-limited`; RateLimit fields present when claimed |
| T-CORE-7 | idempotency | a create repeated with the same key and body returns the first result; with another body, 409 `idempotency-conflict`; without a key where required, 428 |
| T-CORE-8 | unknown members | a request with extra members succeeds; responses with extra members are accepted by the suite's strict client |
| T-CORE-9 | deprecation | a deprecated endpoint (the SUT's test hook) sends `Deprecation`, `Sunset` and a `Link rel=deprecation` |
| T-CORE-10 | no public ids | a crawl of every anonymous endpoint finds no site account id, key id, Discord id, email or IP pattern |

## 4. Identity (`identity`)

| id | test | passes when |
|---|---|---|
| T-ID-1 | metadata | RFC 8414 document validates; only `code`; `S256` only |
| T-ID-2 | PKCE | an authorize without PKCE, or with `plain`, is refused |
| T-ID-3 | refresh rotation | a spent refresh token used again revokes the grant |
| T-ID-4 | scopes enforced | each scope's endpoints answer 403/404 without it, 200 with it; a per-account scope covers only its accounts |
| T-ID-5 | accept is never a scope | asking `accept` or `offers:accept` is refused `scope-refused` at authorize and at registration |
| T-ID-6 | revocation | revoking a consent stops the next request within 60 s (and the next step of a running bot batch) |
| T-ID-7 | pairwise subjects | two clients see different `sub`s for one user |
| T-ID-8 | Steam OpenID | a forged assertion (no `check_authentication`, wrong `return_to`, wrong `op_endpoint`, `claimed_id != identity`, trailing garbage after the id, an unsigned field, a stale or reused `response_nonce`) is refused; a callback without the browser's `state` gets 400 and no `Set-Cookie`; a login on a signed-in browser links and merges nothing. |
| T-ID-9 | Steam keys refused | a 32-hex key as a bearer token or `key` is refused `steam-key-sent` and appears in no log the suite can read |

## 5. Inventory (`inventory-compat`, `inventory`, `feed`)

| id | test | passes when |
|---|---|---|
| T-INV-1 | byte-compatible items | for a fixture inventory read through fake Steam, the compatible body's `items` deep-equal Steam's (types included) |
| T-INV-2 | no additions without `clp_meta` | the compatible body has no member Steam's lacks; with `clp_meta=1`, exactly `result.clp` is added |
| T-INV-3 | status mapping | private → 200/15; invalid steamid → 200/8; unknown → 200/18; never read → 503/2 with `Retry-After` |
| T-INV-4 | Steam's failures absorbed | fake Steam answering 5xx, a `result`-less 200, 429: the SUT serves the last copy, `seen_at` unchanged, `checked_at` moved, no error passed through |
| T-INV-5 | private confirmed | a single status 15 does not flip the copy; repeated ones do; the public copy stops being served |
| T-INV-6 | freshness headers | every inventory answer has the five headers and they agree with the body |
| T-INV-7 | ETags | `If-None-Match` with the current tag answers 304; the tag changes exactly when the snapshot does |
| T-INV-8 | batch | a mixed batch (changed, unchanged, private, unknown) answers each slot as the single read would |
| T-INV-9 | privacy | a copy from `owner_credential` is never returned to another caller, never on the public feed, never counted publicly; with the owner's `inventory:read` grant it is, with `private_copy: true` and `no-store` |
| T-INV-10 | refresh | a refresh answers 202 at once; repeated refreshes collapse; the result appears on the feed |
| T-FEED-1 | cursor order | the feed is totally ordered; cursors are stable across reads |
| T-FEED-2 | resume | resuming from any page's cursor, an SSE `Last-Event-ID`, or `freshness.cursor` loses no change |
| T-FEED-3 | apply equals read | applying an account's changes from snapshot S to S' to the copy at S gives the copy at S' |
| T-FEED-4 | webhooks | deliveries carry valid Standard Webhooks signatures; a failing receiver gets retries; a private-range URL is refused |
| T-FEED-5 | retention | a cursor older than retention answers 410 `gone` |
| T-INV-11 | seen | `seen` answers match the fixture's public observations; a private account answers exactly as an unobserved one; the answer's signature verifies with the record key |

## 6. Records (`records`)

| id | test | passes when |
|---|---|---|
| T-REC-1 | owner isolation | user B's token never reads user A's book by any id (404) |
| T-REC-2 | uploads are self-reported | a trade uploaded with bytes equal to a crawled one keeps `source: upload` and is never notarised |
| T-REC-3 | export round trip | export → import into an empty book on a second SUT → export again: facts and the owner's word equal (derived records may differ, labelled) |
| T-REC-4 | idempotent import | importing the same file twice (two keys) adds nothing the second time; natural-key conflicts are reported, not merged silently |
| T-REC-5 | corrections never delete | a correction then an undo leaves both in the audit log; a rebuild keeps the correction applied |
| T-REC-6 | gifts are the owner's word | a one-sided fixture trade is `unclassified_*` until corrected |
| T-REC-7 | eras are half-open | an event at a mark's instant falls in the era the mark opens |
| T-REC-8 | audit append-only | no endpoint changes or removes an audit record |
| T-REC-FETCHED | fetched beats uploaded | a trade uploaded first and then fetched takes the fetched page's partner, assets and batch, the replaced values kept for audit, and is notarised; an upload after the fetch changes nothing |
| T-REC-UPLOAD | uploads need control | an upload for an account the book only claims (unverified, no stored sign-in) is refused and stores nothing |
| T-REC-CLASS | descriptions | an uploaded description of a class never names it in a notarised fact, and a fetched one replaces it |

## 7. Valuation (`valuation`, `provider`)

| id | test | passes when |
|---|---|---|
| T-VAL-1 | facts and opinion apart | every item has `facts` and (unless pending) `opinion`; no number in `facts` comes from the provider (the suite's fake provider returns sentinel values that must appear only in `opinion`) |
| T-VAL-2 | sales are facts | a fixture with a round trip (A→B→A) produces no `sale` verdict; a settled arm's-length change does |
| T-VAL-3 | one value | totals count every item; untradable items are 0 and counted |
| T-VAL-4 | providers see looks only | the fake provider's received requests contain no steamid, asset id, original id or basis |
| T-VAL-5 | deadline | a slow fake provider is cut at the deadline; the answer arrives without it |
| T-VAL-6 | latency (report, not pass/fail) | p50/p95 of the §5.2 rows, published |
| T-PROV-1 | provider interface | a provider's `value`, `health`, `rates` validate; signed answers verify |

## 8. Notary (`notary`, `notary-confirm`, `notary-witness`)

| id | test | passes when |
|---|---|---|
| T-NOT-1 | vectors | the SUT's verifier (`POST /v1/notary/verify`) accepts `disclosure-a.json` and `disclosure-b-rev2.json` given `keys.json`, and refuses `disclosure-b-tampered.json` with the registered reason |
| T-NOT-2 | issuing | for a fixture trade crawled from fake Steam for a verified account, the SUT issues an entry whose statement validates, whose signature verifies with its published key, and whose shared facts (disclosed by the owner) equal the fixture's |
| T-NOT-3 | no ids in public | entries, records, heads and proofs contain no steamid, trade id or asset id |
| T-NOT-4 | log | every record's leaf is in the log; inclusion proofs verify to signed checkpoints; consistency proofs between every pair of heads the suite saw verify |
| T-NOT-5 | append-only | heads seen across the run are consistent; a withdrawal adds a record and the share answers 410 |
| T-NOT-6 | keys | a rotation logs `retire` then `new`; old entries still verify; a revocation voids later records only |
| T-NOT-7 | anchoring | each day's head has an `.ots` whose digest is the head's note hash; pending until attested |
| T-NOT-8 | confirmation | a question about a held, opted-in trade answers `holds` with correct `matches`; an opted-out held trade and an unknown trade answer identically (byte-equal apart from `at` and `sig`) |
| T-NOT-9 | Steam proofs | a fixture TLSNotary presentation (from the suite's fake Steam) raises the tier; a proof from an unregistered notary does not |
| T-WIT-1 | witness | the SUT witness cosigns a consistent checkpoint, refuses a fork at the same size and a smaller size, and its cosignature verifies as `cosignature/v1` |
| T-VER-1 | a verifier | an independent verifier passes T-VEC-2 and refuses every mutation the suite makes to the vectors (a flipped salt bit, a wrong index, a shortened path, a changed statement member, a key outside its window) |
| T-NOT-CANON | one byte string | the SUT's verifier, given the vectors' text with a number written `1.0`, `1e9` or `-0`, a duplicate key, an index `3.9` or `"3"`, uppercase or trailing-garbage hex, or an unknown member in a fact, answers invalid; its canonical bytes equal Python's, Node's and the browser's for every input of the reference implementation's differential fuzz, which finds no disagreement. |
| T-NOT-NOTE | signed notes | a checkpoint whose log signature has non-canonical base64, another log's origin line, or an inclusion proof at another size than the head's is refused |
| T-NOT-OTS | anchoring | a head whose calendar names a block whose header lacks the proof's Merkle root is `claimed`, never `attested`, and shows no block; with no header source configured nothing is `attested` |
| T-NOT-SPLIT | split view | a client that saw a head of size n is shown another root at n, or a larger head with no valid consistency proof from it: it reports a split view |
| T-NOT-SCAN | scans | an inventory uploaded "for" the counterparty raises no entry to `other_side_seen`; the SUT's own fetch of it does |

## 9. Sharing and associations (`sharing`, `associations`)

| id | test | passes when |
|---|---|---|
| T-SHR-1 | off by default | a new book shares nothing; no row of it reaches the shared feed or an aggregate |
| T-SHR-2 | k | with 2 other sharing ledgers a look shows nothing; with 3 it opens; when one stops, it hides at once; the viewer's own trades never change an answer |
| T-SHR-3 | merged by associations | 3 books whose accounts an accepted association links count as 1 |
| T-SHR-4 | uses | a part shared with `aggregate` only never appears on the shared feed; with `pricing` only, never in an aggregate |
| T-SHR-5 | tombstones | turning a part off emits a tombstone for each of its rows on the feed |
| T-SHR-6 | profiles | an unticked row is absent from the public profile at the next read; no answer carries an id |
| T-ASC-1 | review | a suggestion never counts until a reviewer accepts it; code paths cannot accept |
| T-ASC-2 | time | a link counts only inside its window |
| T-ASC-3 | provenance | public answers never carry the suggester, reviewer, note or reason |
| T-ASC-4 | export | the export equals the paged dataset; a withdrawn one is exported with `standing: withdrawn` |

## 10. Offers (`offers`)

| id | test | passes when |
|---|---|---|
| T-OFF-1 | no accept | no endpoint, scope, consent, rule or batch accepts (the suite tries each documented path and every guessable one) |
| T-OFF-2 | consent per action | cancel/resend/move without the account's live scope answer 403 `consent-missing` and the fake bot received nothing |
| T-OFF-3 | revocation mid-batch | revoking during a batch stops the next step |
| T-OFF-4 | act on a third-party offer | answers `refused`, and the fake bot received nothing |
| T-OFF-5 | risk in words | a partner's risk carries words and the bans it rests on |

## 11. Reporting

A conformance report lists the SUT's discovery document, each test's result, the suite's version and the fixture
hashes. A server may say "conforms to clp/1 <classes>" only with a passing report for those classes under the
current suite. The reference implementation has not run this suite: only the offline checks (§2) exist today; the
suite itself is open issue Q-19.
