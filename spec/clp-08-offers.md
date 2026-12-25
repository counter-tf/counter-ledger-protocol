# CLP-08. Offers and bots

*clp/1, draft. Class: `offers`. Scope `offers` (clp-01 §4.2) plus, for anything that acts, a per-account bot consent
(§4).*

## 1. The rule: a person accepts

**No clp/1 operation accepts a trade offer, and no scope or consent can grant one**. There is no
`accept` endpoint, no `accept` scope, no rule that accepts, no batch that accepts. A request for such a scope is
refused by name (422 `scope-refused`). Accepting is done by a person, in Steam.

The reference implementation goes further and has no decline or counter either: its bot transport has `cancel` and
`send` only, and a static test walks the modules for anything else. clp/1 keeps that: declining an incoming offer is
not in clp/1 (open issue Q-10).

## 2. Reading offers

- `GET /v1/me/offers`: the owner's offers as Steam's `IEconService/GetTradeOffers` shows them (`Offer`: the offer id,
  account, partner, Steam's `ETradeOfferState`, sides, times, message), with the ledger's reading: the key-stack
  `priority`, `funding`, `bot_mode`, and the partner's `risk` (§5).
- `POST /v1/me/offers/sync`: read Steam's offers now, through the limiter (a 429 pauses; it never marks the key bad).
- Offers are read from caches, with their "seen at", never by re-reading Steam for every proposal (owner rule
  "sync once, apply the differences").

## 3. Key stacks and proposals

### 3.1 Key stacks

A `KeyStack` per account says which keys sit in which offers: a **locked** offer (top priority) holds its keys so no
other offer uses them; **fishing** offers may share and over-commit the rest. When a fishing offer is accepted, the
offers it drew from become underfunded; a locked offer stays valid.

### 3.2 Proposals

`POST /v1/me/offers/proposals` (`Idempotency-Key` required) drafts an offer: account, partner (and trade token for a
non-friend), the assets to give and receive (from the cache, clp-02), message, priority, and `mode`:

- `propose` (the default): a draft only. The answer carries a deal check (both sides valued, facts and opinion apart,
  clp-04), the partner's risk, and a Steam link a person opens to send it.
- `act`: the server acts now through the account's bot, but only where a consented scope covers the action. Sending
  a **new** offer to a third party is not one of the scopes (`cancel`, `resend`, `move`), so a server answers `act`
  on a new third-party proposal with `state: refused` and the reason, and the proposal stays a draft a person sends
  (open issue Q-10). `act` applies to moves between the owner's own accounts (scope `move`).

Proposals never use an asset the cache last saw more than the server's tolerance ago without saying so (the reference
tolerance: 1 hour for its own side, 10 minutes for keys).

## 4. Bot consent and actions

### 4.1 Consent per account and scope

A user MAY let the ledger act through an account's bot session, per account, per scope:

| scope | lets the ledger |
|---|---|
| `cancel` | cancel one of the account's own sent offers |
| `resend` | send again an offer of the account's that broke or expired |
| `move` | move keys, metal and items between the owner's own accounts (an offer to oneself, which a person accepts) |

Registry: clp-11 §4.22. `accept` is refused by name. Consent is read **when each action runs**, never cached: a
revoke stops the next step of a running batch. Every action, proposed, done or refused, is logged with its
effective mode and why. The main account stays manual unless the owner opts it in.

### 4.2 Mode

`propose` is every user's default. A user may set their default to `act`; a rule may set its own; a trade may set
its own. Precedence: trade > rule > user default. Act never bypasses consent: act without consent proposes and says
why.

### 4.3 Endpoints for actions

- `POST /v1/me/offers/{tradeofferid}/cancel` (scope `cancel`), `POST .../resend` (scope `resend`),
  `POST /v1/me/moves` (scope `move`, `Idempotency-Key` required).
- `GET /v1/me/bot-consents`, `PUT /v1/me/bot-consents` (session only: a client cannot grant itself bot scopes),
  `DELETE /v1/me/bot-consents/{account}`.

A refused action answers 403 `consent-missing` with the scope it lacked, and nothing was sent.

## 5. Risk signals

`GET /v1/me/partners/{steamid}` returns `PartnerRisk`: the risk model's reading **in words** (`low`, `elevated`,
`high`, `unknown`) and its score, the partner's **bans** with their source (Steam VAC, game, community and trade
bans; backpack.tf; SteamRep; marketplace.tf: clp-11 §4.21), account age, the count of counted public associations
naming the partner (clp-07), and the owner's own private notes.

- Risk is a **signal, not a verdict**: a server MUST show it in words beside the bans it rests on, and MUST NOT block
  a user's own trade on it.
- Bans and associations are public facts; the score is the server's opinion (labelled so, as clp-04 does for
  prices).
- The owner's notes are private to the owner.

## 6. Notifications

A server MAY push offer events to the owner (Web Push today) and SHOULD offer them as
webhook event types `offer.changed` and `bot.action` (clp-11 §4.6) to clients with `offers`.

## 7. Endpoints

| method | path | scope | today |
|---|---|---|---|
| GET | `/v1/me/offers` | offers | EXISTS |
| POST | `/v1/me/offers/sync` | offers | EXISTS |
| GET | `/v1/me/offers/stack` | offers | EXISTS |
| POST | `/v1/me/offers/proposals` | offers | EXISTS in parts (offer suggestions, deal check and batch offers) |
| POST | `/v1/me/offers/{tradeofferid}/cancel` | offers + bot `cancel` | EXISTS |
| POST | `/v1/me/offers/{tradeofferid}/resend` | offers + bot `resend` | EXISTS |
| POST | `/v1/me/moves` | offers + bot `move` | EXISTS |
| GET | `/v1/me/partners/{steamid}` | offers | EXISTS |
| GET | `/v1/me/bot-consents` | offers | EXISTS |
| PUT | `/v1/me/bot-consents` | session | EXISTS |
| DELETE | `/v1/me/bot-consents/{account}` | offers | EXISTS |
