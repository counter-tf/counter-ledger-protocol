# CLP-01. Identity and authorization

*clp/1, draft. Classes: `core` (§2, §3), `identity` (the rest).*

## 1. Overview

Three kinds of caller reach a clp/1 server:

| caller | credential | reaches |
|---|---|---|
| anyone | none | public data within anonymous limits |
| a **user** (a trader) | a session from Steam OpenID sign-in (§7), or an OAuth access token a client got for them (§4) | their own book, their own inventories, their sharing and consents |
| a **partner** (a site, a bot, a provider) | an API key (§8), or an OAuth client's `client_credentials` token | public data at partner limits; the shared-data feed (clp-06 §6) when approved |

A user's identity is the Steam accounts they proved they control. A server never asks for a Steam password, never
holds a user's Steam session for sign-in, and never accepts a Steam Web API key as a clp/1 credential.

## 2. Credentials on a request (core)

- `Authorization: Bearer <token>` carries an OAuth access token or an API key. A server MUST accept both there.
- `Authorization: DPoP <token>` with a `DPoP` proof header (RFC 9449) carries a sender-constrained token. A server
  that issues DPoP tokens MUST check the proof.
- `X-API-Key: <key>` is accepted for compatibility and is **deprecated**: servers SHOULD send `Deprecation` on answers
  to it (clp-00 §6.4).
- A first-party web session is a cookie (`HttpOnly`, `Secure` on https, `SameSite=Lax`) set by the sign-in callback. A
  server MUST require a CSRF defence for cookie-authenticated writes (SameSite plus an Origin check, or a token).
- The Steam-compatible inventory paths also take `?key=` (clp-02 §3.3), because Steam's clients send it there.

A request with two credentials that name different users MUST be refused (400 `bad-request`).

## 3. Subjects (core)

- A user is a **subject**. A server MUST NOT reveal its internal user id to anyone but that user.
- OAuth tokens and introspection name the subject by a **pairwise identifier** (`sub`): stable for one (user,
  client) pair and different for every client, so two clients cannot join their users by `sub` (as OpenID Connect's
  pairwise subject type).
- The Steam accounts a user proved are listed to the user (`GET /v1/me`) and, per grant, to a client the user
  granted a per-account scope for. A SteamID is public data; the **link** between a SteamID and a user of this server
  is private.

## 4. OAuth 2.1 (identity)

### 4.1 The authorization server

A server claiming `identity` MUST be an OAuth 2.1 authorization server for its own API:

- metadata at `/.well-known/oauth-authorization-server` (RFC 8414): example
  [`examples/AuthorizationServerMetadata--reference.json`](../examples/AuthorizationServerMetadata--reference.json);
- the authorization code grant with PKCE `S256` (RFC 7636) only. No implicit grant, no password grant; `plain` PKCE
  MUST be refused;
- exact redirect URI matching; `state` REQUIRED;
- refresh tokens rotated on every use, with reuse detection: a second use of a spent refresh token revokes the whole
  grant;
- access tokens live at most 1 hour (10 minutes RECOMMENDED); refresh tokens at most 90 days idle;
- `client_credentials` for confidential partner clients (`private_key_jwt`, RFC 7523), for partner scopes only;
- revocation (RFC 7009) and introspection (RFC 7662);
- dynamic client registration (RFC 7591) MAY be offered; a client asking for `offers`, `notary`, `ledger:write` or
  `shared:read` stays `pending` until the operator reviews it (`ClientRegistration.review_state`).

### 4.2 Scopes

| scope | grants | per account | who may get it |
|---|---|---|---|
| `inventory:read` | the user's own inventories including private copies (clp-02 §6); the feed for them | yes | any client the user approves |
| `ledger:read` | the book: accounts, trades, events, units, deals, basis, disposals, corrections, audit, export | no | any client the user approves |
| `ledger:write` | add accounts, credentials, imports, corrections, cash deals, era marks; start a sync. Never delete a record (clp-03 §9) | no | reviewed clients |
| `offers` | read offers, key stacks and partner risk; draft proposals. Acting (cancel, resend, move, send) also needs the per-account bot consent of clp-08 §4 | yes | reviewed clients |
| `notary` | the user's notary entries; create and withdraw shares; attach Steam proofs | no | reviewed clients |
| `share` | read and change the user's sharing parts, public profile rows and association self-declarations | no | reviewed clients; turning a part **on** through a client MUST show the user the server's own consent screen (§5.2) |
| `valuation:read` | valuations with the user's own cost basis attached (`owner_context`) | no | any client the user approves |
| `shared:read` | the shared-data feed (clp-06 §6). `client_credentials` only | n/a | partners the operator approved under a written agreement |

Public endpoints need no scope. A token MUST carry only scopes the user granted; a server MUST check the scope, and
for per-account scopes the account, on every request, and answer 403 `scope-missing` (or 404 where existence would
leak, clp-00 §11).

