# CLP-03. Ledger records

*clp/1, draft. Class: `records`. Every endpoint here is under `/v1/me/ledger` and private to the book's owner (and to
clients holding `ledger:read` / `ledger:write`): clp-00 §12, clp-10 §2.*

## 1. The book

A **book** is one user's ledger. It holds:

| record | what |
|---|---|
| accounts | the Steam accounts in the book, their role, whether control was proved, per-source coverage |
| credentials | what the ledger crawls with: Steam Web API keys, a Steam session (refresh token), site keys |
| trades | completed Steam trades, and other sources' exchanges |
| events | inventory history rows, market sales, snapshot differences, site purchases |
| units | one item across its asset ids, with its stints in the book |
| deals | one exchange with one partner (a trade, a split pair, a brokered pair, a cash deal, a move) |
| basis, proceeds, disposals | cost in, value out, gain |
| corrections | the owner's word over anything derived |
| era marks | cash-outs that cut the book into eras |
| audit | every change, who made it, before and after |

A single audit log of these changes is **NEW**; today the reference implementation keeps it in parts.

The protocol fixes what a client sees of these and how they move between ledgers. It does not fix how a server
derives basis: two conforming ledgers MAY allocate a deal's value differently. What they MUST agree on is the
record format, the meaning of each field, and that a derived value is labelled as derived (`basis_kind`,
`price_state`, `classified_by`).

## 2. Accounts and proof of control

- `BookAccount`: `steamid`, `label`, `role` (`main`, `bot`, `alt`, `storage`: clp-11 §4.8), `verified`, `control`
  (`steam_openid` or `steam_session`: clp-01 §7), `added_at`, `coverage` per source.
- An account is **verified** only when the owner proved control (signed in as it, or stored a valid session for
  it). A server MUST crawl unverified accounts only with credentials the owner supplied, and MUST NOT notarise their
  trades (clp-05 §2).
