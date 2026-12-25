# CLP-02. Inventory: a cached, GetPlayerItems-compatible service

*clp/1, draft. Classes: `inventory-compat` (§3), `inventory` (§4–7), `feed` (§8–9).*

## 1. Why

Steam's inventory endpoints are slow, throttled and often wrong for a while (502s, empty answers for one account,
answers with no `result`). Every trading site reads the same inventories again and again. A ledger that already
reads its users' accounts, applies the changes it learns from trades, offers and bots, and keeps the last good copy
has a fresher and cheaper copy than a fresh Steam call, most of the time. This chapter makes that copy a service:

- Steam's own request and response, at Steam's own path, so an existing client changes only its host (§3);
- the same data natively, with **freshness metadata** on every answer (§4), batch reads (§5) and refresh requests
  (§7);
- a **change feed** with a cursor, as JSON pages, Server-Sent Events and webhooks (§8, §9);
- caching rules that let the service run behind memcache or any key-value store at scale (§10).

The privacy rule is simple (§6): **a server serves only what Steam shows publicly, unless the owner consents.**

## 2. Model

- For every account it knows, a server keeps one **current copy**: the items, the slot count, and the copy's
  freshness. The copy has a **snapshot** number that increases by one every time the content changes, and only
  then.
- A copy comes from a **source** (clp-11 §4.1): a full read of Steam's Web API (`steam_web_api`) or community
  inventory (`steam_community`); a read with the owner's own credential (`owner_credential`, private); the last
  full read plus change events applied (`event_applied`); a partner's signed push (`partner_push`); or an upload.
- Every change between two snapshots is an **InventoryChange** in the server's feed (§8): `appeared`, `left`,
  `modified` (left and appeared linked by `original_id`), `snapshot` (a full read replaced the copy), `private`,
  `public`.

EXISTS: the raw copy of any account, the books' holdings and their events, and the public registry's observations and
id links. The event-applied copy with a per-account version is designed but not built: **NEW**.

## 3. The GetPlayerItems-compatible endpoint (`inventory-compat`)

### 3.1 Request

```
GET /IEconItems_440/GetPlayerItems/v1/?steamid=<steamid64>&key=<clp key>[&format=json][&clp_meta=1][&max_age=<s>]
GET /IEconItems_440/GetPlayerItems/v0001/?...                 (Steam's legacy version path; the same)
```