No scope grants accepting a trade offer. A request for a scope named `accept`, `offers:accept` or similar MUST be
refused (422 `scope-refused`) (clp-08).

### 4.3 The ledger as the identity provider

When the ledger and a price service are separate (the split this protocol serves), the ledger SHOULD be the OpenID
Connect provider for both: it holds the users, their Steam accounts and their consents, and the price service signs
users in through it (`openid` scope, an ID token naming a pairwise `sub`; `GET /v1/me` serves as userinfo). Today the
users and their identity providers are tables of the price assistant, so this is **NEW**: identity is the seam to
split out.

### 4.4 What is new

The reference implementation has sessions and API keys today; the OAuth server, scopes, pairwise subjects,
introspection and registration are **NEW**.

## 5. Consent records (identity)

### 5.1 The record

Every grant a user makes is a **consent record** (`Consent` model): an OAuth grant to a client, a sharing part
turned on, a bot consent for one account, a public profile row, the lcp/1 `corroborate` setting. A consent has its
kind, the scopes, the accounts (for per-account scopes), when it was granted, the version of the text the user was
shown (`terms_version`), and, once revoked, when.

- Consent records are append-only. Changing a grant writes a new record that `supersedes` the old one and revokes
  it. A server MUST keep revoked records for the life of the book (they are the user's audit of who could read
  what), and MUST show them to the user (`GET /v1/me/consents`).
- Every consent defaults to off. Nothing is shared, granted or acted on until the user turns it on.
- A consent is read **when it is used**, never cached across requests: revoking it stops the next use, including
  the next step of a running batch.

EXISTS in parts: sharing settings, bot consents, profile rows and notary settings. The unified consent list is
**NEW**.

### 5.2 The consent screen

The authorization endpoint MUST show, in words, each scope, each account it covers, and the client's name, site and
policy links, before the user approves. Turning a sharing part on, or granting a bot scope, MUST be done on the
server's own pages (or `PUT` endpoints with a session), never implied by an OAuth approval alone: a client with
`share` may ask the server to show the user the part's own consent page.

## 6. Revocation (identity)

- `DELETE /v1/me/consents/{id}` revokes one consent at once. For a client grant it revokes every access and refresh
  token of the grant; for a sharing part, the part stops counting at once (clp-06 §2.3); for a bot consent, the next
  action finds no consent (clp-08 §4).
- `POST /oauth/revoke` (RFC 7009) revokes a token; revoking a refresh token revokes its grant.
- Removing a Steam account from the book (`DELETE /v1/me/ledger/accounts/{steamid}`) revokes every per-account
  consent naming that account.
- A server MUST make revocation effective within 60 seconds on every node, and SHOULD make it immediate. Access
  tokens that are self-contained (JWTs) MUST then be short-lived enough to meet that, or checked against a
  revocation list.

## 7. Steam OpenID sign-in (identity)

- `GET /v1/auth/steam/login` redirects to `https://steamcommunity.com/openid/login` (OpenID 2.0, identifier select).
- The login MUST bind the attempt to the browser: a random `state` (at least 128 bits) in a short-lived (10 minutes),
  signed, HttpOnly, SameSite=Lax cookie (Secure on https), also carried in the `return_to` query.
