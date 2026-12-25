# The Ledger Confirmation Protocol (lcp/1)

*Version 1, 2026-10-22. An open standard; the TF2 Price Assistant's ledger (bp.counter.tf) is its first
implementation. Its messages are in the JSON Schema bundle, [`schemas/clp.schema.json`](../schemas/clp.schema.json),
under `LedgerConfirmation.*`. Where this text and [clp-05](clp-05-notary.md) differ on canonical JSON, clp-05 §2.1
governs (it names the profile exactly; no signed byte changed).*

*This is lcp/1.0 as first written, kept as the record of what the earliest entries follow. What the reference
ledger runs today is lcp/1.1, written down in [clp-05](clp-05-notary.md), and clp-05 governs wherever the two differ:
leaf layout 2 (a statement with `"layout": 2`, every key and metal in one `asset.currency` leaf, padding to a power of
two of at least 16; §2 below describes layout 1, which still verifies), the `log_index` a "holds" answer signs, the
`revoke_index` and `void_from_index` of a revoked key, and the Steam proof's request (§8.1 below is superseded: the
reference ledger refuses a proof made with a Web API key and accepts only the identity-bound request of clp-05 §8).*

A trade ledger keeps people's trade records. This protocol lets any ledger:

1. **commit** to a trade without revealing it: a signed statement naming a salted Merkle root of the trade's facts;
2. let the trade's owner **disclose** any subset of those facts, verifiable by anyone with the ledger's public key;
3. **prove** that every statement it ever signed sits in an append-only log, consistent over time and anchored in
   public, so it cannot quietly rewrite or backdate a record;
4. **confirm** another ledger's record: "do you hold trade X with these facts?", answered with a signed yes or no
   that reveals nothing more.

The key words MUST, MUST NOT, SHOULD and MAY are as in RFC 2119.

## 1. Encodings

- **Canonical JSON.** (clp-05 §2.1 governs: keys are sorted by UTF-16 code units, as JavaScript sorts strings, which
  differs from code point order outside the Basic Multilingual Plane.) Object keys sorted, no whitespace, UTF-8, non-ASCII written as itself, the JSON
  escapes of RFC 8259 otherwise (lowercase `\u00xx` for control characters). Numbers MUST be integers within 2^53;
  64-bit ids, decimal amounts and anything else MUST be strings. (Python: `json.dumps(v, sort_keys=True,
  separators=(",", ":"), ensure_ascii=False)` matches only for keys inside the Basic Multilingual Plane; JavaScript: `JSON.stringify` over objects with sorted keys.)
- **Hashes** are SHA-256. Byte strings in JSON are lowercase hex unless a field says base64.
- **Signatures** are Ed25519 (RFC 8032), 64 bytes.
- **Times** inside signed statements are Unix seconds (integers); elsewhere ISO 8601 with an offset.

## 2. The record

### 2.1 Facts

A trade is a set of labelled **facts**: `label -> value`. A ledger MUST include the facts both parties' ledgers would
build identically from the platform's answer (the **shared facts**), and MAY add its own readings under other
prefixes, labelled as its own.

Shared facts for a Steam trade (from `IEconService/GetTradeHistory`):

| label | value |
|---|---|
| `trade.id` | the trade id, string |
| `trade.time` | `time_init`, integer |
| `trade.status` | `status`, integer (only 3, complete, SHOULD be committed) |
| `trade.escrow_end` | `time_escrow_end`, when present |
| `party.lo`, `party.hi` | the two steamids, ordered numerically |
| `asset.<n>` | `{dir: "lo>hi" \| "hi>lo", appid, assetid, new_assetid, classid, instanceid, amount}`, all strings; `<n>` numbers the assets from 0 in (appid, assetid) numeric order |

