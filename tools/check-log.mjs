#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Check a clp/1 ledger's public log without trusting the ledger (clp-05 §3, §4 item 7, §6 steps 13, 14 and 16).
//
//   node tools/check-log.mjs [https://bp.counter.tf] [--memory log-memory.json]
//
// 1. Reads the ledger's discovery file (/.well-known/ledger-confirmation) and its key set.
// 2. Verifies its newest signed checkpoint (a C2SP signed note) with its log key.
// 3. Takes its two newest heads and checks, with a consistency proof, that the later one only added to the earlier.
// 4. With --memory FILE: pins the log's origin and log key the first time, and on every later run checks the new
//    checkpoint is consistent with the one it remembered (a failure is proof of a split view: two histories).
// 5. Checks the newest anchored head's digest is the SHA-256 of its signed note, and prints where its OpenTimestamps
//    proof is: `ots verify` checks that proof against Bitcoin.
//
// What it cannot tell: whether other readers were shown the same history (that needs independent witnesses, clp-05
// §7, and none runs yet), and whether the ledger told the truth when it fetched a trade (clp-05 §3).
// Node 18 or newer; no dependencies. Exit 0 when every check passed, 1 otherwise.
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const memAt = args.indexOf("--memory");
const memoryFile = memAt >= 0 ? args[memAt + 1] : null;
const base = (args.find((a, i) => !a.startsWith("--") && (memAt < 0 || i !== memAt + 1)) ?? "https://bp.counter.tf").replace(/\/$/, "");

let failed = 0;
const say = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed += 1;
  return ok;
};
const sha256 = (...parts) => createHash("sha256").update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const get = async (path, as = "json") => {
  const r = await fetch(new URL(path, base), { headers: { accept: as === "json" ? "application/json" : "text/plain" } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return as === "json" ? r.json() : r.text();
};
const edOk = (raw, msg, sig) => {
  const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
  try {
    return edVerify(null, msg, createPublicKey({ key: der, format: "der", type: "spki" }), sig);
  } catch {
    return false;
  }
};
// canonical standard base64 only (C2SP): a text that does not re-encode to itself is another byte string
const b64 = (s) => {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) return null;
  const b = Buffer.from(s, "base64");
  return b.toString("base64") === s ? b : null;
};

// clp-05 §6 step 13: the note's size and root, when the log key's line verifies over its body (a bad line of that
// key rejects the whole note; other keys' lines are skipped); else null
function checkNote(note, origin, raw) {
  if (typeof note !== "string" || !note.endsWith("\n")) return null;
  const at = note.lastIndexOf("\n\n");
  const body = note.slice(0, at + 1);
  const want = sha256(origin, "\n", Buffer.from([1]), raw).subarray(0, 4);
  let good = false;
  for (const line of note.slice(at + 2).split("\n").filter(Boolean)) {
    const parts = line.split(" ");
    if (parts.length !== 3 || parts[0] !== "\u2014") return null;
    if (parts[1] !== origin) continue;
    const blob = b64(parts[2]);
    if (!blob) return null;
    if (!blob.subarray(0, 4).equals(want)) continue;
    if (blob.length !== 68 || !edOk(raw, Buffer.from(body), blob.subarray(4))) return null;
    good = true;
  }
  if (!good) return null;
  const [o, size, root] = body.split("\n");
  const r = b64(root);
  if (o !== origin || !/^(0|[1-9][0-9]{0,15})$/.test(size) || !r || r.length !== 32) return null;
  return { size: Number(size), root: r };
}

// RFC 9162 §2.1.4.2: verify a consistency proof from (first, firstRoot) to (second, secondRoot)
const node = (l, r) => sha256(Buffer.from([1]), l, r);
function consistent(first, second, firstRoot, secondRoot, path) {
  if (first === second) return path.length === 0 && firstRoot.equals(secondRoot);
  if (first > second || first === 0) return false;
  let p = [...path];
  if ((first & (first - 1)) === 0) p = [firstRoot, ...p];
  let fn = first - 1, sn = second - 1;
  while (fn % 2 === 1) {
    fn >>= 1;
    sn >>= 1;
  }
  let fr = p[0], sr = p[0];
  for (const c of p.slice(1)) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) {
      fr = node(c, fr);
      sr = node(c, sr);
      if (fn % 2 === 0) {
        while (fn % 2 === 0 && fn !== 0) {
          fn >>= 1;
          sn >>= 1;
        }
      }
    } else {
      sr = node(sr, c);
    }
    fn >>= 1;
    sn >>= 1;
  }
  return sn === 0 && fr.equals(firstRoot) && sr.equals(secondRoot);
}
const hashes = (path) => path.map((h) => (/^[0-9a-f]{64}$/.test(h) ? Buffer.from(h, "hex") : Buffer.alloc(0)));

