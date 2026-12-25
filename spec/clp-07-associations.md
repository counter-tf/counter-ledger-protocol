# CLP-07. Account associations

*clp/1, draft. Class: `associations`.*

## 1. What an association is

An association ties public Steam accounts together **for a time**. Traders know things no detector sees: three
accounts are one operator; a service's bot was run by one person from March to July; a bot changed owners in May.
Those facts decide whether a change of hands is a sale or a wash (clp-04 §3.2), and whether k ledgers are really k
people (clp-06 §4.1). clp/1 publishes them as a **public dataset with provenance**, reviewed by people.

| kind | members (roles) | one party on a day in the window |
|---|---|---|
| `alias` | two `member`s | the two |
| `same_operator` | two or more `member`s | any two |
| `group` (a trading group or partnership) | two or more `member`s | any two |
| `bot_of_service` | a `bot`, and the `service` | none: the account is a bot to the walk |
| `bot_user` | a `bot` and its `user` (the service optional) | the bot and its user; the bot's stay is the user's |
| `ownership_change` | the `account`, its `new_owner` or a `service`, optionally its `previous_owner`; `valid_from` is the day it changed hands | the account and the new owner from then; the account and the previous owner before |

Registry: clp-11 §4.20.

## 2. Time

An association links its accounts only on a day `valid_from <= day < valid_to` (an open end open). On any other
day the accounts are separate parties. A reviewer corrects a wrong window rather than rejecting a suggestion that is
right about the accounts. Windows are dates (UTC days).

## 3. Review

- **Suggest**: anyone signed in. Accounts by SteamID64 or a `steamcommunity.com/profiles/<id>` link (a custom
  `/id/` link is refused: resolving it would call Steam for an unauthenticated user's input). A suggestion says why:
  an evidence link (public pages, at most five) or a note. Limits: 20 a day, 50 pending per user; a duplicate of a
  pending or accepted one is refused.
- **Review**: the operator's reviewers accept, reject with a reason the suggester reads, or edit the window. Code
  never accepts: review is the only path to `accepted`.
- **Self-declare**: a signed-in user may declare an association naming **only** accounts they proved are theirs
  (clp-01 §7: a verified Steam sign-in), in a role that makes it theirs (a member; never a service's bot). Shared, it
  counts at once ("declared by the owner of these accounts"); unshared, it stays theirs and changes nothing. A
  reviewer may still reject it. A declaration that names **any** account its declarer did not prove is a suggestion:
  it waits for review, counts for nothing and shows nowhere public until accepted. An `ownership_change` or a
  `bot_user` **always** waits for review, whoever declares it: it speaks for an account's other party (a bot's
  user, an owner before or after), which no sign-in of the declarer's proves.
- **Inferred**: a server's own detectors MAY file `inferred` suggestions; they never count until a reviewer accepts
  them.

**What counts:** `status = accepted`, or `source = self_declared`, shared, pending, every account proven by its
declarer (`proven`, recorded when declared) and of a kind other than `ownership_change` and `bot_user`. Nothing else
moves a verdict or shows publicly.

## 4. Provenance and privacy

A public association (`PublicAssociation`) carries its accounts, kind, window, service, evidence links, `source`
(`suggested`, `inferred`, `self_declared`), `standing` (`accepted`, `declared`), a sentence of provenance in words
("Suggested by a trader, accepted by a reviewer"; "Found by our detectors, accepted by a reviewer"; "Declared by the
account's owner" for one account, "Declared by the owner of these accounts" for several: never "the account's owner"
of an association naming several), and when it last changed.

It never carries who suggested, declared or reviewed it, the note, a rejection reason, or any site account id,
Discord id or email. The suggester sees their own suggestions with status and reason (`GET /v1/me/associations`);
reviewers see the queue and the audit trail.
Pending, rejected and withdrawn suggestions never show publicly.

## 5. The dataset

- `GET /v1/associations?account=&kind=&cursor=` and `GET /v1/accounts/{steamid}/associations`: the counted
  associations, public, cacheable (`Cache-Control: public, max-age=300`).
- `GET /v1/associations/export?since=` (**NEW**): the whole counted dataset as JSON Lines, one `PublicAssociation`
  per line, ordered by `updated_at`; `since` gives what changed. An association that stops counting (withdrawn,
  rejected on a second review, a self-declaration unshared) is exported again with `standing: "withdrawn"` so
  mirrors can drop it. (Example: [`PublicAssociation--dataset.jsonl`](examples/PublicAssociation--dataset.jsonl).)
- The dataset is published for anyone to use, with its provenance. Its license is the operator's choice (open
  issue Q-16); this draft RECOMMENDS an open-data license with attribution.
- **Federation.** Another clp/1 server MAY import a dataset and serve it. It MUST keep each association's provenance
  and SHOULD name the source server ("accepted by a reviewer at ledger.example"). It **MUST NOT count imported
  self-declarations** (the importing server never saw the declarer prove anything: an imported row is never
  `proven` there) and MAY count only associations its own reviewers accepted.

## 6. How associations are used

- In the arm's-length test (clp-04 §3.2): a pair linked on the day of a change is one party, and the change is a
  wash; a bot's stay with one known user that day is the user's; a service's bot is a bot.
- In k (clp-06 §4.1): ledgers whose accounts are linked count once.
- In risk signals (clp-08 §5): a partner's counted associations are shown as a count and a link.
- Never to name a person: an association links public accounts, never a site user.

## 7. Endpoints

| method | path | auth | today |
|---|---|---|---|
| GET | `/v1/associations` | none | EXISTS `GET /api/v1/associations` |
| GET | `/v1/accounts/{steamid}/associations` | none | EXISTS `GET /api/v1/accounts/{steamid}/associations` |
| GET | `/v1/associations/export` | none | NEW |
| POST | `/v1/associations` | session | EXISTS `POST /api/v1/associations` |
| POST | `/v1/associations/{id}/withdraw` | session (suggester) | EXISTS |
| POST | `/v1/associations/{id}/share` | session (declarer) | EXISTS |
| GET | `/v1/me/associations` | session | EXISTS `GET /api/v1/me/associations` |
| GET | `/v1/associations/review` | reviewer | EXISTS `GET /api/v1/associations/review` |
| POST | `/v1/associations/{id}/review` | reviewer | EXISTS `POST /api/v1/associations/{aid}/review` |