Labels MUST NOT contain identifiers (an asset id in a label would be disclosed with any fact about that asset).
Other prefixes in use: `look.<n>` (the ledger's reading of asset n's look), `orig.<n>` (its original id),
`deal.summary`, `deal.terms` (off-platform terms, the owner's word), `source.raw_sha256`.

### 2.2 Salts, padding, leaves, root

- Each entry has a **secret** of at least 32 random bytes, kept by the ledger. Never published.
- `salt(label) = HMAC-SHA256(secret, label)`.
- **Padding:** facts `pad.0`, `pad.1`, ... with value `hex(HMAC-SHA256(secret, "pad-value/<i>"))[:32]` are added
  until the count is a multiple of 8. Padding is never disclosed.
- `leaf(label) = SHA-256(0x00 || "lcp/1/leaf\0" || salt(label) || canonical([label, value]))`.
- **Order:** leaves are ordered by their salts (bytewise), so an index reveals nothing about other labels.
- **Root:** the RFC 9162 §2.1.1 Merkle tree hash over the ordered leaves (`MTH({}) = SHA-256("")`, one leaf is its
  own hash, interior `SHA-256(0x01 || left || right)`, split at the largest power of two below n).

A per-leaf salt makes each leaf a hiding commitment: a steamid or a time is guessable, a 256-bit salt is not.

### 2.3 The statement

```
{ "v": 1, "kind": "entry", "id": <entry id>, "rev": <1, 2, ...>, "key": <key id>,
  "tier": "ledger_assured" | "other_side_seen" | "double_ledgered" | "steam_proven",
  "source": "IEconService/GetTradeHistory", "fetched_at": <s>, "issued_at": <s>, "first_issued_at"?: <s>,
  "backfilled": <bool>, "control"?: ..., "steam"?: <backing, section 8>, "n": <leaves>, "root": <hex> }
sig = Ed25519(record key, "lcp/1/statement\0" || canonical(statement))
```

- `fetched_at` is when the ledger fetched the trade (its word). `issued_at` is when this revision was signed and
  logged: the log vouches for the entry from then on. `backfilled` MUST be true when the two are more than a day
  apart, and a verifier SHOULD date the entry by `issued_at` of its first revision.
- A **revision** (`rev` + 1) re-signs the entry with a higher tier, or new facts under the same secret (a new root).
  It never replaces the earlier statement in the log. The one lower revision: a `steam_proven` entry whose proofs
  stop counting (section 8: a notary revoked) is re-signed at the tier its other evidence supports.
- The statement MUST NOT name a party, an account or an id.

**Tiers**, weakest first:

| tier | the ledger asserts |
|---|---|
| `ledger_assured` | it fetched the trade from the platform itself, with the account's own credential, for an account whose control it verified |
| `other_side_seen` | its own scans of public data saw the counterparty hold one of the trade's items on their side of it; the counterparty is not named |
| `double_ledgered` | the counterparty's own ledger book holds the same trade with the same shared facts, and that book opted in |
| `steam_proven` | a TLSNotary proof of the platform's own answer for this trade, from notaries in its registry (section 8), discloses facts equal to the shared facts; `steam` names the proofs and what backs them |

### 2.4 Disclosure and verification

```
{ "statement": {...}, "sig": <hex>,
  "disclosed": [ { "label", "value", "salt": <hex>, "index": <int>, "path": [<hex>, ...] } ] }
```

A verifier:

1. finds `statement.key` among the ledger's keys (§4) and checks `issued_at` lies in its window and before any
   revocation;
2. checks `sig` over `"lcp/1/statement\0" || canonical(statement)`;
3. for each disclosed fact: recomputes its leaf with the given salt, walks `path` (RFC 9162 §2.1.3.2) from `index`
   in a tree of `n` leaves, and requires the result to equal `root`;
4. optionally checks the entry's log inclusion (§3) and the head's anchor.

A disclosure MAY travel in a URL fragment (`#p=<base64url canonical JSON>`) so it never reaches a server.

## 3. The log

- Every signed record a ledger issues (each entry revision, each withdrawal of a share, each revocation, each key
  event) is a leaf: `SHA-256(0x00 || canonical({"statement": ..., "sig": <hex>}))`, in an RFC 9162 tree, appended
  in order and never changed or removed.
- **Checkpoints** (C2SP `tlog-checkpoint`): `<origin>\n<tree size>\n<base64 root>\n`, as a C2SP signed note
  signed by the ledger's **log key** (separate from its record key). The note's key name is the origin. A ledger
  SHOULD sign a checkpoint whenever its log grows and at least daily while it does.
- **Proofs**: inclusion (RFC 9162 §2.1.3) and consistency (§2.1.4) between any two tree sizes.
- **Anchoring**: a ledger SHOULD anchor a checkpoint at least daily where it cannot edit it. This implementation
  submits `SHA-256(signed note)` to OpenTimestamps calendars and publishes the `.ots` proof, pending and then
  Bitcoin-attested. Anyone can run `ots verify` on it, or compare the Merkle root it claims with the block's.
- **Withdrawal** of a share is a log record `{v, kind: "withdraw", id: <share id>, entry, at, key}`; revocation of an
  entry `{v, kind: "revoke", id: <entry id>, reason, at, key}`. Both are signed by the record key.

What the log buys: a record cannot be issued now and claimed earlier (its inclusion goes to an anchored head); two
people cannot be shown different records under one id (heads are consistent); a record cannot be silently deleted.
What it does not buy: the ledger can still lie at the moment it fetches. A second ledger's independent fetch
(`double_ledgered`) narrows that; a zkTLS proof (`steam_proven`, section 8) moves the trust to the proof's notaries.

## 4. Keys

```
{ "key_id", "purpose": "record" | "log", "alg": "Ed25519", "public": <base64 32 bytes>,
  "not_before", "not_after"?, "revoked_at"?, "revoked_reason"?, "note_verifier"? }
```

- One record key and one log key are current at a time. **Rotation** sets `not_after`; the old key still verifies
  what it signed inside its window. **Revocation** sets `revoked_at` (the compromise time); records logged under it
  after that are void, and the log's order is what makes "before" provable.
- Every key event is a log record `{v, kind: "key", id, event: "new" | "retire" | "revoke", purpose, alg, public, at,
  key}`, a new or retiring key signing its own.
- A log key's `note_verifier` is its C2SP signed-note verifier string (`<name>+<key hash hex>+<base64(0x01 ||
  key)>`).

## 5. Confirmation

### 5.1 The question

```
POST <base>/confirm
{ "v": 1, "nonce": <32 random bytes, hex>, "probe": <hex>, "facts": [ { "label", "digest": <hex> } ] }

