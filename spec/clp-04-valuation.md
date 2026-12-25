# CLP-04. Valuation partner API

*clp/1, draft. Classes: `valuation` (§2–5, a ledger or router), `provider` (§6, a valuation service).*

## 1. Purpose

A trader wants a backpack's worth, fast, from data they can check. A ledger holds the freshest inventory (clp-02);
a pricing service holds the market model. This chapter joins them without mixing them:

- the **router** (a clp/1 server claiming `valuation`) takes an inventory or a list of items, attaches the
  **facts** it holds about each look, asks one or more **providers** for an **opinion**, and returns both, each in
  its own labelled object;
- a **provider** implements one small interface (§6). The TF2 Price Assistant is provider #1; any other pricing
  service can register.

The separation exists because a sale price is a fact anyone can check and an estimate is a claim someone made. A
trader needs to see which is which.

## 2. Request

`POST /v1/valuations` with a `ValuationRequest`:

- **exactly one of** `steamid` (value that account's inventory, read from the cache under clp-02's privacy rule) or
  `items` (up to 5,000: each an `asset_id` (with its `steamid`), a Steam item object, or a `look`, with a
  `quantity` and the caller's `ref`);
- `providers`: provider ids in order of preference (absent: the server's default);
- `as_of`: value at a past instant (§5.3), absent for now;
- `max_age`: the oldest inventory copy the caller accepts (clp-02 §3.4);
- `components`: include each opinion's working (default true);
- `owner_context`: attach the caller's own cost basis per item (needs `valuation:read` and only for the caller's
  own accounts; default false);
- `Idempotency-Key` when the caller wants the valuation stored and fetchable by id.

`GET /v1/valuations/{steamid}` is the shorthand for a public inventory with the default provider. It is
conditional (`If-None-Match`), and its ETag changes when the inventory snapshot or the provider's `prices_version`
changes, so a KV cache keys it by `(snapshot, prices_version)`.

A public valuation MUST NOT embed anything of the viewer's own ledger, even for a signed-in viewer who owns the
inventory: the owner's context comes only with `owner_context` on a private request (or from
`GET /v1/me/ledger/holdings?steamid=`), and the page merges the two.

Examples: [`ValuationRequest--steamid.json`](../examples/ValuationRequest--steamid.json),
[`ValuationRequest--items.json`](../examples/ValuationRequest--items.json).

## 3. Response: facts and opinion, apart

### 3.1 The rule

Each `ItemValuation` has two required, separate objects:

- **`facts`** (`ItemFacts`): only what was observed, each with where and when it was read. The look as Steam's
  attributes give it; `tradable`; settled public sales of this exact look; the open asks and bids counted; how many
  public copies are known and how many moved in 90 days; and `sources` with `read_at` for each. **No number in
  `facts` may come from a model**: not a median someone smoothed, not a "fair" price, not an interpolation.
- **`opinion`** (`Opinion`): one provider's estimate, labelled with the provider and its version: `value` (keys),
  `low`/`high`, `method` (how it was reached, clp-11 §4.14), `bucket` (how much it stands on, §4.15), `confidence`,
  `components` (the working), `notes`, `computed_at`, `explain_url`, and the provider's readings of `liquidity`
  and 30-day `movement_30d` with the `prices_version` it used. Liquidity and movement are opinions (a model's
  reading of counts and prices), so they live here; the counts they read (`copies_known`, `moved_90d`, listings) are
  facts and live in `facts`.

and optionally `alternatives` (other providers' opinions) and `owner_context` (the caller's own basis: private).

A server MUST NOT place an opinion's number in `facts`, and MUST NOT present a sum of opinions as a fact: the
totals carry `opinion_keys` (a sum of opinions, named so) beside `facts_last_sale_keys` (a sum of each item's last
settled sale, where one exists, with `facts_missing` counting the items that have none).

### 3.2 What a sale fact is

A sale in `facts.sales` is a change of hands observed in public data, judged by a rule that never uses an estimate:

- `verdict: "sale"`: a settled, arm's-length change of hands at a standing ask: the ask was public, the change of
  hands was seen, the two sides were not one party (not the same account, not linked by an accepted association,
  not a round trip within a year), middlemen and bot or market hops collapsed, and at least 90 days have passed.
