# CLP-10. Security and privacy considerations

*clp/1, draft. Normative where it says MUST; part of `core`.*

## 1. Security considerations

### 1.1 Assets at risk

| asset | why it matters |
|---|---|
| users' Steam credentials held for crawling (Web API keys, session refresh tokens) | a key reads trade history; a session can move items |
| bot sessions (opt-in, clp-08) | can cancel, resend and move items |
| the notary's record and log keys | forge statements, fork the log |
| books (private trades, partners, costs) | a trader's whole business |
| the link between a site user and their Steam accounts | de-anonymises traders |
| the shared-data feed | row-level trades of consenting books |

### 1.2 Credentials the server holds

- Steam Web API keys, refresh tokens and site keys MUST be encrypted at rest with a key not stored in the same
  database, MUST never appear in a log, an error or an answer (only a 4-character hint), and MUST be usable only
  for the account they were given for.
- A session refresh token is kept, never cookies or passwords (clp-01 §7).
- **One process holds the master key.** The key that decrypts credentials MUST be available only to the ledger's own
  processes, never to a partner's or a co-hosted service's (a price service compromised must not be a ledger
  compromise).
- **Steam keys sent by clients.** The GetPlayerItems-compatible endpoint attracts clients that send their Steam key
  out of habit. A server MUST refuse it without using, logging or storing it (clp-02 §3.3).
- Key health: Steam's own failures never disable a key (clp-03 §2); only a failed user-requested check does. This
  avoids an attacker disabling a user's crawl by inducing Steam errors.

### 1.3 Authorization

- Every private resource is found by the authenticated subject **inside the query** (the book of the session's
  user), never by an id the client sends. An id in a path selects within the caller's own book.
- Scopes and per-account consents are checked on every request and read live (clp-01 §4.2, §5.1).
- Existence of private resources does not leak: not visible is 404 (clp-00 §11).
- **Private answers are an allowlist, not a denylist**: every answer to a request that
  carries credentials (a session cookie, `Authorization`, an API key) is `Cache-Control: private, no-store` with
  `Vary: Cookie` unless its route is listed public (the same answer for everyone, cached on purpose); every other
  answer varies on the cookie. A new route is private by default, and no route that needs a user or a reviewer is
  ever listed public.
- OAuth: PKCE S256 only, exact redirect URIs, refresh rotation with reuse detection, short access tokens, DPoP
  RECOMMENDED for clients that act (`offers`, `notary`, `ledger:write`).
- Bot actions: never accept, consent read when each action runs, every action logged; act mode
  never bypasses consent (clp-08 §4).

### 1.4 The notary

| threat | mitigation | residual |
|---|---|---|
| a user fakes a trade (an edited upload) | only crawler-fetched trades are notarised; uploads are self-reported for ever | none for `ledger_assured` and up |
| a key for another account filed as the user's | trades contradicting the account refuse the key; notarise only verified accounts | an account with no shared trades and no snapshot |
| wash trades to make a "price" | `move` inside a book; accepted associations; the arm's-length test (clp-04 §3.2) | undeclared alts: the statement proves a trade happened, not an arm's-length price |
| re-sharing someone else's proof as yours | a proof says "a party to this trade is …", never "the sender" | anyone holding a share link can pass it on; the verify page has no sign-in, so nothing ties the sender to a party |
| rollback after notarising | issue at status 3 only; a later rollback logs a `revoke` record | the window between completion and rollback |
| the ledger forges or rewrites | signatures, the append-only log, daily anchoring, double ledgering; witnesses and Steam proofs once they run (none does yet) | a lie at fetch time: today every record rests on it |
| a signing key stolen | rotation, revocation with a time, log order; the reference ledger keeps its private keys in the records' database, encrypted under a secret held outside it | records forged between compromise and detection; a thief with the database and that secret holds the keys |
| a split view (two logs) | consistency proofs, clients pinning heads; witnesses' cosignatures once witnesses run | until then, two readers shown different logs find out only by comparing heads with each other |
| brute-forcing commitments | 256-bit per-leaf salts; the statement carries only a root | none known |
| metadata leaks (`n`, indexes) | padding to a power of two of at least 16 (layout 1: a multiple of 8); salt-ordered leaves | the trade's rough size |
| the service disappears | proofs verify offline with the published keys and anchored checkpoints | the live log check needs the service or a mirror |

### 1.5 Steam proofs

A Steam proof trusts its TLSNotary notary for the session's integrity. A ledger's own notary alone (`ours`) means a
forgery needs the ledger and the trader together; independent and TEE-attested notaries narrow it further (clp-05
§8). A proof never names the key's owner; the ledger's proof of control does.