probe  = SHA-256("lcp/1/probe\0" || canonical([trade id, party.lo, party.hi]))
digest = SHA-256("lcp/1/fact\0" || nonce || canonical([label, value]))
```

The question names the trade by its probe, never its id, and each fact by a digest bound to the question's nonce.
An asker SHOULD ask only about shared facts (`trade.*`, `party.*`, `asset.*`) and SHOULD ask only a ledger it has
reason to think holds the trade (the counterparty said so): a ledger that does not hold it learns the probe, which
a party who already knows both steamids could search for.

### 5.2 The answer

```
{ "statement": { "v": 1, "kind": "answer", "nonce", "probe", "holds": <bool>, "matches"?: { <label>: <bool> },
                 "at": <s>, "key": <record key id> },
  "sig": Ed25519(record key, "lcp/1/statement\0" || canonical(statement)) }
```

- `holds` is true only when the answering ledger holds an entry whose probe is the question's and whose book opted
  in to confirming. Then `matches` says, per asked shared label, whether the digest of its own value equals the
  asker's. Never a value.
- A ledger that holds the trade for a book that did not opt in MUST answer exactly as for a trade it never saw:
  `holds: false`, no `matches`.
- The asker checks the signature with the answering ledger's published keys and that `nonce` and `probe` are its
  own; an answer cannot be replayed to another question.
- A ledger SHOULD rate-limit questions.

## 6. Endpoints

Under a ledger's base URL (`/api/v1/assured` here); discovery at the site root.

| | path | |
|---|---|---|
| GET | `/.well-known/ledger-confirmation` | the endpoint URLs and the log origin |
| GET | `/.well-known/assured-keys.json`, `/keys` | the key set |
| GET | `/checkpoint` | the newest signed note (text/plain) |
| GET | `/heads`, `/heads/{size}/ots` | recent heads and their anchors; an anchor's `.ots` |
| GET | `/entries/{id}` | an entry's revisions and log records, its inclusion in the newest head and in its earliest anchored head; never a fact |
| GET | `/proofs/inclusion?index=&tree_size=` | an inclusion proof |
| GET | `/proofs/consistency?first=&second=` | a consistency proof |
| POST | `/confirm` | §5 |
| GET | `/.well-known/assured-notaries.json`, `/notaries` | the notary registry and policy (§8) |

## 7. Privacy requirements

A conforming ledger MUST NOT publish, in any statement, log record, proof or answer, a party, an account, a trade id
or an asset id; MUST NOT disclose a counterparty's identity on a share without that counterparty's consent, checked
whenever the share is served; and SHOULD warn an owner that disclosing an asset id or original id can re-identify
the counterparty through public item history.

## 8. Steam proofs and the notary registry

*Added 2026-10-23. A ledger that issues no `steam_proven` entries MAY skip this section.*

### 8.1 The proof

*Superseded by clp-05 §8: the reference ledger refuses the key-shaped request below, because a key never says whose it
is, and accepts only the identity-bound request clp-05 §8 describes. The text is kept as written in lcp/1.0.*

A **Steam proof** is a TLSNotary (v0.1.0-alpha.15, MPC-TLS) presentation of one HTTPS exchange with
`api.steampowered.com`: `GET /IEconService/GetTradeStatus/v1/?key=<32 hidden bytes>&tradeid=<id>&get_descriptions=false`
and its `200` answer. The key is the only hidden part of the request. The response discloses the JSON skeleton and
the trade's `tradeid`, `time_init`, `status`, `time_escrow_end`, `time_mod`, each asset's `appid`, `contextid`,
`classid`, `instanceid`, `amount`, and optionally `steamid_other` and the asset ids. A verifier MUST check the
notary's signature, the server's certificate chain under the Mozilla roots, the server name, the request's shape, and
that the response holds exactly one trade whose id is the request's. The reference implementation pins its verifier
(by commit).

The proof says *some* key the platform answered got this answer at the session's time. It never names the key's
owner: a ledger MUST tie the entry to its account by its own proof of control (§2.3 `control`) and accept a proof only
from that account's owner.

A ledger raises an entry to `steam_proven` only when the proof's facts equal the entry's shared facts, read from the
entry's account's side (its `assets_given` are the account's outgoing assets).

### 8.2 The registry

A notary is named by its compressed SEC1 secp256k1 public key (hex). A ledger publishes every notary it accepts or
did:

```
{ "protocol": "lcp/1", "policy": { "k", "labels", "server_name", "tlsn" },
  "notaries": [ { "id", "alg": "secp256k1", "public", "operator", "operator_kind": "us" | "independent", "runs",
                  "software", "endpoint"?, "tee"?: { "kind", "measurement", "quote"?, "build"?, "verified_at"?,
                  "verified_by"? }, "not_before", "not_after"?, "revoked_at"?, "revoked_reason"?,
                  "first_index", "log_index" } ] }