A server claiming `inventory-compat` MUST serve both paths under `steam_compat_base` (discovery), accept Steam's
parameters (`steamid`, `key`, `format=json`), and ignore other Steam parameters it does not use. `format=vdf` and
`format=xml` MAY be refused (400, in Steam's shape).

### 3.2 Response

The body is Steam's envelope, exactly:

```json
{"result": {"status": 1, "num_backpack_slots": 300, "items": [ {"id": 13000000101, "original_id": 13000000101,
  "defindex": 5021, "level": 5, "quality": 6, "inventory": 2147483649, "quantity": 1, "origin": 2}, ... ]}}
```

- `items` MUST be the item objects as the source returned them: same members, same values, same types (ids as JSON
  numbers, as Steam sends them), in Steam's order. A server MUST NOT add, drop or rewrite members of an item.
  A client parsing Steam's answer today MUST be able to parse this one unchanged.
- An item reached by events (source `event_applied`) is built from the last full read's object for that asset and
  the event's data; an item whose full object is not known yet (a provisional gain)
  MUST NOT be served in the compatible body.
- With `clp_meta=1` the server adds one member, `result.clp`: `{freshness, etag}` (`ClpResultMeta`). Without it the
  body has nothing Steam's lacks.
- Freshness always travels in headers (§4.2) and the `ETag`.

Examples: [`SteamPlayerItemsResponse--compat.json`](../examples/SteamPlayerItemsResponse--compat.json),
[`--compat-with-meta.json`](../examples/SteamPlayerItemsResponse--compat-with-meta.json).

### 3.3 The `key` parameter

`key` is a **clp/1 API key** (or an access token), never a Steam Web API key.

- A server MUST NOT forward any request parameter to Steam.
- A `key` that looks like a Steam Web API key (32 hexadecimal characters) MUST be refused with HTTP 403 and
  `{"result":{"status":15,"statusDetail":"send a clp/1 key; a Steam key is never accepted here"}}`. The server MUST
  NOT log it, store it or use it. (A client sending its Steam key to a third party is the commonest leak this
  endpoint could cause.)
- `Authorization: Bearer` is accepted as well and preferred; then `key` is omitted.
- Servers MUST strip `key` from every access log.

### 3.4 Status mapping

The compatible endpoint answers as Steam does: HTTP 200 with a status in `result`, for the outcomes Steam reports
that way.

| situation | HTTP | `result.status` | notes |
|---|---|---|---|
| a copy within `max_age` (or any copy, when no `max_age`) | 200 | 1 | `items`, headers |
| not modified (`If-None-Match` matches) | 304 | (no body) | |
| the account's last read was private and the caller has no consent (§6) | 200 | 15 | as Steam: "permission denied" |
| the steamid is not a valid SteamID64 | 200 | 8 | as Steam |
| Steam says the steamid does not exist | 200 | 18 | as Steam |
| never read, or older than `max_age`: a read is queued | 503, `Retry-After` | 2 | `statusDetail: "not cached yet; a read is queued"`; with `CLP-Refresh: queued` |
| no or bad credential | 401 | (Steam's 401 has no body; clp/1 sends `{"result":{"status":15}}`) | |
| a Steam key in `key` | 403 | 15 | §3.3 |
| the caller's limit | 429, `Retry-After` | (none) | `{"result":{"status":2,"statusDetail":"rate limited"}}` |

**What `max_age` changes.** Without it the server returns whatever copy it has, stale or not, and says how old it
is. With it, a copy older than `max_age` seconds is still returned (200, `CLP-State: stale`) when the server can
queue a read; the server returns 503 status 2 only when it has no copy at all. A client wanting "Steam now or
nothing" sends `max_age=0` and gets the copy plus a queued read, never a blocking Steam call (§7).

### 3.5 What the server does with Steam's errors

The cache absorbs Steam's bad moments; it never passes one through as an answer:

| Steam answers | the server | the copy |
|---|---|---|
| 5xx, timeout, reset, a 200 without `result`, `x-eresult` Busy/Timeout/ServiceUnavailable/Fail | retries through its limiter, never charges the key | unchanged, `checked_at` moves, state stays |
| 429 | pauses the gate for every process until Retry-After or its ladder  | unchanged |
| status 15 (private) | confirms it several times at the pace before believing it | state `private`; the last public copy is kept but not served publicly (§6) |
| a 200 with an empty inventory for one account while others answer | asks again several times; then `unreadable` | the last whole copy stays served, state `unreadable` |
| status 8, 18 | believes it | none, or marked gone |

## 4. Native reads and freshness (`inventory`)

### 4.1 `GET /v1/inventories/{steamid}`

Returns `Inventory`: the steamid, `freshness`, the slot count, Steam's items (as §3.2: unchanged objects), and
`private_copy` (true when what is served is a private copy the caller may see by consent). Conditional with
`If-None-Match`. `max_age` as §3.4. Example: [`Inventory--native.json`](../examples/Inventory--native.json).

| status | when |
|---|---|
| 200 | a copy (fresh or stale; say which) |
| 304 | unchanged |
| 403 `inventory-private` | private and no consent (`steam_status: 15`) |
| 404 `not-found` | unknown and no read can be queued (an invalid or deleted account) |
| 503 `not-cached` | never read; a read is queued; `Retry-After` |

### 4.2 Freshness metadata

Every inventory answer, compatible or native, carries:

| header | meaning |
|---|---|
| `CLP-Seen-At` | when the content was last confirmed against its source (RFC 3339) |
| `CLP-Source` | the copy's source (clp-11 §4.1) |
| `CLP-Stale-After` | after this a client SHOULD treat the copy as stale |
| `CLP-State` | `fresh`, `stale`, `private`, `unreadable`, `unknown` |
| `ETag` | `"inv-<steamid>-<snapshot>"` or any strong tag that changes with the snapshot and only with it |
| `Cache-Control` | §10 |

and the same in the body's `freshness` (native) or `result.clp` (compatible with `clp_meta=1`), plus `checked_at` (the
last attempt, successful or not), `snapshot` and `cursor` (the feed position just after this snapshot: read the feed
from there to stay current).

**Rules.**
- `seen_at` MUST NOT move unless the source confirmed the content (a failed read moves only `checked_at`). A
  confirmation without a new snapshot counts: when the account's complete inventory history (or trade history and
  offers) shows nothing moved since the last snapshot, the copy is confirmed at that crawl's time. (The reference
  ledger writes a snapshot only when something changed and confirms the rest by its history crawl, so it keeps two
  times; clp/1's `seen_at` is the later of the two.)