### 1.6 Webhooks and outbound requests

- Webhook URLs MUST be HTTPS and MUST resolve to public addresses at every delivery (no RFC 1918, loopback,
  link-local, metadata endpoints; re-resolve and pin per delivery against DNS rebinding).
- Deliveries are signed (Standard Webhooks); receivers check the signature and the timestamp.
- Every call to Steam or another upstream goes through one shared limiter; a client's request never fans out into
  unbounded upstream calls (clp-00 §10). Rotating IPs or keys to get around an upstream's per-IP or per-key limit is
  not allowed.

### 1.7 Denial of service

Batch sizes are capped (100 inventories, 5,000 valuation items, 1,000 feed items a page); confirm and verify are
limited per client; imports are jobs, not synchronous work; a cold inventory answers at once with a queued read.

### 1.8 Supply chain of the verifier

The verify page and verifiers SHOULD be reproducible static code a user can run offline (`tools/verify-vectors.mjs`
is a minimal example). A verifier fetched from the ledger it verifies proves little against that ledger: publish
the verifier through a second channel (a package registry, the public repository) and pin its hash.

## 2. Privacy considerations

### 2.1 Categories

| category | examples | who may see it |
|---|---|---|
| public data | public inventories, public Steam profiles, backpack.tf listings, public item histories | anyone; showable and linkable |
| private data | a book (trades, partners, costs, proceeds, holdings, accounts), private inventory copies, offers, key stacks, notes, the user↔Steam link, consent history | the owner, and clients they granted |
| shared data | rows of parts a book turned on | approved partners row by row (`pricing` use); everyone else only as k ≥ 3 aggregates (`aggregate` use) |
| site-internal identifiers | site account ids, Discord ids, emails, API key ids, IPs, who suggested or reviewed | the operator only; never in a response another person may read |

### 2.2 Rules (MUST)

1. **Only what Steam shows publicly, unless the owner consents** (clp-02 §6). A private account is private in the
   cache's public answers from the next read.
2. **Private answers stay private end to end**: `/v1/me/...` and any credentialed or token-scoped answer not on the
   public allowlist (§1.3) carry `Cache-Control: private, no-store` and `Vary: Authorization, Cookie`; never in a
   shared or in-process cache; never in a service worker; never folded into a public answer.
3. **Public verdicts are public-only**: anything a public page judges (a sale, a wash, a holder) is judged from
   public data and counted associations, never from a book's private stays or groups.
4. **k ≥ 3, merged by associations**, for anything about other ledgers' trades shown to a user; the viewer's own
   never count (clp-06 §4).
5. **Every share is opt-in, per part and per use**, revocable at once, with tombstones to partners (clp-06).
6. **No public ids**: no site account id, key id, Discord id, email or IP in any answer another person may read.
7. **Counterparties never opted in**: never name a counterparty on a share without their own consent, checked when
   the share is served (lcp/1 §7); warn the owner that disclosing asset ids can re-identify a counterparty.
8. **Providers see looks, not people** (clp-04 §6.2).
9. **Export and erasure**: a book is exportable in full (clp-03 §8) and erasable (clp-03 §9); the notary log keeps
   only salted statements that name no one.
10. **Associations** name public accounts and how they stand, never who suggested or reviewed them (clp-07 §4).

### 2.3 Residual privacy risks

- **Timing and size.** A notary entry's `issued_at` and `n` say roughly when a book's trade was fetched and how
  many assets it had. Padding reduces `n`'s precision; backfilled batches reduce timing precision.
- **Confirmation probes.** A ledger that does not hold a trade still learns a probe; someone who knows both
  steamids could search for it (lcp/1 §5.1). Askers should ask only ledgers the counterparty named.
- **Inference from public data.** Public inventories and public histories are public; joining them can reveal a lot.
  clp/1 does not make public data private; it keeps the server's private data from joining it.
- **Sybils in k.** One person with several unlinked books counts as several ledgers until an association links
  them. k is a floor, not a guarantee.
- **The shared-data feed** carries counterparties' public steamids row by row to approved partners (clp-06 §6.4);
  their use is bound by agreement and by the no-display rule, not by cryptography.

### 2.4 Regulatory notes (informative)

Books are personal data. Operators in jurisdictions with data-protection law will need a lawful basis (contract for
the owner's own book; consent for sharing), access and erasure (clp-03 §8, §9), processor agreements with partners
on the shared-data feed, and a record of processing. The consent records (clp-01 §5) are designed to be that record.
