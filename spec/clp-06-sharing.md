# CLP-06. Sharing and aggregates

*clp/1, draft. Class: `sharing`.*

## 1. Principles

- **Your ledger seeps in, never leaks.** A user's own ledger helps them on every page (their own context, private,
  clp-03 `looks/{slug}`), and reaches nobody else unless they share.
- **Nothing is shared until the owner turns it on**, part by part.
- **Turning a part off stops it at once**: every aggregate, feed and partner copy reflects it on the next read, and
  partners delete the rows (§6.3).
- **Others' ledgers show only as aggregates of k ≥ 3** distinct operators (people) other than the viewer, with coarse
  counts and a band read through grid cells.
- **People share for an edge and for vanity.** Sharers see what non-sharers do not (reciprocity, §4.3); a public
  profile shows what its owner ticked (§5). The free public showcase stays the hook.

## 2. Parts and uses

### 2.1 Parts

| part | what it shares | default |
|---|---|---|
| `custody` | item custody: which ids an item had and when it was in the book (feeds public item history, clp-02 §12) | off |
| `deals` | deal prices of trades, per item, in keys and metal | off |
| `packs` | backpack snapshots (the book's accounts' inventories, as observations: fewer crawls for everyone) | off |
| `cash_deals` | cash deals, as keys at the deal's rate (never dollars, a payment method or a processor) | off |
| `market` | Community Market buys and sales | off |
| `accounts` | which accounts are the book's: one holder for the arm's-length test (read live; nothing exported) | off |

Registry: clp-11 §4.18. Offers, key stacks and private notes are
never a part and never shared.

### 2.2 Uses (NEW)

A part's rows can serve two uses, and the owner chooses each:

| use | what | k |
|---|---|---|
| `aggregate` | counted into k-anonymous displays (§4): bands, coarse counts, teasers | k ≥ 3 operators, per look and frozen window |
| `pricing` | read row by row by approved partners' models (§6): a price service's sale evidence, its wash test | none: row-level, never shown per row |

clp/1 makes the two uses separate consents (`SharingSettings.uses`), so an owner can give their deals to the k-anonymous ranges
without giving them, row by row, to a pricing model. A server MUST ask for each use separately and MUST NOT infer
one from the other. Whether the pricing use needs a minimum number of sharers is open issue Q-3.

### 2.3 Turning a part off

A part turned off stops counting at once: the server reads parts live, so no aggregate, feed page or
answer computed after the switch includes it, and it emits tombstones for the part's rows on the shared-data feed
(§6.3). A look that drops below k hides at once.

## 3. Endpoints for the owner

- `GET /v1/me/sharing`, `PUT /v1/me/sharing` (scope `share`; a part turned **on** through a client needs the server's
  own consent page, clp-01 §5.2).
- Every change is a consent record (clp-01 §5) and an audit record (clp-03 §7).

## 4. k-anonymous aggregates and reciprocity

### 4.1 The rule

What a user sees of other ledgers' shared trades is an aggregate per look over **at least k = 3 distinct operators
(people) other than the viewer**, holding **at least k distinct prices**, in a frozen window, drawn only from rows
whose books share the part, with the `aggregate` use.

- **k counts people, not books.** A server MUST:
  - merge books that are one operator: two books whose accounts an accepted (or counted self-declared, clp-07 §2)
    association names, and books of one identity, count once;
  - count a book only when it is an operator: a verified Steam account (clp-01) with independent history (the
    reference: 10 completed trades with accounts outside the book, the first 180 days before the release). An
    unverified or history-less book is no one.
- **Owner-typed prices never count** (clp-03 §8.1): typed cash-deal terms, pinned shares, a deal the owner made. Only
  prices read from a fetched trade or the Community Market.
- **One voice per operator**: an operator's trades of a look count once (their median), so no one person moves the
  aggregate more than another however many rows they add.
- **Frozen weekly.** The window is `[release − 90 days, release)`, `release` the last Monday 00:00 UTC; a book counts
  only if its sharing was set before the release. Nothing an answer shows moves between releases as days pass or as a
  sharer edits, so polling learns no trade's day and probing between edits learns nothing.
- With fewer than k operators or prices nothing about the look shows, not even a count (state `below_k`).
- The viewer's own trades (and those of books joined to the viewer's) never count and never move an answer.
- k is a constant of the server: no request parameter lowers it; a server MAY raise it. Lowering it is a change of
  the protocol, not a setting.
- When one of exactly k operators stops sharing, the look hides at once (off means off, §2.3).

### 4.2 What an aggregate shows

`LookAggregate`: the look, the window, **coarse counts** of operators and trades (a bucket's floor: 3+, 10+, 25+,
100+; never the number), and the **band**: each operator's voice is placed in its cell of a fixed log grid (1, 1.5,
2, 3, 5, 7 × 10^n keys) before anything else; the band is the cells of the voices' middle half's ends (the 25th and
75th percentile positions, outward), widened one cell each side under 6 operators. So the answer depends on any one
person's price only through its cell: no sequence of rows anyone controls narrows another's trade below one cell. Also
`state` (`open`, `counts_only`, `below_k`) and `k`. Never a trade, a single trade's price, an exact count, a date
finer than the window, a ledger, a partner or an account.

**Residual risk** (clp-10 §2.3): an operator the server cannot tell apart from two people (two verified, aged
accounts with history, never associated) still counts twice; a viewer learns at most which cell one trade sits in.

