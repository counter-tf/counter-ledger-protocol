# CLP-11. Registries

*clp/1, draft. IANA-style registries for every extensible value in clp/1. Until a registry body exists, the
registries are this file, changed by pull request to the specification's repository; the owner of the specification
appoints the designated experts.*

## 1. Procedures

| procedure | meaning (as RFC 8126) |
|---|---|
| **Specification Required** | a stable public document describes the value; a designated expert checks it does not overlap an existing value and does not weaken a MUST of clp/1 |
| **Expert Review** | a designated expert approves; the request names the value, its meaning, and a contact |
| **First Come First Served** | any value not yet taken, with a contact |
| **Protocol Revision** | only a minor (or major) revision of clp/1 adds a value |

Every registry entry has: the value, a one-line meaning, the reference (a section of clp/1 or another document),
the status (`current`, `deprecated`), and a contact. Values beginning `x-` are for private use and are never
registered (clp-00 §6.3).

## 2. Well-known URIs and media types

| URI suffix | document | reference |
|---|---|---|
| `counter-ledger` | the server configuration | clp-00 §8 |
| `ledger-confirmation` | lcp/1 discovery | clp-05, lcp/1 §6 |
| `assured-keys.json` | the notary key set | clp-05 §4 |
| `assured-notaries.json` | the TLSNotary notary registry | clp-05 §8, lcp/1 §8.2 |
| `oauth-authorization-server` | RFC 8414 metadata (already registered) | clp-01 §4 |

Media types used: `application/json`, `application/problem+json`, `application/x-ndjson`, `application/schema+json`,
`text/event-stream`, `text/plain` (C2SP notes), `application/vnd.opentimestamps.v1`. A future revision may register
`application/clp+jsonl`.

HTTP fields defined by clp/1: `CLP-Seen-At`, `CLP-Source`, `CLP-Stale-After`, `CLP-State`, `CLP-Refresh` (clp-02 §4.2).

## 3. Problem types (Expert Review)

`type` is `<base>/problems/<code>`; `code` is the registered value.

| code | status | meaning |
|---|---|---|
| `bad-request` | 400 | malformed request |
| `bad-cursor` | 400 | a cursor the server did not issue |
| `unauthenticated` | 401 | no credential, or a bad one |
| `token-expired` | 401 | the access token expired |
| `forbidden` | 403 | not allowed |
| `scope-missing` | 403 | the token lacks a scope (`detail` names it) |
| `consent-missing` | 403 | a per-account consent is missing (bot actions, private inventory) |
| `inventory-private` | 403 | the account's inventory is private and the caller has no consent |
| `not-found` | 404 | not found, or not visible to the caller |
| `conflict` | 409 | conflicts with the current state |
| `idempotency-conflict` | 409 | the Idempotency-Key was used with another body |
| `withdrawn` | 410 | a withdrawn notary share |
| `gone` | 410 | a sunset endpoint; a cursor past retention |
| `precondition-failed` | 412 | `If-Match` failed |
| `too-large` | 413 | body or batch too large |
| `invalid` | 422 | well-formed but refused (`errors` lists why) |
| `scope-refused` | 422 | a scope that can never be granted (`accept`) |
| `proof-refused` | 422 | a Steam proof the verifier refused |
| `steam-key-sent` | 422 | a Steam Web API key was sent as a clp/1 credential |
| `precondition-required` | 428 | `If-Match` required |
| `idempotency-key-required` | 428 | `Idempotency-Key` required |
| `rate-limited` | 429 | the caller's limit (`retry_after`) |
| `upstream-bad` | 502 | an upstream answered wrongly |
| `upstream-paused` | 503 | an upstream (Steam) is paused or failing; not the caller's quota |
| `not-cached` | 503 | an inventory not cached yet; a read is queued |
| `unavailable` | 503 | the server is unavailable |

## 4. Value registries

### 4.1 Inventory sources (Specification Required)

`steam_web_api`, `steam_community`, `owner_credential`, `event_applied`, `partner_push`, `upload` (clp-02 §2).

### 4.2 OAuth scopes (Protocol Revision)

`inventory:read`, `ledger:read`, `ledger:write`, `offers`, `notary`, `share`, `valuation:read`, `shared:read`
(clp-01 §4.2). Never registrable: any scope that accepts a trade offer.

### 4.3 Inventory change kinds (Specification Required)

`appeared`, `left`, `modified`, `snapshot`, `private`, `public` (clp-02 §8).

### 4.4 Change causes and event kinds (Expert Review)