```

Every change is a log record (§3) signed by the record key:
`{v, kind: "notary", id, event: "add" | "update" | "retire" | "revoke", alg, public, operator, operator_kind, runs,
software, endpoint?, tee?, not_before, not_after?, compromised_at?, reason?, at, key}`.

### 8.3 The policy

A proof **counts** when its notary is in the registry, its session time lies in `[not_before, not_after)`, and, for a
revoked notary, the session is before `revoked_at` *and* the revision naming the proof precedes the revocation
record in the log (a compromised key can sign any session time, never an earlier log index).

The statement's `steam` says what backs the entry:

```
{ "by": "ours" | "independent" | "k_of_n" | "tee", "ours": <bool>, "independent": <distinct independent operators>,
  "tee": <bool>, "k", "notaries": [<id>], "proofs": [<SHA-256 of each counting presentation>],
  "server": "api.steampowered.com", "request": "IEconService/GetTradeStatus/v1" }
```

`tee` when a counting proof's notary has a checked TEE attestation (`verified_at`); else `k_of_n` when at least `k`
(at least 2) distinct independent operators each attested their own session; else `independent` when at least one
did; else `ours` (the ledger's own notary alone: a forgery needs the ledger and the trader together). Operators count
once. A ledger serves a proof's file only with the owner's consent (a share that picked it) and, when the proof
discloses the counterparty, only while the counterparty consents (§7).

## Appendix: a test vector

Record key: the Ed25519 private key with seed bytes `00 01 02 ... 1f` (public `A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=`),
key id `test-2026a`. Secret: 32 bytes `0x42`. The trade: id `4000000000000000001`, time 1700000000, status 3, between
`76561190000000002` (the fetching account) and `76561190000000001`, one asset given (`11000000001` -> `12000000001`,
class `101`, instance `0`, amount `1`, app 440).

Leaves in tree order (label, salt, leaf):

```
party.hi     369e68f74d24c48f983ab9c80bde89679320d40e26298ade3271ee53f6aeae69  bd6a37dbbee02b8dca334c75eff4421c4dfb67857bd3264a8c496fcad7fae646
pad.0        40edbcff59df7b4ceb2d416cc61132ad5e2f071c4ab71e82a1ab4716fb993d6a  6812631aee6ba19edc923dd52d5839ebe5360521c9cc1929d701cb73e1632e9d
trade.id     932ba532fda1be960d58223218afae89bef292fdc0a5e2c4300cee0749143e03  df1643344afe134e05d6526b4d3a1dfea4c42cfd56f67fc1c2463496a6bc31bb
trade.time   95091f4f36aedc9a9acb4950609a8342b048a5b736d0416e0e9791f768b7bd9b  5901869f8e1aab6ad23b89273d5394db790bf8ff0004a0ac3f788f2d14a2c4f9
pad.1        be3924f4c47ec2acd9a64a8fd87eb77517e1b54e47795b8b431ae8f54eb1c1dd  f68a81443ebe2531e42ec37fbb413f988bbc3b34c47d8bd5715470833c6b0888
party.lo     c57e07287fb40e66376b563f5ccc25ccc7a8d15213db61c854247ffe8534ee01  682e8a6fc1d0dd07a65c57b9861a714d5bb52bd4abd146602abd580014e6fe8e
trade.status ce690472d6351e73594cd9bc5f80ec8b3fd1a89dd14355a593c846ad4124eb93  e8e51bdca9742b0917a623fce4f44040b665a5851616d2e940ba24a42a75c08f
asset.0      ef0e2ecd535f56781ef9a6ef7dfe96b1df2643f71f0f79fa5a3544cd4750be88  62526dc752443cc23562a171e80d1a8dfb2802134591e08ef370b4d287c69e9f
```

`asset.0`'s canonical pair: `["asset.0",{"amount":"1","appid":"440","assetid":"11000000001","classid":"101","dir":"hi>lo","instanceid":"0","new_assetid":"12000000001"}]`.

Statement (canonical), issued at 1700000200, fetched at 1700000100:

```
{"backfilled":false,"fetched_at":1700000100,"id":"01JTESTVECTOR0000000000000","issued_at":1700000200,"key":"test-2026a","kind":"entry","n":8,"rev":1,"root":"307639b4caf0b837e7ada2be26c765872c90aeabbcffb9c5fc132335f6326fd2","source":"IEconService/GetTradeHistory","tier":"ledger_assured","v":1}
sig a2f65ab4e816d5a369a2c50ebbc92551e6d3adfa4031095575568e7a629f244eb36dfefc8ada45d1979de36b9f3cf27a117cc6f298b0a8466acc1abfd3d4a401
log leaf 596316f01859cfded61b34f04d4c5780f678c910894901ab089d8bf06abbf331
```

`trade.time` disclosed: index 3, path `df1643344afe134e05d6526b4d3a1dfea4c42cfd56f67fc1c2463496a6bc31bb`,
`7fecd1a7e9c65f937227b0e02fa3f83dde1b8d80f7291e78703f28b9ed8320df`,
`1e97bb6cf9b4f66d04295f5a38b55c2834a19f0e0e4612ad89e6c17694b8e762`.

A question with nonce 32 zero bytes: probe `e02705acc0c48fb979212792c85618e12cca27d5d2d2b020f0da57c81d02b5e4`; the
`trade.time` digest `57eb09242ebb547f04272077d77d9ebdfe40cc1b0d8c3699d88f5cde6e28faf1`.

The reference implementation's tests pin the vector; it is also `entry-a.json` in
[`test-vectors/notary/`](../test-vectors/notary/).