- **A credential is bound to its account before anything it fetched is notarised** (a Web API key is answered for by
  its owner, never named, so a key filed under the wrong account made another account's trades look like this one's).
  A Steam Web API key is **bound** only by:
  - a Steam session of the same account that Steam validated (clp-01 §7) reading the account's own key page
    (`https://steamcommunity.com/dev/apikey`) and finding that key there; or
  - the account's own inventory, as read by the ledger from Steam (never an upload): an asset the key's trades say the
    account gave seen in the account's inventory before the trade, or one it received seen there after it. Steam
    gives an item a new asset id every time it changes hands, so an asset id belongs to one holder, and one such
    sighting ties the key's trades to the account.

  An unbound key MAY crawl (the ledger is still the owner's own record), but nothing it fetched is notarised
  (clp-05 §2.4).
- A server MUST refuse a credential that evidence shows belongs to another account, and stop storing what it fetches
  as the account's: a trade with the account itself, a trade the ledger holds as another account's trade with someone
  else, or an item on the account's side of a trade seen in another account's inventory (given: before it; received:
  after it). A refusal takes the key out of notarisation, not out of duty (key health below); the owner files the
  account's own key.
- **Key health.** A Steam key stays on duty through Steam's errors. Only a failed check the user asked for (`POST
  .../credentials/{id}/verify`, which calls `ISteamWebAPIUtil/GetSupportedAPIList`) takes it out.

## 3. Trades and events

- A `Trade` is Steam's trade as `IEconService/GetTradeHistory` returns it, with: `ref` (`<account>/<tradeid>`, the
  natural key), the account, the partner, `time_init`, `status`, `time_escrow_end`, both asset lists (each asset with
  `assetid`, `new_assetid`, `classid`, `instanceid`, `amount`, and the ledger's `look`), the `source`, the notary
  entry when one was issued, and the deal it belongs to.
- **Source and trust.** `source: steam_web_api` means the ledger fetched it itself with the account's credential.
  Anything uploaded is `upload` (or the site's name) and is self-reported for ever, even when its bytes equal a
  fetched copy.
- A `BookEvent` is any other change: an inventory-history row (with `shown_at`, Steam's displayed clock, beside the
  true UTC `at`: Steam's inventory history pages show a local clock), a market sale, a snapshot difference, a site
  purchase. `kind` is a change cause (clp-11 §4.4) or a ledger-only kind; `confidence` says how sure an inferred kind
  is.
- Rollbacks: a trade whose status later changes (escrow rolled back, status 12) is the same record with a new status;
  its units' chains are re-walked.

## 4. Units: asset id chains across trades

- A **unit** is one item however many asset ids it had. Its id is the smallest asset id of its chain.
- The chain joins: a trade's `assetid` to its `new_assetid` (the far side's id); an in-place change (paint, spell,
  part, tag, wrap, a listing cancelled) keeping `original_id`; the registry's public links (market, snapshots,
  backpack.tf history); `original_id` itself. Ids are joined by union-find.
- A unit has **stints**: each time it came into the book and (maybe) left. Each stint has its entering deal and
  basis, its exit deal and proceeds, and each value's kind: `fact` (a confirmed price or an anchored currency),
  `allocated` (a share of a deal's value), `presumed`, `unknown`.
- **Conversions** are not sales: smelting, crafting metal and crafting an item move basis from inputs to outputs.

## 5. Deals, cost basis and disposals

- A `Deal` has a `kind` (clp-11 §4.10), its trades and events, what was given and received (`Amount`s), its value
  in keys on its day, its `price_state` (`confirmed`, `pending`, `presumed`), off-platform `terms` (the owner's
  word), and `classified_by` (`rule`, `owner`, a site pattern).
- **Moves** (a trade between two accounts of the book, or with a partner the owner tagged as their own) are neither
  buys nor sales.
- **One-sided trades are never auto-classified as gifts.** They stay `unclassified_in` / `unclassified_out`, with an
  unknown basis, until the owner says (a server MAY propose: a site bot's trade is proposed as `site_in`/`site_out`).
  Only the owner makes something a gift.
- **Split and brokered deals** are proposed by rule and confirmed by the owner when the rule is not certain (the
  reference auto-pairs only within 2 hours and 1.5x value agreement; other pairs are suggestions).
- **Cash, PayPal and BTC deals** are estimated at the day's rate and `pending` until the owner confirms their terms
  in one of three forms (a key rate, a buds rate, per-item USD summing to the cash). Confirming replaces the
  estimate; un-confirming restores it.
- **Basis** follows the units; **disposals** list each unit leaving the book with basis, proceeds, gain in keys, the
  era it falls in, and the basis kind.
- **Untradable items** have no value and stay out of the ledger's totals, except keys that are not tradable, which
  keep their cost.

## 6. Classifications, eras and historical currencies

### 6.1 Classifications

What the ledger concluded about a deal (its kind, whether it was a move, a gift, a site deal, a split) is a
classification with `classified_by`. The owner's queue (`GET /v1/me/ledger/queue`) lists what waits for their word.
Every classification is reversible by a correction (§7).

### 6.2 Era marks

A **cash-out** mark closes an era. Eras are half-open, `[mark i, mark i+1)`: an event at a mark's instant belongs to
the era the mark opens. A mark books nothing and moves no basis: an item held across a cash-out keeps its real cost,
and its sale's gain lands in the era of the sale.

### 6.3 Historical currencies

Old trades are valued at their day's currency, not today's: Earbuds, Bill's Hat, Max's Severed Head, the Hat of
Undeniable Wealth and Respect, Tour of Duty Tickets, the Golden Frying Pan, plain Australiums, and metal in its era
(a 2010–2011 Vintage Refined is a refined of that day, not a collector's item today). These are **anchored**
currency items: their value on the day is a fact.

`GET /v1/currency-eras` (public) publishes the table a server values by: per currency, spans with keys per unit and
the source (`CurrencyEra`, clp-11 §4.12). A server MUST say which table a book's values used; two ledgers using
different tables will value old trades differently, and the export (§8) carries the values with their source so
the difference is visible. The endpoint is **NEW**; the table exists in the reference implementation.

## 7. Corrections and the audit log

- A **correction** is the owner's word over a derived value: `target_kind` and `target` (a deal, a unit, a trade,
  an event, an account, a partner), the `field` (clp-11 §4.11: `kind`, `basis`, `proceeds`, `price`, `terms`,
  `is_move`, `is_gift`, `look`, ...), the `value`, and an optional `reason`.
- Every pending, presumed or suggested value can be corrected, including rules' suggestions; every correction can
  be undone.
- Corrections survive every rebuild: a server re-derives the book and applies them on top, in order.
- **Never delete.** A correction is never edited or removed. A later one `supersedes` it; an undo sets `undone_at`.
  A bulk change is one batch, undone together (`batch`).
- `POST /v1/me/ledger/corrections` requires `Idempotency-Key`.
- **The audit log** (`GET /v1/me/ledger/audit`) is append-only and ordered by `seq`: every correction, undo, import,
  classification by rule, sync, share, withdrawal and consent change, with the actor (`owner`, `system`, `rule`,
  `import`, `client` with its `client_id`), the target, and before/after. A server MUST keep it for the life of the
  book and MUST NOT let any actor rewrite it. The single audit log is **NEW**; its parts EXIST.

## 8. Import and export: the portable format

### 8.1 `clp-jsonl/1`

A book exports as JSON Lines (`application/x-ndjson`), one `PortableRecord` per line:

``` {"type":"header","key":"header","clp":"1","data":{"exported_at":"...","schema":"<schema bundle
URL>","book":"<pseudonym>","counts":{...}}}
{"type":"account","key":"account:76561190000000002","data":{...BookAccount...}}
{"type":"trade","key":"trade:76561190000000002/4000000000000000002","data":{...Trade...}}
{"type":"event","key":"event:<account>/<source>/<id>","data":{...BookEvent...}}
{"type":"deal","key":"deal:<id>","data":{...Deal...}}
{"type":"correction","key":"correction:<id>","data":{...Correction...}}
{"type":"era_mark","key":"era_mark:<id>","data":{...EraMark...}}
```

- The first line is a header. Records follow in dependency order: accounts, trades, events, deals, units (optional:
  derived), corrections, era marks.
- `data` is the matching model of `schemas/clp.schema.json`; a reader validates each line against
  `#/$defs/<Model>`. Unknown `type`s MUST be skipped and counted, not refused.
- Derived records (units, basis) MAY be exported for the reader's convenience; an importer MUST re-derive them and
  MUST NOT take them as facts. Facts (trades, events) and the owner's word (corrections, cash terms, era marks)
  are what moves between ledgers.
- **The owner's word is never a shared input.** Corrections, cash-deal terms, pinned shares, deals the owner made and
  era marks shape the owner's own books only: they are never inputs to a shared aggregate (clp-06 §4), a pricing
  anchor, a sale fact (clp-04 §3.2) or a public profile's value. A shared row priced by them carries `typed` and every
  such reader leaves it out (the reference marks such rows).
- Credentials are never exported. Partner steamids are exported (the book's owner already holds them); a server
  MUST warn the owner that an export contains their partners' ids.
- A full export is `GET /v1/me/ledger/export`; `?since=` exports records changed since an instant.

Example: [`examples/PortableRecord--export.jsonl`](../examples/PortableRecord--export.jsonl).

### 8.2 Other formats

`POST /v1/me/ledger/imports?format=` takes a file: `clp-jsonl/1`, or a source's own format (clp-11 §4.13): Steam
trade history JSON, Steam inventory history pages, marketplace.tf's personal-data export and its sales and orders
CSVs, Mannco's transaction history.
Imports are jobs (`ImportJob`): queued, running, done or failed, with counts of records added, duplicates and
rejected lines.

Uploaded records are self-reported (§3). The crawler is the product: importing is a fallback, never a required step
(the ledger crawls trades, inventory and market history itself with saved cursors).

### 8.3 Idempotency and natural keys

- Every import requires `Idempotency-Key`: a retried upload is one job.
- Every record has a **natural key** (`PortableRecord.key`), so the same record imported twice, by any route, is one
  record: a trade by `<account>/<tradeid>`, an event by `<account>/<source>/<source's own id>`, a source row by its
  source's id (a marketplace.tf sale id, a Mannco transaction id), a correction by its id.
- Importing a record whose natural key exists with different content is a **conflict**: the server keeps the fetched
  record over an uploaded one, and the newer over the older between two uploads, and reports the conflict on the job.
  A server MUST NOT silently resolve a conflict between two fetched copies (a mismatch is a red flag for one side's
  data).
- **A fetched page beats an uploaded row, whichever came first.** When the server fetches a trade a page handed to it
  (an upload, an import) stored first, the fetched page's partner, time, status, escrow, assets and batch replace the
  row's, and the replaced values are kept in an audit record; the trade can then be notarised like any fetched one. An
  upload never changes a fetched row, not even its status (an uploaded "rolled back" would revoke a genuine record).
- **An upload writes only accounts the uploader controls.** An upload of an account's history (trades, inventory or
  market history) is accepted only for an account of the uploader's book whose control Steam proved (§2: signed in as
  it, or a stored Steam session Steam validated, whose window covers the upload: clp-01 §7; the same proof a signed
  record needs). An unverified claim of a steamid, the "bot" a book merely names, takes no upload, so a counterparty
  cannot plant a trade in a future user's ledger before that user joins. (Who proves control, and how a stored session
  is validated, is clp-01 §7.)
- **Item descriptions are not shared truth.** Descriptions of item classes are kept with their source: a description
  the server fetched from Steam replaces one an upload or import supplied, and never the reverse. Notarised facts
  (clp-05 §2.2) read fetched descriptions only.

## 9. Deleting

Records are facts and are never deleted by a write scope. The owner (with a session, not a client) MAY:

- remove an account from crawling (its records stay);
- erase the whole book: every record, credential, share and consent of it, with a tombstone in the audit log and
  withdrawals logged for every notary share (clp-05 §4.4). Erasure is the privacy right; the notary log keeps only
  what it ever held (salted statements naming no one), so erasing a book leaves nothing in the log that identifies
  it.

## 10. Endpoints

All under `/v1/me/ledger`. Today's paths are under `/api/v1/me/ledger`.

| method | path | scope | today |
|---|---|---|---|
| GET | `` (summary) | ledger:read | EXISTS (also served at `/summary`) |
| GET | `/accounts` | ledger:read | EXISTS (in the book view, `GET ""`) |
| POST | `/accounts` | ledger:write | EXISTS |
| DELETE | `/accounts/{steamid}` | session | EXISTS |
| POST | `/accounts/{steamid}/credentials` | ledger:write | EXISTS |
| POST | `/credentials/{id}/verify` | ledger:write | EXISTS |
| POST | `/sync` | ledger:write | EXISTS |
| GET | `/trades` | ledger:read | EXISTS |
| GET | `/trades/{account}/{tradeid}` | ledger:read | EXISTS |
| GET | `/events` | ledger:read | EXISTS |
| GET | `/holdings` | ledger:read | EXISTS. With `?steamid=` it is the private overlay a public backpack page merges client-side (basis, gain, how each copy came), replacing today's embedding of the viewer's ledger in the public pack answer |
| GET | `/looks/{slug}` | ledger:read | EXISTS ("your intel": the owner's own trades, holdings and basis of a look, shown beside public data on any page, never folded into it) |
| GET | `/units/{unit_id}` | ledger:read | EXISTS |
| GET | `/deals` | ledger:read | EXISTS in parts (`/basis/deal`, `/cash/deals`) |
| POST | `/deals/cash` | ledger:write | EXISTS |
| POST | `/deals/{deal_id}/confirm` | ledger:write | EXISTS |
| GET | `/disposals` | ledger:read | EXISTS |
| GET | `/queue` | ledger:read | EXISTS |
| GET | `/corrections` | ledger:read | EXISTS |
| POST | `/corrections` | ledger:write | EXISTS |
| POST | `/corrections/{id}/undo` | ledger:write | EXISTS `DELETE /basis/overrides/{id}`, `POST /bulk/batches/{id}/undo` |
| GET | `/audit` | ledger:read | NEW |
| GET | `/eras` | ledger:read | EXISTS |
| POST | `/eras` | ledger:write | EXISTS |
| DELETE | `/eras/{id}` | ledger:write | EXISTS |
| POST | `/imports` | ledger:write | EXISTS (including the cash imports); clp-jsonl/1 is NEW |
| GET | `/imports/{id}` | ledger:read | NEW |
| GET | `/export` | ledger:read | NEW |
| GET | `/v1/currency-eras` (public) | none | NEW endpoint over EXISTING code |

The reference implementation has many more owner views (the unified feed, craft hats, spending rules, raw records,
coverage, schedule, limits, worth). They are presentation over these records and stay outside clp/1; a server MAY
serve them as extensions.