`trade`, `craft`, `unbox`, `drop`, `store`, `support`, `gift_in`, `gift_out`, `market_buy`, `market_sell`,
`market_list`, `consume`, `modify`, `unknown` (clp-02 §8; inferred from the item's change history). Ledger-only event
kinds
(clp-03 §3) share this registry.

### 4.5 Asset link reasons (Expert Review)

`trade` (assetid → new_assetid), `market`, `holdings` (an in-place change), `backpack_tf` (a public history), `history`
(Steam's inventory history), `original_id`.

### 4.6 Webhook event types (Specification Required)

`inventory.changed`, `inventory.snapshot`, `inventory.private`, `inventory.public`, `notary.head`,
`offer.changed`, `bot.action`, `share.withdrawn`, `account.added`, `notification.created`,
`provider.prices_changed` (the last three are the events routed between a price service and the ledger).

### 4.6a Dated value sources (Expert Review)

`bptf_history`, `prehistory`, `today`, `none` (clp-04 §5.3).

### 4.7 Spell names (Expert Review)

The names Steam's spell attributes decode to, initialised from the reference parser
and the item schema. A look lists spells by these names, case as registered.

### 4.8 Account roles (First Come First Served)

`main`, `bot`, `alt`, `storage`.

### 4.9 Credential kinds (Expert Review)

`steam_web_api_key`, `steam_refresh_token`, `mannco`, `marketplace_tf`, `stn`, `dmarket`, `cs_deals`, `tf2_tm`,
`btc_wallet` (watch-only addresses), `tf2_automatic` (a bot session URL; operator-only) (clp-03 §1).

### 4.10 Deal kinds (Specification Required)

`trade`, `split`, `brokered`, `move`, `conversion`, `site_in`, `site_out`, `cash_in`, `cash_out`, `gift_in`,
`gift_out`, `steam_in`, `steam_out`, `expense_out`, `market_buy`, `market_sell`, `unclassified_in`,
`unclassified_out` (clp-03 §5).

### 4.11 Correction fields (Expert Review)

`kind`, `basis`, `proceeds`, `price`, `terms`, `is_move`, `is_gift`, `is_site`, `look`, `partner_is_self`,
`split_pair`, `commission`, `delivery` (clp-03 §7; `basis_override` kinds and bulk actions).

### 4.12 Currencies (Expert Review)

`keys`, `refined`, `earbuds`, `bills_hat`, `max_head`, `houwar`, `gfp`, `tod_ticket`, `australium`, `usd`, `btc`
(clp-03 §6.3).

### 4.13 Import formats (Specification Required)

`clp-jsonl/1`, `steam-trade-history`, `steam-inventory-history`, `steam-market-history`, `steam-inventory`
(GetPlayerItems or community JSON), `mptf-export`, `mptf-csv`, `mannco`, `paypal-csv`, `dabble`, `backpack-tf`
(clp-03 §8.2).

### 4.14 Value methods (Expert Review; providers register their own)

`sales`, `catalog`, `pricecheck`, `market`, `spell_prior`, `baseline`, `unpriced`, `untradable` (clp-04 §4; the
reference provider's).

### 4.15 Value buckets (Protocol Revision)

`verified`, `estimated`, `rough`.

### 4.16 Valuation providers (Expert Review)

| id | name | operator | reference |
|---|---|---|---|
| `price-assistant` | TF2 Price Assistant | the reference operator | clp-04 §6.5 |

### 4.17 Verification failure reasons (Specification Required)

`unknown version`, `unknown key`, `outside the key's window`, `signed after the key's revocation`, `bad signature`,
`malformed`, `inconsistent statement`, `padding disclosed`, `<label>: bad salt`, `<label>: not in the signed record`,
`not in the log`, `inconsistent heads`, `missing cosignature`, `anchor mismatch` (clp-05 §6).

### 4.18 Sharing parts and uses (Specification Required)

Parts: `custody`, `deals`, `packs`, `cash_deals`, `market`, `accounts` (clp-06 §2.1). Uses:
`aggregate`, `pricing` (clp-06 §2.2).

### 4.19 Public profile rows and boards (Expert Review)

Rows: `assured_since`, `volume`, `best_trades`, `highlights`, `rarest_spells`. Boards: `biggest_verified`,
`rarest_spells`, `most_verified` (clp-06 §5).

### 4.20 Association kinds and roles (Specification Required)

Kinds: `alias`, `same_operator`, `group`, `bot_of_service`, `bot_user`, `ownership_change`. Roles: `member`, `bot`,
`user`, `service`, `account`, `new_owner`, `previous_owner`. Sources: `suggested`, `inferred`, `self_declared`
(clp-07).

### 4.21 Ban kinds (Expert Review)

`steam_vac`, `steam_game`, `steam_community`, `steam_trade`, `backpack_tf`, `steamrep`, `marketplace_tf`,
`mannco` (clp-08 §5).

### 4.22 Bot consent scopes (Protocol Revision)

`cancel`, `resend`, `move` (clp-08 §4.1). Never registrable: `accept`, and anything that accepts.

### 4.23 Conformance classes (Protocol Revision)

`core`, `identity`, `inventory`, `inventory-compat`, `feed`, `records`, `valuation`, `provider`, `notary`,
`notary-confirm`, `notary-witness`, `sharing`, `associations`, `offers` (clp-00 §3.2).

### 4.24 Notary tiers (Protocol Revision of lcp/1)

`ledger_assured`, `other_side_seen`, `double_ledgered`, `steam_proven` (clp-05 §2.4).

### 4.25 Log record kinds (Protocol Revision of lcp/1)

`entry`, `withdraw`, `revoke`, `key`, `notary`, `handoff` (a site-book hand-off), `answer` (a "holds" confirmation
answer, clp-05 §5); proposed: `holding` (clp-05 §9).

### 4.26 Fact label prefixes (Specification Required)

Shared (Steam's): `trade.`, `party.`, `asset.`. The ledger's own: `look.`, `orig.`, `deal.`, `source.`; reserved:
`pad.`. Proposed for holding statements: `holder`, `read.`, `item.` (clp-05 §9).

### 4.27 Extensions (First Come First Served)

Empty. Names a server may serve under `/v1/ext/<name>/` and list in discovery.

### 4.28 Consent kinds (Specification Required)

`client`, `share`, `bot`, `profile`, `corroborate` (clp-01 §5).

### 4.29 Freshness states (Protocol Revision)

`fresh`, `stale`, `private`, `unreadable`, `unknown` (clp-02 §4.2).