- `verdict: "settling"`: the same, younger than the settle window. Shown, never counted as a sale.
- **A price the owner typed is no sale**: a cash deal's terms, a price from pinned shares or a
  deal the owner made never enters a sale fact, an exact sale or an aggregate (clp-03 §8.1).
- **Open, not adopted**: one rule for every reader of a sale (the valuer's sold evidence comes from these
  verdicts), an ask never taken as a price paid without observed consideration, and voices counted per distinct copy
  with two copies per anchor. Measured, not adopted: a server MAY apply them.
- A server serving `facts` to the public MUST use only public data for these verdicts (never a book's private
  stays or groups). A shared book's rows enter only as shared rows (clp-06 §6).

The rule of what counts is the server's and MUST be published (`methodology` in discovery, or the provider's
`methodology_url`). Two servers may judge a sale differently; neither may call an estimate a sale.

### 3.3 Totals and rates

`Valuation` carries the inventory's `freshness` (what was valued), the `rates` every amount used (refined per key,
cents per key, their source and time), the totals (items, priced, unpriced, untradable, `opinion_keys`, per bucket,
`facts_last_sale_keys`, `facts_missing`, `basis_keys` with owner context) and which providers answered with their
latency.

- **One value per pack.** Every item is counted: a low-confidence estimate is counted in its bucket, never left out
  of the total (owner rule "one value").
- **Untradable items** are valued at 0 and counted in `untradable`, never priced.

Example: [`examples/Valuation--pack.json`](../examples/Valuation--pack.json).

## 4. Methods, buckets and confidence

The reference provider's methods, registered first (clp-11 §4.14), in the order it tries them:

| method | the opinion rests on |
|---|---|
| `sales` | the median sold ask of this exact look |
| `catalog` | the latest nightly regression run's estimate for the look |
| `pricecheck` | the newest full price check of this look |
| `market` | the median sold ask of the item with these spells, any killstreak or effect |
| `spell_prior` | the base plus the spell set's typical premium (low confidence) |
| `baseline` | backpack.tf's price of the plain item (and its measured killstreak jump) |
| `unpriced` | nothing: no value |
| `untradable` | no value by rule (0) |

Buckets: `verified` (recent exact sales from two or more sellers), `estimated`, `rough`. Confidence: `high`,
`medium`, `low`. Other providers register their own methods; a client MUST treat an unknown method as "other".

## 5. Routing and providers (`valuation`)

### 5.1 Choice

The router asks providers in the caller's order (or its default). For each item, the first provider that answers
in time gives the `opinion`; later ones that answered go in `alternatives` when the caller listed several. An item
no provider answered in time has no `opinion` and the note `pending`.

### 5.2 Latency targets

These are targets a conforming router SHOULD meet and MUST publish its measured values against (`/v1/quota` or
the status page), for a warm cache:

| request | p50 | p95 |
|---|---|---|
| `GET /v1/valuations/{steamid}`, cached inventory, ≤ 3,000 items, default provider | 150 ms | 400 ms |
| `POST /v1/valuations` with ≤ 100 items | 100 ms | 300 ms |
| a provider's `value` call, 100 items (the provider's own target) | 80 ms | 250 ms |
| the router's deadline for a provider (it then answers without it) | | 800 ms |
| a cold inventory (not cached: a queued read) | answers at once with `inventory.state: unknown` and no items; the caller retries after `Retry-After` | |

A router MUST NOT hold a request open on a Steam read. Valuation of a cold inventory is the inventory's 503 (clp-02
§4.1), not a long wait. These numbers are proposals of this draft. The reference implementation values a cached pack
in about 200 ms today, in-process; it has not been measured through this interface, with a provider over HTTP (open
issue Q-11).

### 5.3 History

