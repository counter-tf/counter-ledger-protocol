# CLP-05. Notary

*clp/1, draft. Classes: `notary` (§2–4, §6, §8), `notary-confirm` (§5), `notary-witness` (§7).*

## 1. What the notary is for

Steam signs nothing a third party can check. A trader who wants to prove "I sold this hat for 1,000 keys on that
day" has a screenshot. The notary replaces it with a record anyone can verify:

- the ledger fetched the trade from Steam itself, with the account's own credential, for an account whose control
  it verified;
- it signed a **statement** naming a salted Merkle root of the trade's facts, and nothing else;
- it appended the statement to an append-only **transparency log** whose heads are signed, anchored in Bitcoin
  through OpenTimestamps, and designed to be cosigned by independent **witnesses** (§7; none runs yet);
- the trade's owner **discloses** any subset of the facts, each verifiable against the signed root, and nothing
  else leaks;
- other ledgers can **confirm** a trade they also hold without either side revealing it;
- a TLSNotary proof of Steam's own answer can raise a record to **steam_proven**, moving the trust from the ledger
  to the proof's notaries.

**The wire format is lcp/1** ([lcp-1.md](lcp-1.md), the Ledger Confirmation Protocol,
version 1), incorporated here unchanged and normative. This chapter restates the parts an implementer needs in
order, makes the verifier algorithm exact (§6), and adds witnesses (§7), key rotation rules (§4), and a NEW holding
statement (§9). Where this chapter and lcp/1 differ, lcp/1 governs the bytes and this chapter governs the HTTP
interface.

## 2. Statements and selective disclosure

### 2.1 Canonical JSON

The canonical profile is **RFC 8785 (JCS) restricted to integers** (two implementations,
in Python and JavaScript, had once written different bytes for the same value):

- Object keys sorted by their **UTF-16 code units** (JCS; what JavaScript's default string comparison does), no
  whitespace, UTF-8, non-ASCII written as itself, strings escaped exactly as ECMAScript `JSON.stringify` escapes them
  (`\"`, `\\`, `\b \f \n \r \t`, lowercase `\u00xx` for the other control characters, nothing else).
- Numbers MUST be JSON integers with |n| <= 2^53 - 1. Every Steam 64-bit id (`tradeid`, `assetid`, `new_assetid`,
  `classid`, `instanceid`, a steamid, an `amount`), decimal amount or other number MUST be a decimal string.
- An implementation MUST **refuse**, never convert: a fraction or exponent (`1.0`, `1e9`), `-0`, an integer beyond
  2^53 - 1, `NaN` or an infinity, a lone surrogate (in a key or a value), a duplicate object key.
- A verifier MUST read a proof's **text** under the same rules before anything else (a number written `1.0` is not
  the integer `1`; a duplicate key is not "the last one wins"), so one signed statement has one byte string and one
  meaning in every verifier. Fact labels, and the labels a `confirm` question asks about (§5), MUST match
  `^[a-z]+(\.[a-z0-9_]+)*$`.

Every lcp/1 record issued before the profile was named already fits it (ASCII keys, small integers), so naming it
changed no signed byte. The reference implementation's Python and browser code and `canonical` / `strictParse` in
`tools/verify-vectors.mjs` (Node) were compared by differential tests (0 differences, 0 disagreements).

### 2.2 Facts

A trade is a set of labelled facts. The **shared facts** both parties' ledgers build identically from Steam's answer
(`IEconService/GetTradeHistory`):

| label | value |
|---|---|
| `trade.id` | the trade id, string |
| `trade.time` | `time_init`, integer |
| `trade.status` | `status`, integer; only 3 (complete) is committed |
| `trade.escrow_end` | `time_escrow_end`, when present |
| `party.lo`, `party.hi` | the two steamids, ordered numerically |
| `asset.<n>` | `{dir: "lo>hi" \| "hi>lo", appid, assetid, new_assetid, classid, instanceid, amount}`, all strings; `<n>` numbers the assets from 0 in (appid, assetid) numeric order (layout 2: the assets that are not currency) |
| `asset.currency` | layout 2 (lcp/1.1) only: every key and metal of the trade (appid 440, classid `101785959`, `2674`, `5564` or `2675`), a list of the same objects in (appid, assetid) order; absent when the trade moved none |