- `stale_after` is set by the server's own policy and MUST be stated. RECOMMENDED: `seen_at + 1 h` for accounts the
  server receives events for (a book's own accounts, partners pushing), `seen_at + 24 h` for others. The reference
  values per use: a trade proposal 1 hour; a partner's pack 24 hours to show, 1 hour to propose a buy.
- A copy built from events is `fresh` only while the server has received every event of the account's event
  sources since the last full read; a gap (a lost event stream, a mismatch) makes it `stale` and queues a read.

### 4.3 Why a cache can be fresher than Steam

A server that holds a bot's event stream (tf2-automatic's `inventories.changed`,
`tf2.gained` / `tf2.lost`), the account's offers poll and its trade crawl knows of a change seconds after it
happens, while `GetPlayerItems` itself lags and fails. Such a copy says
`source: event_applied`. A server MUST NOT call a copy `fresh` on events alone for an account whose event sources
do not cover crafts, uses and drops; for those it is `fresh` only until `stale_after` of its last full read.

Measured on the reference implementation (2026-11-02): a cached inventory read takes 8–72 ms; the same account through
Steam behind the shared limiter has a median of 3.1 s. Its snapshots are confirmed about daily, so today the cache is
faster than Steam but **not yet fresher**: freshness beyond Steam's needs the event-applied copy (not built).

## 5. Batch reads (`inventory`)

`POST /v1/inventories/batch` with up to 100 steamids and, per steamid, the ETag the client holds. Each slot answers
what the single read would have (`status` 200, 304, 403, 404, 503) with its `etag`, its `inventory` (200 only) or
its `problem`. `view: "freshness"` returns no items: only whether each changed. A batch counts against the caller's
`inventory` policy once per steamid that returns items (a 304 slot counts a tenth).

Examples: [`BatchInventoryRequest--two.json`](../examples/BatchInventoryRequest--two.json),
[`BatchInventoryResponse--two.json`](../examples/BatchInventoryResponse--two.json).

## 6. Privacy: only what Steam shows publicly, unless the owner consents

This is the rule every inventory answer follows (all classes of this chapter):

1. A server MAY serve to anyone a copy that came from a **public** read (`steam_web_api` or `steam_community`
   without the owner's credential, or `event_applied` on top of one) **while the account's last read was public**.
2. When the account's last read said private (status 15, a non-public profile), the server MUST serve it to the
   public as private (§3.4, §4.1), even though it holds an older public copy. An owner turning their inventory
   private takes it out of the cache's public answers at the next read.
3. A copy that came from the **owner's credential** (`owner_credential`: a session, the owner's key reading what
   Steam hides from others), or that includes events only the owner's sources reveal (a private bot's events, the
   inventory history), is **private**: the server serves it only to the owner, or to a client the owner granted
   `inventory:read` for that account (`private_copy: true`), with `Cache-Control: private, no-store`.
4. A server MUST NOT derive a public answer from a private copy: no counts, no "this item is here", no change
   events of a private copy on the public feed. A private account's public feed shows only `private` and `public`
   transitions.
5. The feed and webhooks follow the same rule per change: a subscriber sees a change only if it may read the
   account's copy that change belongs to.
6. A partner pushing its own bots' inventories (`partner_push`) decides per account whether that copy is public
   (then rule 1 applies) or private to the partner.

The public, cached data includes what Steam shows publicly inside an item (a gifter's name in an attribute's
`account_info`, a custom name). It is public data; a server serves it unchanged.

## 7. Refresh (`inventory`)

`POST /v1/inventories/{steamid}/refresh` asks for a sooner read. It is a priority, never an instant fetch.

- Answers 202 with `RefreshAccepted`: `queued` with the position and an ETA, or `fresh` (nothing to do: the copy is
  within its window and no change is pending).
- A server SHOULD collapse refreshes of one account into one read and MUST NOT read an account more often than its
  policy (RECOMMENDED: at most every 2 minutes on the owner's request, every 10 minutes on a partner's).
- The result arrives by the feed, webhooks, or the next read: a client never waits on Steam.

## 8. The change feed (`feed`)