- `GET /v1/auth/steam/callback` MUST, before trusting `openid.claimed_id`:
  - find the browser's `state` cookie and the same `state` in the query (else 400, and set no cookie);
  - require `openid.return_to` to equal, exactly, the URL this attempt sent (the RP's check, OpenID 2.0 §11.1:
    Steam's `check_authentication` does not make it, so an assertion another site received still verifies there);
  - require `openid.op_endpoint == https://steamcommunity.com/openid/login`, `openid.mode == id_res`,
    `openid.claimed_id == openid.identity`, and the whole claimed id to match
    `^https://steamcommunity\.com/openid/id/\d{17}$`;
  - require `op_endpoint`, `claimed_id`, `identity`, `return_to`, `response_nonce` and `assoc_handle` among
    `openid.signed`, and a `response_nonce` at most 15 minutes old;
  - verify the assertion with Steam (`openid.mode=check_authentication`);
  - record `openid.response_nonce` and refuse one already used (keep them at least as long as an assertion may be
    accepted).
- A successful sign-in is **proof of control** of that SteamID at that moment. A server records it (time, method
  `steam_openid`) on the account in every book that lists it; lcp/1 statements cite it as `control` (clp-05 §2).
- A login callback MUST NOT link or merge accounts: it signs the browser in as the account the provider proved,
  whoever was signed in before. Linking a second SteamID (or another provider) is its own,
  authenticated action: a sign-in at most 10 minutes old, its own `state`, the provider's proof, then a confirmation
  page naming both accounts. If the identity already belongs to another account of the server, the two accounts are
  merged only when that page says so and the user confirms.
- A server MAY offer other sign-ins (Discord today); they identify a user but prove control of no Steam account, and
  link nothing they report (a Discord account's Steam connection links nothing).
- These rules are tested by T-ID-8 in clp-12.

**Proof of control by session.** An account whose owner stored a Steam session with the ledger (a refresh token,
obtained by the Steam sign-in form the ledger shows: QR through `IAuthenticationService` or login plus Steam Guard)
is controlled while that session is valid. A server MUST keep only the refresh token, encrypted, and MUST NOT ask
for cookies.

A stored session is proof of control **only once Steam itself validated it** (a pasted
`steamLoginSecure` the server only parsed counted as control of any SteamID, forever when its JWT had no `exp`):

- A server MUST NOT take a session from the owner's paste. The only way in is the sign-in form above.
- A session counts from when Steam named its SteamID to the server: the sign-in form's tokens handed by
  `IAuthenticationService` to the server itself, or an authenticated request whose answer names the SteamID
  (`GET https://steamcommunity.com/chat/clientjstoken` answers `{"logged_in": true, "steamid": ...}`). The server
  records when, and the window the session's token covers
  (`control_proof`: from its token's issue, the JWT `iat`, but never before the session was stored, to its token's
  `exp`; with no `iat`, from the validation itself, so a session row made long ago
  whose token was replaced proves nothing before the new token), and validates again once that window passes or a
  newer token is stored.
- A session whose token has no `exp`, an `exp` out of range, or no JWT shape (three base64url parts, a JSON header
  with an `alg` other than `none`, a JSON payload whose `sub` is the cookie's SteamID) MUST be refused outright.
- Nothing a session fetched before Steam validated it, or outside the validated window, backs a notarised record
  (clp-05 §2.4).

## 8. API keys (identity)

- A signed-in user creates keys (`POST /v1/me/api-keys`); the secret is returned once and stored only as a hash. A cap
  per subscription tier applies.
- A key carries partner scopes only: public reads, the inventory cache of public inventories, valuations without
  owner context. A key never reads a book; for that a client uses OAuth.
- A key names its creator to the operator, never to anyone else (a public answer carries no key id).
- Keys are revoked at once by `DELETE /v1/me/api-keys/{id}`.

## 9. Security notes

- Tokens and keys are secrets: never in a URL (except the Steam-compatible `key`, which a server SHOULD then strip
  from every log), never in a problem detail, never logged.
- A server MUST refuse a Steam Web API key presented as a clp/1 credential (a 32-hex string) with 422
  `steam-key-sent`, MUST NOT forward it, and MUST NOT log it (clp-02 §3.3).
- Rate limits apply per subject and per client (clp-00 §10).
- OAuth `state` is REQUIRED for every third-party sign-in, Discord included, bound to the browser as in §7; a server
  SHOULD use PKCE (S256) wherever the provider accepts it.
- Sessions MUST be revocable on the server: logout ends that session (a self-contained session token is put on a
  deny-list until it expires), and "sign out everywhere" ends every session of the user (a per-user epoch). Cookies
  are cleared with the attributes they were set with.
- A write that rides a session cookie MUST come from the server's own pages: a server checks `Origin` (or `Referer`)
  against its own origins, or uses a double-submit token.
- See clp-10 for the threat model.

## 10. Endpoints

| method | path | class | today |
|---|---|---|---|
| GET | `/.well-known/oauth-authorization-server` | identity | NEW |
| GET | `/v1/auth/steam/login` | identity | EXISTS `/api/v1/auth/steam/login` |
| GET | `/v1/auth/steam/callback` | identity | EXISTS `/api/v1/auth/steam/callback` |
| POST | `/v1/auth/link/{provider}/start` | identity | EXISTS `/api/v1/auth/link/{provider}/start` |
| GET | `/v1/auth/link/pending` | identity | EXISTS `/api/v1/auth/link/pending` |
| POST | `/v1/auth/link/confirm` | identity | EXISTS `/api/v1/auth/link/confirm` |
| POST | `/v1/auth/logout` | identity | EXISTS `/api/v1/auth/logout` |
| POST | `/v1/auth/logout/everywhere` | identity | EXISTS `/api/v1/auth/logout/everywhere` |
| GET | `/oauth/authorize` | identity | NEW |
| POST | `/oauth/token` | identity | NEW |
| POST | `/oauth/revoke` | identity | NEW |
| POST | `/oauth/introspect` | identity | NEW |
| POST | `/oauth/register` | identity | NEW |
| GET | `/v1/me` | core | EXISTS `/api/v1/auth/me` |
| GET | `/v1/me/consents` | identity | NEW (pieces exist: §5.1) |
| DELETE | `/v1/me/consents/{id}` | identity | NEW |
| GET | `/v1/me/api-keys` | identity | EXISTS `GET /api/v1/keys` |
| POST | `/v1/me/api-keys` | identity | EXISTS `POST /api/v1/keys` |
| DELETE | `/v1/me/api-keys/{id}` | identity | EXISTS `DELETE /api/v1/keys/{key_id}` |