`as_of` asks for a valuation at a past instant: facts as they stood then (sales settled by then, asks open then) and
an opinion as the provider would have given it then. A provider that cannot do that declares `supports_as_of: false`;
the router then answers 422 `invalid` for that provider. The ledger's own cost basis uses this for a deal's value on
its day. A dated opinion names where its value came from in its components' `source`: `bptf_history` (a dated
backpack.tf point), `prehistory` (before any dated point: the rule of `no_dated_price`), `today` (today's price, used
only where the provider's rules allow it), or `none`. A ledger MAY keep a built-in fallback provider (its own dated
history and day rates) for when no provider answers.

A provider whose answers are computed by code that writes (the reference's loader inserts looks it saw) MUST
keep those writes off the valuation path: a valuation is a read.

## 6. The provider interface (`provider`)

### 6.1 Registration

A provider registers (`POST /v1/valuation-providers`) with its name, endpoint, methodology URL, an Ed25519 public
key, the methods it answers with, whether it supports `as_of`, its declared p95, and a contact. It starts in
`probation`: the router calls it beside its default and compares, without showing its answers, until the operator
activates it. The registry of providers is public (`GET /v1/valuation-providers`, clp-11 §4.16).

### 6.2 What a provider receives

`POST <endpoint>/value` with a `ProviderValueRequest`: a request id, `as_of`, a `deadline`, and items, each an
opaque per-request `ref`, its `look`, its quantity and the router's `facts` for it.

A router MUST NOT send a provider anything that identifies a person or an inventory: no steamid, no asset id, no
original id, no owner context, no book. A provider sees looks and public facts. (A look with a craft number or a
custom name is still a look; a router SHOULD drop `custom_name` and `custom_desc` unless the provider declared it
prices them.)

### 6.3 What a provider answers

`ProviderValueResponse`: the request id, the provider's version, and per `ref` an `Opinion`. A provider MUST answer
only with opinions: it never returns facts the router would show as facts. It SHOULD answer every item, with
`method: unpriced` for one it cannot value.

`GET <endpoint>/health` answers `{provider_version, prices_version, ok}`; the router polls it, and a changed
`prices_version` tells it cached opinions are out of date (the reference ledger needs this to re-mark its holdings).

`GET <endpoint>/rates?day=` answers the exchange rates the provider values with on a day (refined per key, cents per
key, source). A ledger values old deals with the same rates its provider would.

### 6.4 Signed answers

A provider SHOULD sign its answer: `sig` = Ed25519 over the canonical JSON (clp-05 §2.1) of
`{request_id, provider_version, items}`, base64. A router that receives signed answers SHOULD keep them with the
valuation, so a disputed estimate can be shown to be the provider's and not the router's.

### 6.5 The price assistant as provider #1

Provider #1 is the TF2 Price Assistant's backpack valuer (the full price check sits behind `pricecheck`). Today the
ledger calls it in-process and reads its tables in SQL. Under this interface the ledger would call it over HTTP with
looks only, and the provider would read the ledger's shared rows only through the shared-data feed (clp-06 §6).

## 7. Endpoints

| method | path | class | today |
|---|---|---|---|
| POST | `/v1/valuations` | valuation | NEW request form; EXISTS as the backpack valuer (the deal check `POST /api/v1/me/ledger/deal-check`, estimates `POST /api/v1/me/ledger/estimates`) |
| GET | `/v1/valuations/{steamid}` | valuation | EXISTS `/api/v1/backpacks/{steam_id}` (a valued pack; its shape differs: one `estimate_keys` per item with `value_method`, `value_bucket`, `components`) |
| GET | `/v1/valuation-providers` | valuation | NEW |
| POST | `/v1/valuation-providers` | valuation | NEW |
| POST | `<provider>/clp/1/provider/value` | provider | NEW |
| GET | `<provider>/clp/1/provider/health` | provider | NEW |
| GET | `<provider>/clp/1/provider/rates` | provider | NEW |

**Difference from today.** Today's valued pack puts the estimate and the observed sales (`sold_n`,
`sold_median_keys`, `bptf_keys`) side by side in one item object. clp/1 moves the observed ones into `facts` and the
estimate into `opinion`. `sold_median_keys` is a median of observed asks that sold: a statistic over facts, so it
belongs in `facts` only as its parts (the sales), never as a single "fact" number. A server mapping today's shape
lists the sales and leaves the median to the opinion's components.