### 4.3 Reciprocity

- A user whose book shares a deal part (`deals`, `cash_deals` or `market`) with the `aggregate` use sees the band
  (`open`).
- A user who does not share sees the counts only (`counts_only`) and "share to see the range": the same k.
- Teasers (up to three looks with "3+ sharers traded X in the last 90 days, range hidden") follow the same k.

Endpoints: `GET /v1/me/aggregates/looks/{slug}` (private: who asks decides `open` or `counts_only`), and
`GET /v1/aggregates/looks/{slug}` (anyone, and partners rendering a look page: the non-sharer's view, `counts_only`
or `below_k`, never the range). Both are computed in the ledger, which holds every book; no row leaves it.

## 5. Public profiles (vanity)

A user MAY make a public profile at `/traders/<handle>`, **opt-in row by row**:

| row | shows | never |
|---|---|---|
| `assured_since` | the month of the first notarised record | the day, the entry |
| `volume` | a tier: 1–9, 10–49, 50–249, 250–999, 1,000+ verified trading partners: the distinct counterparties of the verified trades, accounts that share a book or a counted association (clp-07) one party | the count |
| `best_trades` | up to 5 the owner picked: items, value bucket, month | the price, the partner, the trade id |
| `highlights` | up to 6 held lines the owner picked, by name | accounts, ids |
| `rarest_spells` | the 5 rarest spelled looks held, with public copy counts | where they are held |

- The handle is the owner's choice: 3–20 letters, digits, `-`, `_`; never an id (no run of 9+ digits, no long hex
  run).
- Leaderboards (`GET /v1/traders/boards`) list only profiles that joined each board, ranked by bucket then handle;
  a tie shares a rank.
- Pages are built when read, so unticking a row takes it down at the next read. A server MAY cache a public profile
  for at most 60 seconds and MUST purge that cache when a row is unticked or the profile deleted.

## 6. The shared-data feed (partners)

### 6.1 Purpose

A price service needs the rows books share, row by row, for its models: deal prices as sale
evidence, custody and packs as observations, the book's accounts as one holder. Where the price service and the ledger
are one deployment it may read them directly; where they are separate, it reads them here.

### 6.2 The feed

`GET /v1/share/feed?part=&cursor=&limit=` (scope `shared:read`, `client_credentials`, partners the operator
approved under a written agreement). Each `SharedRow` has its cursor, part, `book` (a **pseudonym stable per (book,
partner) pair**, never the book's id or its owner), the row's own `ref` (opaque: it MUST NOT contain the book's id,
a trade id or an asset id; a reference built from the book's id, as some deployments use internally, must not cross),
and one of:

- `deal`: the look, the original and asset ids, seller and buyer steamids, the price in keys and metal;
- `observation`: an account held an asset at a time;
- `account_group`: the book's accounts, one holder.

Only rows whose part is on **with the `pricing` use** appear. A partner MUST NOT display a shared row, or anything
computed from fewer than k ledgers' rows, to anyone (this applies to everything derived for display); it
MAY use rows in a model whose outputs are opinions about looks (clp-04).

### 6.3 Tombstones

When a part is turned off or a book is erased, the server emits each affected row again with `withdrawn: true`. A
partner MUST delete the row from every store within 24 hours of reading the tombstone, and MUST re-read the feed at
least daily. A partner that falls more than the feed's retention behind (clp-02 §8.2) MUST discard everything it
holds from the feed and re-read from the start.

### 6.4 Steamids in shared rows

Shared rows carry public SteamIDs (the book's accounts and their counterparties). That a given SteamID appears in a
**shared** row reveals that its book shares, which is the point of sharing, but the counterparty never opted in.
A partner MUST treat the counterparty's appearance as private: never display it per row, never say "X traded with a
ledger user". (The reference's public pages read only public verdicts.)

## 7. Endpoints

| method | path | scope | today |
|---|---|---|---|
| GET | `/v1/me/sharing` | share | EXISTS |
| PUT | `/v1/me/sharing` | share (+ consent page) | EXISTS (uses are NEW) |
| GET | `/v1/me/aggregates/looks/{slug}` | session or share | EXISTS |
| GET | `/v1/me/profile` | share | EXISTS |
| PUT | `/v1/me/profile` | share | EXISTS |
| GET | `/v1/traders/boards` | none | EXISTS |
| GET | `/v1/traders/{handle}` | none | EXISTS |
| GET | `/v1/aggregates/looks/{slug}` | none | NEW (the non-sharer's view, computed in the ledger) |
| GET | `/v1/share/feed` | shared:read | NEW (today: the price service reads the shared data from the same database) |

## 8. Parts as consents, not OAuth scopes

An earlier sketch named a scope per part (`share:custody`, `share:deals`, ..., `profile:public`,
`assured:share`, `bot:act:<account>`). clp/1 keeps parts and uses as **consent records** granted to the server
(clp-01 §5), not as OAuth scopes granted to a client: a part shares a book's rows with everyone's aggregates or with
approved partners, whoever the client is. A client with `share` asks the server to show the user the part's own
consent page; the consent record's `scopes` then carry exactly those names (`share:deals` with uses
`aggregate`), so the two vocabularies meet in the consent list. Bot consents work the same way (clp-08 §4).