The ledger MAY add its own readings under other prefixes, labelled as its own (clp-11 §4.26): `look.<n>` (its
reading of asset n's look), `orig.<n>` (its original id), `deal.summary` (currency counted from the assets),
`deal.terms` (off-platform terms, the owner's word), `source.raw_sha256` (the hash of the stored raw page).
A label MUST NOT contain an identifier.

The names, looks and key counts in `look.<n>` and `deal.summary` MUST come from Steam's own descriptions of the
assets' classes as the ledger fetched them (the trade's crawled page, or Steam's `GetAssetClassInfo` answer to the
ledger's own call), never from a description an upload or import supplied, and never from a shared table where the
first writer wins. A ledger that holds no fetched description for a class waits (fetches it) before issuing the
entry. (One uploaded description had named a junk class "Unusual
Team Captain" and counted crates as keys in every later assured record.)

### 2.3 The commitment

```
secret         ≥ 32 random bytes per entry, kept by the ledger, never published
salt(label)    = HMAC-SHA256(secret, label)
padding        facts pad.0, pad.1, ... with value hex(HMAC-SHA256(secret, "pad-value/<i>"))[:32],
               added until the count is the layout's: layout 1 (lcp/1.0) a multiple of 8;
               layout 2 (lcp/1.1) the next power of two, at least 16; never disclosed
leaf(label)    = SHA-256(0x00 || "lcp/1/leaf\0" || salt(label) || canonical([label, value]))
order          leaves sorted by their salts, bytewise
root           RFC 9162 §2.1.1 Merkle tree hash over the ordered leaves
```

**Leaf layouts and what `n` reveals (lcp/1.1).** The statement is public, so its `n` is too. In layout 1
(lcp/1.0: every key and metal its own `asset.<n>` leaf, padded to 8) `n` counted the price: a hat sold for 3 keys
had `n = 16`, one sold for 1,000 keys `n = 1008`, whatever the owner hid. Layout 2 puts
the trade's currency in one `asset.currency` leaf and pads to a power of two of at least 16, so `n` says only
roughly how many items other than currency moved (up to 16 facts: 16; then 32, 64). A server issues every new
entry in layout 2 and names it in the statement (`"layout": 2`); an entry issued in layout 1 keeps layout 1 in each
later revision and verifies as before. What a statement alone still reveals: `n`'s bucket, `fetched_at` (when the
ledger stored the page: within a day of the trade for a fresh crawl), `issued_at` and `backfilled`.

### 2.4 The statement

```
{ "v": 1, "kind": "entry", "id": <ULID>, "rev": <1, 2, ...>, "key": <record key id>,
  "tier": "ledger_assured" | "other_side_seen" | "double_ledgered" | "steam_proven",
  "source": "IEconService/GetTradeHistory", "fetched_at": <s>, "issued_at": <s>, "first_issued_at"?: <s>,
  "backfilled": <bool>, "control"?: "steam_openid" | "steam_session", "steam"?: <backing>,
  "layout"?: 2, "n": <leaves>, "root": <hex> }

sig = Ed25519(record key, "lcp/1/statement\0" || canonical(statement))
```

- `backfilled` MUST be true when `issued_at - fetched_at` exceeds one day; a verifier SHOULD date the entry by its
  first revision's `issued_at` (the log vouches from then on, never earlier).
- A revision (`rev + 1`) re-signs with a higher tier, or new facts under the same secret. It never replaces the
  earlier statement in the log. The one lower revision: a `steam_proven` entry whose proofs stop counting is
  re-signed at the tier its other evidence supports.
- A statement MUST NOT name a party, an account or an id.
- A server issues entries only for trades it fetched (`crawler` batches), at status 3, for accounts whose control
  Steam proved (an OpenID sign-in, or a session Steam validated whose window covers the fetch: clp-01 §7), with a key
  **bound** to that account (clp-03 §2). A key filed under the account is never enough on its own. Two exceptions in
  the reference ledger today: an OpenID sign-in counts whenever it happened, not only before the fetch; and a page
  whose key record was removed when the key was replaced qualifies on the account's own inventory evidence for that
  page's trades instead of a bound key.
- An entry issued under a rule since tightened is not deleted: a `revoke` record with reason `control_unproven`
  says it no longer stands, and a later revision reinstates it if
  Steam proves its account's control and key again.
- **A tightened rule revokes the key that signed under the old one**. A `revoke`
  record reaches only a verifier that reads the log; offline, an entry `requalify` revoked verified forever. So when
  the issuing rule tightens, the ledger rotates its record key and revokes the old one (§4 item 4) with
  `revoked_reason` starting `rule_tightened`, its `revoked_at` the rotation's time. Step 4 of §6 then refuses every
  entry of that key offline ("log order not checked") and an online verifier holds each to the log (steps 12, 19),
  where the entry's own `revoke` record is; entries the next key signs verify offline as before. A server records
  which rule its signatures mean.

The tiers (clp-11 §4.24), weakest first: `ledger_assured` (the ledger fetched it with the account's credential, for
an account whose control it verified); `other_side_seen` (public scans saw the counterparty hold one of the trade's
items on their side of it; the counterparty is not named; in the split, the evidence is a signed answer of the
holdings witness, clp-02 §11, which the ledger keeps; a **scan** is the ledger's own fetch of a public inventory or
item history, never an upload or import of one, whatever source kind it carries); `double_ledgered` (the counterparty's own book holds the same shared facts and
opted in, and that book is **another operator's**); `steam_proven` (a TLSNotary proof of Steam's answer,
from notaries in the ledger's registry, made by the entry's own account's session, discloses facts equal to the
shared facts: §8).

**Arm's length.** Two books are two operators only when nothing links them: not
the same book, no Steam identity behind both (a verified account, the steamid that owns a book, the Steam sign-in of
the user who owns it), and no accepted (or declared and shared) association, clp-07, naming an account of each.
`double_ledgered` needs two operators: a free second site account is a second book, not a second operator. A trade
whose counterparty is an account of the same book, or of a linked book, is one operator trading with itself: it may
be `ledger_assured` (the trade happened), and it earns no higher tier. What a profile counts of them is clp-06's.

### 2.5 Disclosure

```
{ "statement": {...}, "sig": <hex>,
  "disclosed": [ { "label", "value", "salt": <hex 32 bytes>, "index": <int>, "path": [<hex>, ...] } ] }
```

A disclosure MAY travel in a URL fragment (`/verify/<id>#p=<base64url(canonical JSON)>`) so it never reaches a
server. Padding is never disclosed. Defaults when the owner shares: look, price and date disclosed; partner, asset
ids and trade id hidden. Disclosing an asset id or original id can re-identify the counterparty through public item
history; a server MUST warn the owner before it does (lcp/1 §7).

## 3. The log

- Every signed record a ledger issues is a leaf, in issue order, never changed or removed:
  `leaf = SHA-256(0x00 || canonical({"statement": <statement>, "sig": <hex>}))`. Record kinds (clp-11 §4.25):
  `entry` (each revision), `withdraw` (a share withdrawn), `revoke` (an entry revoked: a rollback, a key
  compromise), `key` (a key event), `notary` (a notary registry change), `handoff` (a site-book hand-off, counts only), `answer` (a "holds" confirmation answer,
  §5). A ledger MAY keep an `answer` record's content private: its leaf hides it (the answer's nonce is 32
  random bytes), and the asker, who holds the answer, proves its inclusion itself.
- The tree is RFC 9162's. Inclusion proofs (§2.1.3) and consistency proofs (§2.1.4) between any two sizes.
- **Checkpoints** are C2SP `tlog-checkpoint` bodies (`<origin>\n<size>\n<base64 root>\n`) as C2SP signed notes,
  signed by the **log key** (separate from the record key). The note's key name is the origin. A ledger SHOULD sign
  a checkpoint whenever the log grows and at least daily while it does.
- **Anchoring.** A ledger SHOULD anchor a checkpoint at least daily where it cannot edit it: it submits
  `SHA-256(signed note)` to OpenTimestamps calendars and publishes the `.ots` file, pending and then
  Bitcoin-attested (`GET /v1/notary/heads/{size}/ots`). Anyone can run `ots verify` on it. It SHOULD submit to more
  than one calendar, and MUST say so when only one accepted the digest (`TreeHead.ots_calendars`): one calendar
  alone can name any block.
- **A block is shown only once it is checked**. A calendar's
  Bitcoin attestation is its word until the Merkle root the proof's path computes is found in that block's header:
  until then the head is `claimed` (`ots_note` says which block the calendar named, "not yet checked against the
  block header"), never `attested`, and no page says "anchored in block N". The ledger checks headers from a
  configured source (at least two independent ones, on different hosts, which MUST all give the same header: a
  disagreement or a silence is no check, never a pass; one source alone attests nothing, since the proof of work
  checked below is difficulty 1 and one explorer could name any block; RECOMMENDED:
  Esplora APIs such as `https://blockstream.info/api` and `https://mempool.space/api`, or a pinned header chain),
  each header well formed with its proof of work (its hash under its own target, the target no easier than
  difficulty 1). With no source configured nothing is ever `attested`. When several attestations exist, the lowest
  **checked** height is shown, never the lowest claimed.
- **What the log buys.** A record cannot be issued now and claimed earlier (its inclusion goes to an anchored head);
  two people cannot be shown different records under one id without one of them being able to find out (heads are
  consistent; until witnesses compare them, readers must compare their pinned heads with each other); a
  record cannot be silently deleted. **What it does not buy:** the ledger can still lie at the moment it fetches.
  `double_ledgered` narrows that; `steam_proven` moves the trust to the proof's notaries.

## 4. Keys and rotation

```
{ "key_id", "purpose": "record" | "log", "alg": "Ed25519", "public": <base64 32 bytes>,
  "not_before", "not_after"?, "revoked_at"?, "revoked_reason"?, "revoke_index"?, "void_from_index"?,
  "note_verifier"? }
```

`revoke_index` is the log index of the key's `revoke` record, published with `revoked_at`: step 4 of §6 needs it.
`void_from_index`, when the revoke record names one, is the size of the last head
anchored before the compromise: a thief holding the key **and the database** can append records between the
compromise and the revoke record, dated as it likes, and a Bitcoin anchor fixes what the log held before it. The
revoke record carries it (`"void_from_index"`), signed by the next key; the operator picks the largest head whose
attested block's own time precedes `revoked_at`.

Published at `/.well-known/assured-keys.json` and `GET /v1/notary/keys`.

1. **One current key per purpose.** A record key signs statements, withdrawals, revocations, notary changes and
   confirmation answers; a log key signs checkpoints only.
2. **Arrival.** A new key signs its own `key` record (`event: "new"`, proof of possession) and the log dates it.
3. **Rotation** (scheduled; RECOMMENDED at least yearly for the record key): set `not_after` on the old key, log a
   `retire` record signed by the old key, then create and log the new one. The old key still verifies what it signed
   inside `[not_before, not_after)`.
4. **Revocation** (compromise): set `revoked_at` to the time of compromise and log a `revoke` key record. Records
   logged under that key **after** `revoked_at` are void; records before it stand. The log's order is what makes
   "before" provable: a stolen key can sign any timestamp, never an earlier log index. A key is also revoked, with
   `revoked_reason` starting `rule_tightened`, when the rule it signed under tightens (§2.4): the same
   mechanics, so its records stand only checked against the log.
5. **Storage.** Private keys live outside the database that holds the records (a secret store or HSM), or
   encrypted with a key that does.
6. A log key's `note_verifier` is its C2SP verifier string `<name>+<hex key hash>+<base64(0x01 || key)>`.
7. **Pinning**. A client that verifies more than once (any client that claims split-view
   resistance, §6 step 14) MUST pin a ledger's log origin and log key, per ledger host, the first time it sees them,
   and MUST treat a later origin or log key that the pinned log does not prove (a `key` record of the new log key,
   included in a head consistent with the pinned one) as a split view, never as a first head of a new log: otherwise
   a ledger that shows two readers two origins, each its own log key, is never caught.

## 5. Confirmation between ledgers (`notary-confirm`)

```
POST /v1/notary/confirm
{ "v": 1, "nonce": <32 random bytes hex>, "probe": <hex>, "facts": [ { "label", "digest": <hex> } ] }

probe  = SHA-256("lcp/1/probe\0" || canonical([trade id, party.lo, party.hi]))
digest = SHA-256("lcp/1/fact\0" || nonce || canonical([label, value]))
```

Answer: `{statement: {v, kind: "answer", nonce, probe, holds, matches?, at, key, log_index?}, sig}` signed by the
record key. A "holds" answer is a record of the ledger like any other: the ledger
appends it to its log (kind `answer`) and signs its index as `log_index`; a "no" is not logged (it raises no tier,
and logging it would let anyone grow the log). A verifier checks an answer against the answering ledger's key
**rows** (§4), never a bare public key, which can express no revocation: when the key was revoked later, the answer
stands only when its `log_index` is proven by an inclusion proof to a checkpoint and is below the key's
`revoke_index`, else *signed by a key later revoked; log order not checked* (§6 step 4's rule). A `confirmed_by`
revision (§7.3) MUST cite an answer that checks this way.
`holds` is true only when the ledger holds an entry with that probe **and** its book opted in to corroborating
(`corroborate`); then `matches` says per asked shared label whether the digests agree. A book that did not opt in
answers exactly as a trade never seen: `holds: false`, no `matches`. An asker SHOULD ask only a ledger the
counterparty named, and only about shared facts. Rate-limited per client (reference: 30/minute, 2,000/day).

## 6. The verifier algorithm (normative)

A verifier takes a disclosure `D`, the ledger's key set `K` (§4: each key's **row**, with its window, `revoked_at`
and `revoke_index`; never a bare public key, which gives steps 3 and 4 nothing to check) and, optionally, an entry's
log record, an inclusion proof, a checkpoint, the verifier's own earlier checkpoints, witness keys and an `.ots`
file. It returns **valid** with the disclosed facts and what was checked, or **invalid** with the first failing
step. Each step is required unless marked optional. Steps 1 to 8 run in this order in every verifier, so the three
reference verifiers (the reference implementation's Python verifier, `tools/verify-vectors.mjs`, the verify page's
`verifyDisclosure`) give the
same verdict and the same reason; `test-vectors/notary/invalid.json` and `revocation.json` hold a case for each
(an earlier review found every verifier skipping some of them).

**0. The text and its shape** (before any step below). Read the
disclosure's text under §2.1's profile (a fraction, an exponent, `-0`, an integer beyond 2^53 - 1, a duplicate key
or a lone surrogate: *invalid: not canonical JSON*). Then require its shape: `D.statement` an object; `D.sig` exactly
128 lowercase hex digits; `D.disclosed` a list; each fact an object with exactly the members `label`, `value`,
`salt`, `index`, `path`; `label` matching `^[a-z]+(\.[a-z0-9_]+)*$`; `value` canonical (§2.1); `salt` and each `path`
entry exactly 64 lowercase hex digits; `index` a JSON integer. (A decoder that stops at the first non-hex character,
or reads `"3"`, `3.0` or `true` as an index, makes one disclosure many byte strings.) The checks run in this order,
each with the reason of the step it belongs to, so the three verifiers give the same words: `D` or `D.statement` not
an object, *invalid: malformed disclosure*; `S` outside §2.1's profile, or `S.n` not a positive integer, or `S.root`
not a string, *malformed statement*; `D.sig`, *bad signature*; `D.disclosed` not a list, a fact not exactly those
members or its label not a string, *malformed disclosure*; then per fact: a `pad.*` label, *`<label>`: padding is
never disclosed*; a label off the pattern, *malformed disclosure: not a fact label*; the value, *`<label>`:
malformed value*; the salt, *`<label>`: bad salt*; the index, *`<label>`: leaf index out of range*; the path,
*`<label>`: bad path*. Steps 1 to 8 follow.

**A. The statement.**

1. Let `S = D.statement`. Require `S.v == 1` and `S.kind == "entry"` (absent `kind` reads as `"entry"`), and
   `S.layout` absent or `2`. Else *invalid: unknown version*.
2. Find `k` in `K` with `k.key_id == S.key` and `k.purpose == "record"`. Else *invalid: unknown or retired signing
   key*.
3. Require `k.not_before <= S.issued_at` and, when `k.not_after` is set, `S.issued_at < k.not_after` (times in whole
   seconds). Else *invalid: signed outside its key's window*.
4. If `k.revoked_at` is set and `S.issued_at >= k.revoked_at`: *invalid: signed after its key's revocation*.
   If `k.revoked_at` is set and `S.issued_at < k.revoked_at`, the statement stands only if its log index (step 12)
   is below `k.revoke_index`: else *invalid: logged after its key's revocation*; and, when `k.void_from_index` is
   set, below it too: else *invalid: logged after its key's compromise*. A verifier that did not check step
   12 MUST NOT report it valid: *invalid: signed by a key later revoked; log order not checked* (a thief holding a
   revoked key can sign any `issued_at`, never an earlier log index).
5. Let `sig = hex-decode(D.sig)`: exactly 128 lowercase hex characters. Require Ed25519-verify(`k.public`,
   `"lcp/1/statement\0" || canonical(S)`, `sig`) (RFC 8032, strict: reject non-canonical encodings). Else
   *invalid: bad signature*.
6. Require `S.issued_at`, `S.fetched_at` and `S.rev >= 1` integers, `S.tier` one of §2.4's, `S.root` 64 lowercase
   hex characters, and `S.n` the layout's: layout 1 (no `layout`) `S.n >= 1` and `S.n % 8 == 0`; layout 2 a power
   of two `>= 16`. Else *invalid: malformed statement*.
7. Require `S.steam` present when, and only when, `S.tier == "steam_proven"` (§8). If `S.backfilled` is false,
   require `(S.first_issued_at, else S.issued_at) - S.fetched_at <= 86400` (a later revision is signed later; its
   first revision's time is when the entry was issued). Else *invalid: inconsistent statement*.

**B. Each disclosed fact** `f` in `D.disclosed` (a list; each an object with a string `label` and a `value`):

8. Require `f.label` does not start with `pad.` (*invalid: `<label>`: padding is never disclosed*); `f.salt`
   exactly 64 lowercase hex characters (*bad salt*); `f.index` a JSON integer with `0 <= f.index < S.n` (*leaf
   index out of range*); `f.path` a list of 64-lowercase-hex strings (*bad path*); no label disclosed twice.
9. `leaf = SHA-256(0x00 || "lcp/1/leaf\0" || hex-decode(f.salt) || canonical([f.label, f.value]))`.
10. Compute the root from `leaf`, `f.index`, `S.n` and `f.path` by RFC 9162 §2.1.3.2:
    ```
    fn = index; sn = n - 1; r = leaf
    for p in path:
        if sn == 0: fail
        if fn odd or fn == sn:
            r = SHA-256(0x01 || p || r)
            if fn even: while fn even and fn != 0: fn >>= 1; sn >>= 1
        else:
            r = SHA-256(0x01 || r || p)
        fn >>= 1; sn >>= 1
    require sn == 0 and r == root
    ```
    Else *invalid: `<label>` not in the signed record*.
11. The disclosed facts are the `(label, value)` pairs. A verifier MUST present facts with prefixes other than
    `trade.`, `party.`, `asset.` as **the ledger's readings**, not Steam's (§2.2).

11a. **The tier is the ledger's word**. Steps 1-11 prove the ledger signed these facts
    at `S.tier`, never the tier's own evidence. A verifier MUST present the tier as the ledger's statement ("the
    ledger says ..."). For `steam_proven` it MUST NOT say the trade is proven from Steam unless it checked the Steam
    proofs itself: fetch each proof `S.steam` names (by its sha256), verify it (the notary's
    signature, the certificate chain, the identity-bound request of §8), and require its `session_steamid` to be the
    disclosed `party.lo` or `party.hi` and its facts to equal the disclosed shared facts; otherwise it says the ledger
    says so and the proofs were not checked here. The reference verify page presents the tier this way. (No
    `steam_proven` entry can exist while the proving kit is fail-closed, §8.)

**C. Optional: the entry is in the log.**

12. Given the entry's log record `R = {statement, sig}` (from `GET /v1/notary/entries/{id}`), require
    `R.statement == S` and `R.sig == D.sig`, compute `leaf = SHA-256(0x00 || canonical({"statement": S, "sig":
    D.sig}))`, and verify the inclusion proof `(index, tree_size, path)` to `root(tree_size)` by step 10's
    algorithm with this leaf.

**D. Optional: the head.**

13. Parse the checkpoint note: the body is the text before the note's last blank line, including the body's own
    trailing newline (split at the last `"\n\n"`); signature lines follow, each `— <name> <base64(key hash (4) || signature (64))>`. Require a line whose name is
    the log origin, whose key hash is `SHA-256(origin || "\n" || 0x01 || log key)[:4]`, and whose signature verifies
    with the log key over the body. Require the body's origin line equals the key set's `log_origin`, its size equals
    `tree_size`, and its base64 root equals `root(tree_size)` used in step 12. C2SP strictness: every signature line is exactly three space-separated fields; its base64 MUST
    be canonical (decoding and re-encoding gives the same text: a signature whose spare low bits are set is another
    byte string of the same checkpoint, and another anchored digest); a malformed line, or a line of the log key (its
    name and key hash) that is malformed or does not verify, rejects the **whole note**; lines of other keys are
    skipped. The size is decimal with no leading zeros, the root canonical base64 of 32 bytes. The inclusion proof's
    `tree_size` MUST equal this checkpoint's size: a proof at another size proves nothing about the signed head
    (an analysis of the tree found 3,629 (index, size) aliases once the size is free, none at the signed size).
14. For every checkpoint `(m, root_m)` the verifier saw earlier from this origin, require a consistency proof from
    `m` to `tree_size` that verifies by RFC 9162 §2.1.4.2 (`GET /v1/notary/proofs/consistency?first=m&second=n`). A
    failure is **proof of a split view**: the verifier MUST report it and SHOULD publish both signed checkpoints.
    A client that verifies more than once MUST remember the last
    checkpoint it verified per origin and run this step on every new one: the same size with another root, or a newer
    head the remembered one is not a prefix of, is a split view; a proof it cannot fetch leaves the remembered
    checkpoint in place and is reported "not checked". The sizes come from the two signed checkpoints, never from the
    proof. The memory is per ledger host and pins the log origin and log key (§4 item 7): a checkpoint under an
    origin or log key the pinned log does not prove is a split view too.

**E. Optional: witnesses and anchoring.**

15. For each witness the verifier trusts (§7), require a cosignature line on the checkpoint that verifies (§7.2).
    A verifier's policy names how many it requires (RECOMMENDED: at least one independent witness for any
    checkpoint older than a day).
16. For the `.ots` of the head: require its file digest equals `SHA-256(the signed note, as served, without
    cosignature lines)`; walk the operations (append, prepend, sha256 and the rest the OpenTimestamps format
    defines) to each attestation, refusing a `sha1` or `ripemd160` step (a SHA-1 collision lets one attestation
    commit to two heads); for a Bitcoin attestation at height h, require the walked message equals block h's
    Merkle root (byte-reversed as block explorers show it). A pending attestation proves nothing yet. A verifier that
    has no block header to compare with MUST NOT say the head is anchored in block h: it says "timestamp pending
    verification" (a calendar's claim), and a page shows the ledger's `attested` block only (§3; criterion 21).
17. The entry's time is proven no later than the anchored block's time when the entry's first revision is included
    in the anchored head.

**F. Current state.**

18. A share whose `withdraw` record is in the log is withdrawn: a verifier reading a share by id (`GET
    /v1/notary/shares/{id}`, 410 when withdrawn) MUST say so; a fragment-only verifier SHOULD check the entry's
    records for a `withdraw` or `revoke` record naming it, when it can reach the ledger.
19. A verifier that can reach the ledger MUST report, and MUST NOT show as valid: a statement in no record of the log (an entry the ledger does not show is not one of its records,
    however its signature checks: the verify page fails closed when the entry is not found), a statement the entry
    has a later `revoke` record for (*revoked*), and a statement that is not the entry's newest revision
    (*superseded by revision N*). A share served by id carries the same facts disclosed from the entry's current
    revision, so a link made before a revision still checks.

The reference verifiers are the reference implementation's own (Python) and the verify page's script; **an independent implementation
written from this section alone** is `tools/verify-vectors.mjs` (Node, no shared code), which checks every vector
of §10.

## 7. Witnesses and co-signing (`notary-witness`)

### 7.1 Model

A **witness** is an independent party that keeps the latest checkpoint it has seen from a log, and cosigns a new
checkpoint only when it is consistent with that one. Clients that require witness cosignatures cannot be shown a
split view unless the witnesses collude with the log.

clp/1 uses the C2SP formats:

- **tlog-witness**: the ledger submits each new checkpoint to each witness (`POST <witness>/add-checkpoint` with
  `old <size>`, the consistency proof from that size, and the signed checkpoint). The witness checks the log's
  signature and the proof, and answers its cosignature lines; it answers 409 when the ledger's `old` is not the
  size it holds, with the size it holds.
- **tlog-cosignature** (`cosignature/v1`): a witness signs
  `"cosignature/v1\ntime <unix seconds>\n" || <checkpoint body>` with Ed25519. Its signature line is
  `— <witness name> <base64(key hash (4) || timestamp (8, big-endian) || signature (64))>`, the key hash
  `SHA-256(name || "\n" || 0x04 || public key)[:4]`, its verifier string `<name>+<hex key hash>+<base64(0x04 ||
  public key)>`.

### 7.2 Rules

- A ledger publishes the witnesses it submits to (`GET /v1/notary/witnesses`) and serves checkpoints with every
  cosignature it holds (`GET /v1/notary/checkpoint`).
- Another clp/1 notary MAY act as a witness for this one (claiming `notary-witness`): independent notaries
  co-signing each other's heads is the federation this protocol aims for. A witness MUST be operated by someone
  other than the log's operator to count as independent; the ledger names each witness's operator. (For the
  reference deployment: a witness on counter.tf, `ledger.counter.tf` or the price assistant (bp.counter.tf) is the
  operator's own, never independent.)
- A witness MUST NOT cosign two different checkpoints of one origin at the same size, nor a checkpoint smaller than
  one it cosigned.
- A ledger MUST NOT treat a witness's refusal as an error to work around: a refusal for inconsistency is evidence and
  MUST be investigated and disclosed.
- (C2SP tlog-cosignature.) Each cosigner MUST use its own public key, distinct from
  the log's and every other cosigner's (the Ed25519 cosignature does not commit to the name, so a shared key lets one
  signature stand for two witnesses). A verifier refuses a cosignature whose timestamp is in the future (beyond a
  few minutes of clock skew) or older than the checkpoint's own policy allows, and keeps, per witness, the largest
  size it saw cosigned: a smaller one from the same witness is refused. Cosignature lines are canonical base64 like
  every signature line (§6 step 13). A verifier that cannot tell a cosigner's key from the log's (it was not given the log key)
  counts no cosignature.

### 7.3 Co-signing entries by independent notaries

Beyond heads, a second notary can vouch for an individual trade: that is `double_ledgered` (the counterparty's
ledger confirms the shared facts through §5, and the first ledger re-signs at the higher tier). A ledger SHOULD name,
in the revision's log record, which ledger's answer it relied on (by that ledger's log origin and the answer's
signed statement hash), so a verifier can fetch and check the answer too. The reference ledger does not yet ask other
ledgers: today it reaches `double_ledgered` only when both sides' books are kept by itself, compares their shared
facts directly, and names no answer. This field is **NEW** (an lcp/1 revision
today does not carry it): it goes in the revision's statement as `"confirmed_by": [{"origin", "answer_sha256"}]`
under an lcp/1 minor extension, which a verifier treats per clp-00 §6.2 (kept, covered by the signature).

### 7.4 How a witness plugs in

The ledger side is ready for one; the witness itself is NEW (none runs yet). To add one:

1. **The witness** runs C2SP `tlog-witness` for this log's origin: it is configured with the origin and the log's
   verifier key (`GET /v1/notary/keys`, `purpose: "log"`, `note_verifier`), keeps the last checkpoint it cosigned,
   and answers `POST /add-checkpoint` (old size, consistency proof, signed checkpoint) with its `cosignature/v1`
   line, or 409 with the size it holds. It needs nothing else from the ledger: the consistency proof comes with the
   request, and anyone can fetch one (`GET /v1/notary/proofs/consistency?first=&second=`).
2. **The ledger** lists the witness (name, verifier key, operator, URL) in `GET /v1/notary/witnesses`, submits every
   new checkpoint to it after signing, keeps each cosignature line it gets, and serves
   checkpoints with every line held (`GET /v1/notary/checkpoint`). A 409 is investigated, never worked around (§7.2).
3. **A verifier** that trusts the witness adds its verifier key to its policy and requires its cosignature on the
   checkpoint (§6 step 15) besides its own memory of earlier checkpoints (§6 step 14). One independent witness turns
   "this browser was never shown two histories" into "nobody was, unless the witness colludes".
4. **Independence.** The witness's operator is not the ledger's (§7.2). Another clp/1 notary witnessing this one,
   and this one witnessing it back, is the federation of clp-09 §6.

## 8. Steam-proven: zkTLS / TLSNotary

lcp/1 §8 is normative. In short:

- A **Steam proof** is a TLSNotary (MPC-TLS) presentation of one HTTPS exchange with `api.steampowered.com`:
  `GetTradeStatus` for one trade and its 200 answer: in the identity-bound shape below (the only one that
  counts), with the account's own access token, only the token's signature and the payload outside `sub`
  hidden; the first kit's `?key=<hidden>` shape names nobody and is refused. The answer discloses the trade's id,
  times, status and each asset's ids.
- A verifier MUST check the notary's signature, the server's certificate chain under the Mozilla roots, the server
  name, the request's shape, and that the answer holds exactly one trade whose id is the request's (the reference
  implementation pins its verifier).
- **Identity.** A key-shaped proof (`?key=<hidden>`) says some key the platform answered got this answer at
  the session's time; it never names the key's owner, so an alt's honest proof of its own trade "matched" another
  account's entry. A proof counts only when it binds the session that asked to the entry's
  account. The **identity-bound request** is
  `GET /IEconService/GetTradeStatus/v1/?access_token=<header>.<payload>.<signature>&tradeid=<id>&get_descriptions=false`
  with the account's own Steam access token: the prover discloses the JWT header and the base64url range of the
  payload that holds `"sub":"<steamid>"`, and hides the rest of the payload (it carries `ip_subject`) and the
  signature (the part that makes the token a credential). Steam checks the whole token and answers only for a party
  to the trade. The verifier decodes the disclosed range at its offset, requires exactly one `"sub":"<17 digits>"`,
  and reports it (`request.session_steamid`, check `session_identity`). A ledger MUST refuse a proof whose
  `session_steamid` is absent or is not the entry's account, and MUST refuse any proof for an entry whose trade no
  longer qualifies (§2.4) or is one operator's trade with itself.
  NEW: the reference proving kit still builds and verifies the key-shaped request only, so
  every uploaded proof is refused until it implements this shape.
- **The notary registry** (`/.well-known/assured-notaries.json`, `GET /v1/notary/notaries`) lists every TLSNotary
  notary the ledger accepts or did, by its secp256k1 key, with its operator (`us` or `independent`), software, TEE
  evidence and validity window. Every change is a `notary` log record.
- **Backing** (`statement.steam.by`): `tee` (a counting proof's notary has a checked TEE attestation), else `k_of_n`
  (at least k ≥ 2 distinct independent operators each attested their own session), else `independent` (at least
  one), else `ours` (the ledger's own notary alone: a forgery then needs the ledger and the trader together).
- A proof counts when its notary is in the registry and the session time lies in its window; for a revoked notary,
  only when the session precedes `revoked_at` and the revision naming it precedes the revocation record in the log.
- Proof files are served only through a share that picked them, and only while the counterparty consents when the
  proof discloses them (`GET /v1/notary/shares/{id}/steam-proofs/{sha256}`).

## 9. Holding statements (NEW)

A ledger that holds the freshest inventory (clp-02) can notarise **what an account held when it was read**: "account
A held these assets at T". A holding statement uses the same commitment and signing as an entry, with
`kind: "holding"`, `source: "IEconItems_440/GetPlayerItems"` (or the event source), and facts:

| label | value |
|---|---|
| `holder` | the steamid |
| `read.time` | the read's time, integer |
| `item.<n>` | `{id, original_id, defindex, quality}` as strings, numbered in id order |
| `look.<n>` | the ledger's reading, labelled as its own |

Uses: a seller proves they held an item at a time without revealing the rest of the pack (disclose one `item.<n>`
and `holder`); a collector proves a collection at a date (vanity, clp-06 §5). Limits: it proves what Steam showed the
ledger, not ownership now; a public inventory is public anyway, so the value is the timestamp and the log, and for
a private inventory, the selective disclosure.

This is a proposal of this draft (`HoldingStatement` in the TypeSpec; example
[`HoldingStatement--draft.json`](../examples/HoldingStatement--draft.json)). It needs an lcp/1 minor revision adding
the kind, and a decision still open (`../OPEN-ISSUES.md`, Q-7). A verifier that does not know `kind: "holding"` MUST refuse
it at step 1, which is the safe default.

## 10. Test vectors

`test-vectors/notary/` holds synthetic vectors, generated by the reference implementation
and verified independently (`tools/verify-vectors.mjs`, 100 checks). Keys come from fixed seeds: record key
`00 01 .. 1f`, log key `20 .. 3f`,
witness `40 .. 5f`. Steamids are below the individual-account base, so no real account has them.

| file | what it holds |
|---|---|
| `summary.json` | the seeds and public keys, the checkpoint body, the anchored digest, the OTS walk, the roots |
| `keys.json` | the key set (record and log keys, the log key's note verifier) |
| `entry-a.json` | entry A, lcp/1's appendix vector (one asset): the trade, the secret, every label with its salt, canonical pair and leaf, the statement and its canonical bytes, the signature, the log leaf |
| `entry-b.json` | entry B (three assets, a `look.2` and a `deal.summary` leaf, `control: steam_openid`) and its revision 2 at `double_ledgered` |
| `disclosure-a.json` | entry A with `trade.time` disclosed (a one-fact proof) |
| `disclosure-b-rev2.json` | entry B rev 2 with `trade.time`, `look.2`, `deal.summary` disclosed |
| `disclosure-b-tampered.json` | the same with one value changed: a verifier MUST answer *invalid: deal.summary not in the signed record* |
| `log.json` | six log records (two key arrivals, A, B, a withdrawal, B rev 2), every leaf, the root at every size, three inclusion proofs, two consistency proofs |
| `checkpoint-6.note` | the signed checkpoint at size 6 |
| `checkpoint-6.cosigned.note` | the same with a witness's `cosignature/v1` line |
| `witness.json` | the witness's name and verifier key |
| `split-view.json` | checkpoints one client sees from one ledger host and what step 14 answers each: one log that grew, a renamed log origin, a log key the pinned log does not prove (both split views, never first heads) |
| `checkpoint-6.pending.ots` | an OpenTimestamps stub of `SHA-256(checkpoint-6.note)`: append a 16-byte nonce, SHA-256, a pending attestation to `https://calendar.ledger.example` |
| `checkpoint-6.attested-synthetic.ots` | the same path ending in a Bitcoin attestation at height 800000; **structure only**: the root it claims is not block 800000's |
| `entry-c.json` | entry C, lcp/1.1 (layout 2): a hat sold for 3 keys and a refined; the keys and metal in one `asset.currency` leaf, `n` 16 (and `n_with_1000_keys`: 16 too) |
| `disclosure-c.json` | entry C with `look.0` and `trade.time` disclosed, the price hidden |
| `invalid.json` | disclosures a verifier MUST refuse, one per step of §6 (1 to 8), each with its reason |
| `revocation.json` | a record key revoked at `revoked_at`, its revoke record at `revoke_index`, voiding from `void_from_index`, and five statements: logged before both (valid), logged after the revoke record, logged between the void index and the revoke record, log order not checked, signed after it |
| `confirm.json` | a confirmation question about entry B, a signed "holds" answer with matches, and a signed "not held" answer |

Worked example (entry A, from the vectors): the record key is the Ed25519 key with seed `00..1f` (public
`A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=`); the secret is 32 bytes of `0x42`; the trade has one asset given by
the account `76561190000000002` to `76561190000000001`; the eight leaves (five facts and three pads) sorted by salt
give root `307639b4caf0b837e7ada2be26c765872c90aeabbcffb9c5fc132335f6326fd2`; the canonical statement

```
{"backfilled":false,"fetched_at":1700000100,"id":"01JTESTVECTOR0000000000000","issued_at":1700000200,"key":"test-2026a","kind":"entry","n":8,"rev":1,"root":"307639b4caf0b837e7ada2be26c765872c90aeabbcffb9c5fc132335f6326fd2","source":"IEconService/GetTradeHistory","tier":"ledger_assured","v":1}
```

signs to `a2f65ab4…d4a401` and enters the log as leaf `596316f0…abbf331` (index 2 of the vector log, whose root at
size 6 is `b8cde0f3e3b84100d3c85e09c517fc42cfaa88915f454d8a7522a11732fe40d8`).

## 11. Endpoints

| method | path | class | today |
|---|---|---|---|
| GET | `/.well-known/ledger-confirmation` | notary | EXISTS |
| GET | `/.well-known/assured-keys.json` | notary | EXISTS |
| GET | `/.well-known/assured-notaries.json` | notary | EXISTS |
| GET | `/v1/notary/keys` | notary | EXISTS `/api/v1/assured/keys` |
| GET | `/v1/notary/notaries` | notary | EXISTS `/api/v1/assured/notaries` |
| GET | `/v1/notary/checkpoint` | notary | EXISTS `/api/v1/assured/checkpoint` (cosignatures NEW) |
| GET | `/v1/notary/heads` | notary | EXISTS `/api/v1/assured/heads` |
| GET | `/v1/notary/heads/{size}/ots` | notary | EXISTS `/api/v1/assured/heads/{size}/ots` |
| GET | `/v1/notary/entries/{id}` | notary | EXISTS `/api/v1/assured/entries/{entry_id}` |
| GET | `/v1/notary/proofs/inclusion` | notary | EXISTS `/api/v1/assured/proofs/inclusion` |
| GET | `/v1/notary/proofs/consistency` | notary | EXISTS `/api/v1/assured/proofs/consistency` |
| GET | `/v1/notary/records/{index}` | notary | NEW |
| POST | `/v1/notary/confirm` | notary-confirm | EXISTS `/api/v1/assured/confirm` |
| POST | `/v1/notary/verify` | notary | EXISTS `/api/v1/assured/verify` (a convenience; §6 is normative) |
| GET | `/v1/notary/shares/{id}` | notary | EXISTS `/api/v1/assured/shares/{share_id}` |
| GET | `/v1/notary/shares/{id}/steam-proofs/{sha256}` | notary | EXISTS |
| GET | `/v1/notary/witnesses` | notary | NEW |
| GET | `/v1/me/notary/entries` | notary (scope `notary`) | EXISTS `GET /api/v1/me/ledger/assured` |
| GET | `/v1/me/notary/entries/{id}` | notary | EXISTS `GET /api/v1/me/ledger/assured/{entry_id}` |
| POST | `/v1/me/notary/entries/{id}/shares` | notary | EXISTS `POST .../assured/{entry_id}/share` |
| POST | `/v1/me/notary/shares/{id}/withdraw` | notary | EXISTS `POST .../assured/shares/{share_id}/withdraw` |
| POST | `/v1/me/notary/entries/{id}/steam-proofs` | notary | EXISTS `POST .../assured/{entry_id}/steam-proof` |
| PUT | `/v1/me/notary/settings` | notary | EXISTS `PUT .../assured/settings` |
| POST | `<witness>/witness/add-checkpoint` | notary-witness | NEW (C2SP tlog-witness) |

## 12. Version notes

**2026-11-26.** All within lcp/1, by clp-00 §6.2:

- *An answer may carry `log_index`* (§5), a member of the signed statement. An older kit checks the signature over
  the whole statement, ignores the member, and reads the answer as before; if it still checks answers against a bare
  public key, it keeps the hole this closes (a revoked key's answers accepted), and it should move to key rows.
- *A log record may be of kind `answer`* (§3; clp-11 §4.25). Leaves are opaque hashes, so an older log reader's
  inclusion and consistency checks are unchanged; one that lists kinds sees one it does not know and treats it as
  "other".
- *A key may be revoked with `revoked_reason` `rule_tightened`* (§2.4, §4 item 4). No new member: an older kit
  already fails closed offline on a revoked key (§6 step 4) and holds the entry to the log online.
- *Step 11a* (§6) changes what a verifier says, not what it accepts.
- *The control window* (clp-01 §7) starts at the session token's issue; no wire change.

**2026-11-26, later.**

- *A revoke record and a key row may carry `void_from_index`* (§4, §6 step 4). An older kit ignores it and bounds
  a revoked key's records by `revoke_index` alone: it still accepts what a thief with the database appended inside
  the compromise window (the hole `void_from_index` closes), and still fails closed offline. `revocation.json` gains one case it gets wrong.
- *Header sources* (§3): one configured source no longer attests anything; two on different hosts must agree. A
  ledger with one source shows its heads `claimed`, never `attested`, until a second is configured.
- *The verify page says no witness runs* (§6 step 15, §7.4), with what that means: it cannot tell whether another
  reader was shown a different history. Wording only.
- *The `volume` profile row counts trading partners* (clp-06 §4): same buckets, the words say partners.