### 8.1 Pages

- `GET /v1/inventory-changes?cursor=&since=&steamid=&limit=`: every change the caller may see (§6.5), in feed
  order, oldest first. Without a cursor, `since` starts the walk at an instant; without either, at the oldest
  change the server keeps.
- `GET /v1/inventories/{steamid}/changes`: one account's changes.
- Each item is an `InventoryChange`: `cursor`, `steamid`, `kind`, `at` (and `window_lo` when the change was found by
  comparing two snapshots and happened between them), the asset and original ids, `previous_asset_id` (for
  `modified`, and for `appeared` after a trade: the id it had on the other side), the item as it now is (for
  `appeared` and `modified`), `cause` and `confidence` (clp-11 §4.4), `source`, and the `snapshot` after it.

Example: [`InventoryChange--feed.jsonl`](../examples/InventoryChange--feed.jsonl).

### 8.2 Cursor rules

- The feed is totally ordered per server. A change's cursor never changes. A cursor taken from a page, an SSE `id`,
  a webhook or an inventory's `freshness.cursor` is a valid resume point.
- A server MUST keep at least 7 days of changes and SHOULD keep 30. A cursor older than what is kept answers 410
  `gone` with a `snapshot` hint: the client re-reads the inventory and resumes from its `freshness.cursor`.
- A `snapshot` change resets the account: a client applying changes replaces its copy with a fresh read when it sees
  one (or reads `item` from the following `appeared` changes, which a server MUST emit for every item of a snapshot
  when the snapshot's previous copy is not known to the client).
- **Applying the feed** to a copy at snapshot S gives the copy at snapshot S' when the client applies, in order,
  every change of that account with `S < snapshot <= S'`. That equality is a conformance test (clp-12 T-FEED-3).
- Changes are idempotent per `(steamid, cursor)`; a client MUST tolerate seeing one twice.

### 8.3 Server-Sent Events

`GET /v1/inventory-changes/stream` streams the same changes as `text/event-stream`: `id:` is the cursor, `event:` the
kind, `data:` one `InventoryChange` as JSON. Resume with `Last-Event-ID`. A server sends a comment (`: keep-alive`) at
least every 30 seconds and MAY close a stream after 24 hours; the client reconnects.

## 9. Webhooks (`feed`)

- `POST /v1/webhooks` subscribes an HTTPS URL to event types (clp-11 §4.6: `inventory.changed`,
  `inventory.private`, `inventory.public`, `inventory.snapshot`, `notary.head`), optionally for some steamids. The
  answer returns a Standard Webhooks secret once.
- Deliveries follow **Standard Webhooks v1**: headers `webhook-id`, `webhook-timestamp`, `webhook-signature`
  (`v1,<base64 HMAC-SHA256 over "<id>.<timestamp>.<body>">`). Receivers MUST check the signature and reject a
  timestamp more than 5 minutes off.
- A delivery's body is a `WebhookEvent`; an inventory event carries at most 100 changes in feed order, and more
  arrive as further events. Deliveries are at least once, in order per steamid.
- A server retries a failed delivery with backoff for 72 hours, then disables the subscription (`state: disabled`)
  and tells the user. `delivered_through` says where the subscriber is; it can always catch up from the feed.
- A webhook URL MUST resolve to a public address (no private ranges, no link-local, no metadata endpoints) at every
  delivery: see clp-10 §1.6.

Example: [`WebhookEvent--inventory-changed.json`](../examples/WebhookEvent--inventory-changed.json).

## 10. Caching semantics, for KV and memcache scale

The design goal: almost every read is a key-value lookup, and almost every answer is immutable.

**Keys.**

| key | value | lifetime |
|---|---|---|
| `inv:<steamid>:head` | `{snapshot, freshness}` | short (60 s), or invalidated on change |
| `inv:<steamid>:<snapshot>` | the compatible body for that snapshot, pre-serialized | immutable: kept while it is the head or a recent one |
| `inv:<steamid>:<snapshot>:meta` | the native freshness block | immutable |
| `feed:<page-start-cursor>` | a full page of changes | immutable once full |
| `feed:tail` | the open page | short |

A read is `head` then the snapshot body: two gets, no database. A change writes the new snapshot body, then swaps
`head`. Because snapshot bodies never change, any number of caches and CDNs can hold them without invalidation.

**HTTP.**

- Public copies: `ETag` per snapshot; `Cache-Control: public, max-age=<min(60, seconds to stale_after)>,
  stale-while-revalidate=300, stale-if-error=86400`. A CDN MAY serve a stale copy while Steam is failing: that is the
  cache's purpose, and the headers say how old it is.
- Private copies: `Cache-Control: private, no-store`, `Vary: Authorization, Cookie`, never in a shared KV store under
  a key a public read could hit (keep them under a per-subject key prefix, or not at all).
- Feed pages: a full page (as many items as `limit` and a `next`) is `public, max-age=31536000, immutable` when it
  holds only public changes; the tail page `max-age=5`.
- The compatible endpoint's cache key includes `clp_meta` and excludes `key`.

**Consistency.** A server MUST NOT serve a snapshot older than one it already served to the same caller (monotonic
reads per caller), and SHOULD give every caller monotonic reads per account across nodes (read `head` from a
primary, or carry the snapshot in the client's `If-None-Match`).

## 11. The holdings witness: "was it seen there?" (`inventory`)

`POST /v1/witness/holdings` with a steamid, an asset id or original id, and a window answers, from **public
observations only** and never with the observation rows, whether that item was in that account's public inventory
inside the window, with the first and last sighting. The answer is a statement signed by the server's record key
(`SeenAnswer`: `kind: "seen"`), so a notary can keep it as the evidence of an `other_side_seen` revision (clp-05 §2.4)
without naming the counterparty in its own log. A private account answers `seen: false` exactly as an account never
observed (no leak of private copies, §6). It is served by whichever service holds the public observations: in the
split, the price assistant's registry answers it for the ledger. **NEW** (today the ledger reads the registry's
observations in SQL for this tier and for the key-owner check).

"Public observations" means the server's **own fetches** of public inventories and item histories (its crawler, its
scans), never an inventory a user uploaded or the operator imported, whatever its format: an upload "for" the
counterparty would otherwise be the uploader's own word dressed as a scan. An uploaded inventory is recorded under its
own source kind (`steam_inventory_upload`, `community_inventory_upload`) and an upload can't claim a fetch time.