async function main() {
  const disc = await get("/.well-known/ledger-confirmation");
  say(disc.protocol === "lcp/1", `discovery: ${base} speaks ${disc.protocol}, log origin "${disc.log_origin}"`);
  const keys = await get(disc.keys_url);
  const logKeys = keys.keys.filter((k) => k.purpose === "log" && !k.revoked_at && !k.not_after);
  if (!say(logKeys.length === 1, `keys: one current log key (${logKeys.map((k) => k.key_id).join(", ") || "none"})`)) return;
  const lk = logKeys[0];
  const raw = Buffer.from(lk.public, "base64");
  // the C2SP verifier string names the same key: <origin>+<hex key hash>+<base64(0x01 || key)>
  const [vName, vHash, vKey] = (lk.note_verifier ?? "").split("+");
  say(vName === keys.log_origin && b64(vKey)?.equals(Buffer.concat([Buffer.from([1]), raw])) === true &&
      vHash === sha256(vName, "\n", Buffer.from([1]), raw).subarray(0, 4).toString("hex"),
      "keys: the log key's note verifier names the same key and origin");
  for (const k of keys.keys) {
    const state = k.revoked_at ? `revoked ${k.revoked_at.slice(0, 10)}: its records stand only checked against the log`
      : k.not_after ? `retired ${k.not_after.slice(0, 10)}` : "current";
    console.log(`     key ${k.key_id} (${k.purpose}): ${state}`);
  }

  const note = await get(disc.checkpoint_url, "text");
  const cp = checkNote(note, keys.log_origin, raw);
  if (!say(cp !== null, `checkpoint: signed by the log key; the log holds ${cp ? cp.size.toLocaleString("en-US") : "?"} records`)) return;

  const proof = async (a, b) => hashes((await get(`${disc.consistency_url}?first=${a}&second=${b}`)).path);
  const headsUrl = disc.checkpoint_url.replace(/checkpoint$/, "heads");
  const heads = (await get(`${headsUrl}?limit=2`)).heads ?? [];
  const checked = heads.map((h) => ({ h, cp: checkNote(h.note, keys.log_origin, raw) }));
  say(checked.length > 0 && checked.every((c) => c.cp && c.cp.size === c.h.size),
      `heads: the ${heads.length} newest heads are signed by the log key`);
  if (checked.length === 2 && checked.every((c) => c.cp)) {
    const [newer, older] = checked;
    say(consistent(older.cp.size, newer.cp.size, older.cp.root, newer.cp.root, await proof(older.cp.size, newer.cp.size)),
        `heads: head ${newer.cp.size} only added to head ${older.cp.size} (consistency proof)`);
  }

  if (memoryFile) {
    const mem = existsSync(memoryFile) ? JSON.parse(readFileSync(memoryFile, "utf8")) : {};
    const seen = mem[base];
    const now = { origin: keys.log_origin, log_key: `${lk.key_id}:${lk.public}`, size: cp.size, root: cp.root.toString("hex") };
    if (!seen) {
      console.log(`     memory: first look at ${base}; its origin, log key and head ${cp.size} are pinned in ${memoryFile}`);
    } else if (seen.origin !== now.origin || seen.log_key !== now.log_key) {
      say(false, "memory: the log's origin or log key changed since the pinned one: treat it as a split view (clp-05 §4 item 7)");
    } else if (seen.size === now.size) {
      say(seen.root === now.root, `memory: same head ${now.size} as last time${seen.root === now.root ? "" : ", another root: a split view"}`);
    } else {
      const [lo, hi] = seen.size < now.size ? [seen, now] : [now, seen];
      say(consistent(lo.size, hi.size, Buffer.from(lo.root, "hex"), Buffer.from(hi.root, "hex"), await proof(lo.size, hi.size)),
          `memory: the log grew from ${seen.size} to ${now.size} without changing what it showed before`);
    }
    if (!failed) writeFileSync(memoryFile, JSON.stringify({ ...mem, [base]: seen && seen.size > now.size ? seen : now }, null, 2));
  }

  // every head names the digest it would anchor; only a head sent to the calendars is anchored (pending, claimed or attested)
  const anchored = heads.find((h) => h.anchored_digest && ["pending", "claimed", "attested"].includes(h.ots_state));
  if (anchored) {
    say(sha256(anchored.note).toString("hex") === anchored.anchored_digest,
        `anchor: head ${anchored.size}'s anchored digest is SHA-256 of its signed note`);
    console.log(`     anchor: OpenTimestamps state "${anchored.ots_state}" from ${anchored.ots_calendars ?? 0} calendar(s);`
      + " the ledger shows a block only once it has checked it against the block's header (\"attested\").");
    console.log(`     anchor: check it yourself: curl -o head.ots ${new URL(`${headsUrl}/${anchored.size}/ots`, base)}`
      + ` && ots verify -d ${anchored.anchored_digest} head.ots`);
  } else {
    console.log("     anchor: none of the newest heads is anchored yet");
  }
  console.log("     not checked here: other readers' view of the log (no independent witness runs yet), and what the ledger fetched.");
}

main().then(() => process.exit(failed ? 1 : 0), (e) => {
  console.log(`FAIL ${e.message}`);
  process.exit(1);
});