## 12. Item history (`inventory`)

`GET /v1/items/{asset_id}/history` returns an item's public id chain (`AssetLink`s: from, to, at, reason) and its
public stays (`AssetStay`s), keyed by its original id. Public observations only: a book's custody shows here only
while the book shares its `custody` part (clp-06).

## 13. Endpoints

| method | path | class | today |
|---|---|---|---|
| POST | `/v1/witness/holdings` | inventory | NEW |
| GET | `/IEconItems_440/GetPlayerItems/v1/` | inventory-compat | NEW endpoint over EXISTING data |
| GET | `/IEconItems_440/GetPlayerItems/v0001/` | inventory-compat | NEW |
| GET | `/v1/inventories/{steamid}` | inventory | NEW over EXISTING data (`GET /api/v1/backpacks/{steam_id}` serves a valued copy today) |
| POST | `/v1/inventories/batch` | inventory | NEW |
| POST | `/v1/inventories/{steamid}/refresh` | inventory | NEW endpoint; EXISTS as a priority crawl job |
| GET | `/v1/inventories/{steamid}/changes` | feed | NEW over EXISTING data for books |
| GET | `/v1/inventory-changes` | feed | NEW |
| GET | `/v1/inventory-changes/stream` | feed | NEW (closest today: the owner's raw-record list with a `before` cursor, not SSE) |
| GET | `/v1/items/{asset_id}/history` | inventory | EXISTS |
| GET | `/v1/webhooks` | feed | NEW |
| POST | `/v1/webhooks` | feed | NEW |
| DELETE | `/v1/webhooks/{id}` | feed | NEW |

**Implementation note (reference).** The change feed needs a total order: a sequence on the books' holding events
and on the public observations it publishes (neither has one today).

## 14. Differences from Steam a client should know

- Ids in clp/1 native models are strings; in the compatible body they stay Steam's numbers.
- The compatible endpoint never blocks on Steam; Steam's would. A client that needs Steam's own answer this second
  calls Steam.
- A cached copy may hold an item Steam no longer shows for up to `stale_after` (a craft or gift the server had no
  event for). The freshness headers say so; a client that is about to send an offer SHOULD treat any item older than
  its own tolerance as unconfirmed, as the reference implementation's proposals do.
