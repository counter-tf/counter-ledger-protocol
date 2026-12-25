// SPDX-License-Identifier: Apache-2.0
// An independent clp/1 notary verifier, written from clp-05 alone (no code shared with the reference
// implementation), run over the test vectors. Node 18+, no dependencies.

//   node tools/verify-vectors.mjs

// Exit 0 when every check passes. Each check prints one line.
import { createHash, createHmac, createPublicKey, verify as edVerify } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../test-vectors/notary");
const json = (f) => strictParse(readFileSync(resolve(dir, f), "utf8"));
const text = (f) => readFileSync(resolve(dir, f), "utf8");
const bin = (f) => readFileSync(resolve(dir, f));

let failed = 0;
function check(name, ok) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failed += 1;
}

// ── clp-05 §2.1: canonical JSON ────────────────────────────────────────────
// RFC 8785 (JCS) restricted to integers: keys in UTF-16 code unit order (JavaScript's own string order), no
// whitespace, JSON.stringify's escapes; it refuses (never converts) a fraction, an integer beyond 2^53 - 1 and a lone
// surrogate.
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function canonical(v) {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isSafeInteger(v)) throw new Error("non-integer number in canonical JSON");
    if (typeof v === "string" && LONE.test(v)) throw new Error("lone surrogate in canonical JSON");
    if (!["number", "string", "boolean"].includes(typeof v) && v !== null) throw new Error("no canonical form");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  const keys = Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + keys.map((k) => canonical(k) + ":" + canonical(v[k])).join(",") + "}";
}
// A proof's text read under the same profile: integers only (no 1.0, 1e9, -0), within 2^53, no duplicate keys, no
// lone surrogates, nothing after the value. One disclosure has one meaning in every verifier.
function strictParse(text) {
  let i = 0;
  const fail = (why) => {
    throw new Error(`not canonical JSON: ${why} at ${i}`);
  };
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i])) i++;
  };
  const string = () => {
    i++;
    let out = "";
    for (;;) {
      if (i >= text.length) fail("unterminated string");
      const c = text[i++];
      if (c === '"') break;
      if (c === "\\") {
        const e = text[i++];
        if (e === "u") {
          const h = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(h)) fail("bad escape");
          out += String.fromCharCode(parseInt(h, 16));
          i += 4;
        } else {
          const m = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" }[e];
          if (m === undefined) fail("bad escape");
          out += m;
        }
      } else {
        if (c < " ") fail("control character in a string");
        out += c;
      }
    }
    if (LONE.test(out)) fail("lone surrogate");
    return out;
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const out = {};
      const seen = new Set();
      ws();
      if (text[i] === "}") {
        i++;
        return out;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key");
        const k = string();
        if (seen.has(k)) fail(`duplicate key ${JSON.stringify(k)}`);
        seen.add(k);
        ws();
        if (text[i++] !== ":") fail("expected :");
        Object.defineProperty(out, k, { value: value(), enumerable: true, writable: true, configurable: true });
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i++] === "}") return out;
        fail("expected , or }");
      }
    }
    if (c === "[") {
      i++;
      const out = [];
      ws();
      if (text[i] === "]") {
        i++;
        return out;
      }
      for (;;) {
        out.push(value());
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i++] === "]") return out;
        fail("expected , or ]");
      }
    }
    if (c === '"') return string();
    for (const [word, v] of [["true", true], ["false", false], ["null", null]]) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return v;
      }
    }
    const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i, i + 400));
    if (!m) fail("expected a value");
    i += m[0].length;
    if (!/^-?(?:0|[1-9][0-9]*)$/.test(m[0]) || m[0] === "-0") fail(`number ${m[0]} is not a canonical integer`);
    const n = Number(m[0]);
    if (!Number.isSafeInteger(n)) fail(`integer ${m[0]} beyond 2^53`);
    return n;
  };
  const v = value();
  ws();
  if (i !== text.length) fail("text after the value");
  return v;
}
const enc = (s) => Buffer.from(s, "utf8");
const sha256 = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();
const hex = (b) => Buffer.from(b).toString("hex");
const unhex = (s) => Buffer.from(s, "hex");
// lowercase hex of exactly 2 * size digits (Buffer.from(s, "hex") alone stops at the first non-hex character)
function unhexStrict(s, size) {
  if (typeof s !== "string" || s.length !== 2 * size || !/^[0-9a-f]*$/.test(s)) throw new Error(`not ${size} bytes of lowercase hex`);
  return Buffer.from(s, "hex");
}
// standard padded base64 that re-encodes to the same text (C2SP: non-canonical base64 is refused); else null
function b64Strict(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) return null;
  const b = Buffer.from(s, "base64");
  return b.toString("base64") === s ? b : null;
}

// ── Ed25519 from a raw 32-byte public key ──────────────────────────────────
function edKey(raw) {
  const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
  return createPublicKey({ key: der, format: "der", type: "spki" });
}
const edOk = (raw, msg, sig) => {
  try {
    return edVerify(null, msg, edKey(raw), sig);
  } catch {
    return false;
  }
};

// ── RFC 9162 §2.1 Merkle tree ──────────────────────────────────────────────
const node = (l, r) => sha256(Buffer.from([1]), l, r);
function split(n) {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}
function mth(leaves) {
  if (leaves.length === 0) return sha256(Buffer.alloc(0));
  if (leaves.length === 1) return leaves[0];
  const k = split(leaves.length);
  return node(mth(leaves.slice(0, k)), mth(leaves.slice(k)));
}
// §2.1.3.2: verify an inclusion proof
function rootFromInclusion(leaf, index, size, path) {
  if (index >= size) return null;
  let fn = index, sn = size - 1, r = leaf;
  for (const p of path) {
    if (sn === 0) return null;
    if (fn % 2 === 1 || fn === sn) {
      r = node(p, r);
      if (fn % 2 === 0) {
        while (fn % 2 === 0 && fn !== 0) {
          fn >>= 1;
          sn >>= 1;
        }
      }
    } else {
      r = node(r, p);
    }
    fn >>= 1;
    sn >>= 1;
  }
  return sn === 0 ? r : null;
}
// §2.1.4.2: verify a consistency proof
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

// ── clp-05 §6: the verifier algorithm for a disclosure ─────────────────────
const LEAF_DOMAIN = enc("lcp/1/leaf\0");
const STATEMENT_DOMAIN = enc("lcp/1/statement\0");
const TIERS = ["ledger_assured", "other_side_seen", "double_ledgered", "steam_proven"];
const CONTROLS = ["steam_openid", "steam_session"];
const DAY = 86400;
const isInt = (x) => typeof x === "number" && Number.isSafeInteger(x);
// step 8: lowercase hex of an exact length, nothing else (Buffer.from(s, "hex") stops at the first bad character)
function strictHex(s, bytes) {
  if (typeof s !== "string" || s.length % 2 !== 0 || !/^[0-9a-f]*$/.test(s)) return null;
  if (bytes !== undefined && s.length !== 2 * bytes) return null;
  return Buffer.from(s, "hex");
}
// a key's time (§4 says RFC 3339; a Unix second count is taken too), in whole seconds
const secs = (t) => (t === undefined || t === null ? null : typeof t === "number" ? Math.floor(t) : Math.floor(Date.parse(t) / 1000));
// step 6: n fits the statement's leaf layout (lcp/1.0: a multiple of 8; layout 2, lcp/1.1: a power of two, >= 16)
function nFits(n, layout) {
  if (!isInt(n) || n < 1) return false;
  if (layout === 1) return n % 8 === 0;
  return n >= 16 && (n & (n - 1)) === 0;
}
// step 1
function versionProblem(st) {
  if (st.v !== 1 || ("kind" in st ? st.kind : "entry") !== "entry") return "unknown version";
  const layout = st.layout ?? 1;
  if ((layout !== 1 && layout !== 2) || ("layout" in st && layout === 1)) return "unknown version";
  return null;
}
// steps 1, 6 and 7
function statementProblem(st) {
  const v = versionProblem(st);
  if (v) return v;
  const layout = st.layout ?? 1;
  if (!isInt(st.issued_at) || !isInt(st.fetched_at) || !isInt(st.rev) || st.rev < 1) return "malformed statement";
  if (!nFits(st.n, layout) || !strictHex(st.root, 32)) return "malformed statement";
  if (!TIERS.includes(st.tier)) return "malformed statement";
  const backed = st.steam !== null && typeof st.steam === "object" && !Array.isArray(st.steam);
  if ((st.tier === "steam_proven") !== backed) return "inconsistent statement: steam_proven, and only it, names its Steam proofs";
  if (st.backfilled !== true && st.backfilled !== false) return "malformed statement";
  const first = "first_issued_at" in st ? st.first_issued_at : st.issued_at;
  if (!isInt(first)) return "malformed statement";
  if (!st.backfilled && first - st.fetched_at > DAY) return "inconsistent statement: issued over a day after the fetch, yet not marked backfilled";
  if ("control" in st && !CONTROLS.includes(st.control)) return "malformed statement";
  return null;
}
// steps 2-4: the key row (purpose, window, revocation, the revoke record's log index); a bare key has no window
function keyProblem(k, issuedAt, logIndex) {
  if (!k || typeof k !== "object" || Buffer.isBuffer(k) || k.purpose !== "record") return "unknown or retired signing key";
  const nb = secs(k.not_before), na = secs(k.not_after), rv = secs(k.revoked_at);
  if (nb === null || Number.isNaN(nb) || issuedAt < nb || (na !== null && issuedAt >= na)) return "signed outside its key's window";
  if (rv !== null) {
    if (issuedAt >= rv) return "signed after its key's revocation";
    if (!isInt(logIndex) || !isInt(k.revoke_index)) return "signed by a key later revoked; log order not checked";
    if (logIndex >= k.revoke_index) return "logged after its key's revocation";
    // the revoke record may void from an earlier size, the last head anchored before the compromise
    if (isInt(k.void_from_index) && logIndex >= k.void_from_index) return "logged after its key's compromise";
  }
  return null;
}
const LABEL = /^[a-z]+(\.[a-z0-9_]+)*$/;
const DISCLOSED_FIELDS = ["index", "label", "path", "salt", "value"];
function shapeError(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return "malformed disclosure";
  const st = d.statement;
  if (!st || typeof st !== "object" || Array.isArray(st)) return "malformed disclosure";
  try {
    canonical(st);
  } catch {
    return "malformed statement";
  }
  if (!Number.isSafeInteger(st.n) || st.n < 1 || typeof st.root !== "string") return "malformed statement";
  if (!strictHex(d.sig, 64)) return "bad signature";
  if (!Array.isArray(d.disclosed)) return "malformed disclosure";
  for (const f of d.disclosed) {
    if (!f || typeof f !== "object" || Array.isArray(f) || Object.keys(f).sort().join() !== DISCLOSED_FIELDS.join() ||
      typeof f.label !== "string")
      return "malformed disclosure";
    if (f.label.startsWith("pad.")) return `${f.label}: padding is never disclosed`;
    if (!LABEL.test(f.label)) return "malformed disclosure: not a fact label";
    try {
      canonical(f.value);
    } catch {
      return `${f.label}: malformed value`;
    }
    if (!strictHex(f.salt, 32)) return `${f.label}: bad salt`;
    if (!Number.isSafeInteger(f.index) || f.index < 0 || f.index >= st.n) return `${f.label}: leaf index out of range`;
    if (!Array.isArray(f.path) || f.path.some((h) => !strictHex(h, 32))) return `${f.label}: bad path`;
  }
  return null;
}
// keys: key_id -> key row (§4); opts.logIndex: the statement's own log index when step 12 checked it. ``d`` is the
// proof's text (read with strictParse) or an already parsed object; its shape is checked before any crypto.
function verifyDisclosure(d, keys, opts = {}) {
  if (typeof d === "string") {
    try {
      d = strictParse(d);
    } catch (e) {
      return e.message;
    }
  }
  const malformed = shapeError(d);
  if (malformed) return malformed;
  const st = d.statement;
  // steps 1 to 8 in the spec's order (M-1, ): version, key (2-4), signature (5), the statement's fields (6-7)
  const vbad = versionProblem(st);
  if (vbad) return vbad;
  const k = Object.prototype.hasOwnProperty.call(keys, st.key) ? keys[st.key] : undefined;
  if (!k || typeof k !== "object" || Buffer.isBuffer(k) || k.purpose !== "record") return "unknown or retired signing key";
  if (!isInt(st.issued_at)) return "malformed statement";
  const kbad = keyProblem(k, st.issued_at, opts.logIndex);
  if (kbad) return kbad;
  const raw = Buffer.from(k.public, "base64");
  const sig = strictHex(d.sig, 64);
  if (raw.length !== 32 || !sig || !edOk(raw, Buffer.concat([STATEMENT_DOMAIN, enc(canonical(st))]), sig)) return "bad signature";
  const bad = statementProblem(st);
  if (bad) return bad;
  const root = Buffer.from(st.root, "hex");
  const seen = new Set();
  for (const f of d.disclosed) {
    if (seen.has(f.label)) return `${f.label}: disclosed twice`;
    seen.add(f.label);
    const salt = strictHex(f.salt, 32);
    const path = f.path.map((p) => strictHex(p, 32));
    const leaf = sha256(Buffer.from([0]), LEAF_DOMAIN, salt, enc(canonical([f.label, f.value])));
    const got = rootFromInclusion(leaf, f.index, st.n, path);
    if (!got || !got.equals(root)) return `${f.label}: not in the signed record`;
  }
  return "ok";
}
// step 11a: a disclosure proves the ledger signed these facts at this tier, never the tier's own
// evidence; steam_proven too, until this verifier itself checked the Steam proofs S.steam names (the proving kit's verify command)
function tierWords(tier, steamChecked = false) {
  if (tier === "steam_proven" && steamChecked) return "proven from Steam: its Steam proofs were checked here";
  if (tier === "steam_proven")
    return "the ledger says Steam's own answer was proven with TLSNotary; its Steam proofs were not checked here";
  return `the ledger says ${String(tier).replaceAll("_", " ")}`;
}
// §5: an answer checks against the answering ledger's key ROW (window, revocation), never a bare
// key; a revoked key's answer stands only at its own signed log index, proven, below the revoke record's
function answerProblem(a, question, keyRows, logIndex) {
  const st = a.statement;
  const k = Object.prototype.hasOwnProperty.call(keyRows, st.key) ? keyRows[st.key] : undefined;
  if (Buffer.isBuffer(k)) return "a bare public key carries no window or revocation: check an answer with the ledger's key rows";
  if (!k || typeof k !== "object" || k.purpose !== "record") return "unknown or retired signing key";
  if (st.kind !== "answer" || !isInt(st.at)) return "not an answer";
  if (st.nonce !== question.nonce || st.probe !== question.probe) return "not an answer to this question";
  if (logIndex !== undefined && st.log_index !== logIndex) return "not the log index it was signed at";
  const kbad = keyProblem(k, st.at, logIndex);
  if (kbad) return kbad;
  const sig = strictHex(a.sig, 64);
  return sig && edOk(Buffer.from(k.public, "base64"), Buffer.concat([STATEMENT_DOMAIN, enc(canonical(st))]), sig) ? null : "bad signature";
}

// ── C2SP signed notes ──────────────────────────────────────────────────────
function noteParts(note) {
  const at = note.lastIndexOf("\n\n");
  return { body: note.slice(0, at + 1), sigs: note.slice(at + 2).split("\n").filter(Boolean) };
}
// C2SP signed-note strictness: every signature line is "— <name> <canonical base64>"; the line of the known key
// (its name and 4-byte key ID) must verify, or the whole note is rejected; other keys' lines are skipped.
function knownLine(note, name, raw, alg, size, verifyBlob) {
  if (!note.endsWith("\n")) return false;
  const { body, sigs } = noteParts(note);
  const want = sha256(enc(name), enc("\n"), Buffer.from([alg]), raw).subarray(0, 4);
  for (const line of sigs) {
    const parts = line.split(" ");
    if (parts.length !== 3 || parts[0] !== "—") return false;
    if (parts[1] !== name) continue;
    const blob = b64Strict(parts[2]);
    if (!blob) return false;
    if (!blob.subarray(0, 4).equals(want)) continue;
    return blob.length === size && verifyBlob(body, blob);
  }
  return false;
}
function noteSigOk(note, name, raw) {
  return knownLine(note, name, raw, 1, 68, (body, blob) => edOk(raw, enc(body), blob.subarray(4)));
}
// §7.2: a cosignature counts only from a key distinct from the log's and every other
// trusted witness's (``policy.logKey``, ``policy.otherKeys``: raw 32-byte keys; without the log key distinctness
// can't be checked, so nothing counts), and only with a timestamp no later than now plus ``skew`` seconds and no
// older than ``maxAge`` (the checkpoint's policy; default: no lower bound).
function cosigOk(note, name, raw, policy = {}) {
  const { logKey, otherKeys = [], now = Math.floor(Date.now() / 1000), skew = 600, maxAge = Infinity } = policy;
  if (!logKey || Buffer.from(logKey).equals(raw) || otherKeys.some((k) => Buffer.from(k).equals(raw))) return false;
  return knownLine(note, name, raw, 4, 76, (body, blob) => {
    const t = Number(blob.readBigUInt64BE(4));
    if (t > now + skew || t < now - maxAge) return false;
    return edOk(raw, enc(`cosignature/v1\ntime ${blob.readBigUInt64BE(4)}\n${body}`), blob.subarray(12));
  });
}
// (origin, size, root) of a checkpoint body, its origin line the one expected; else null
function parseCheckpoint(body, origin) {
  const lines = body.split("\n");
  if (lines.length < 4 || lines[0] !== origin || !/^(0|[1-9][0-9]{0,15})$/.test(lines[1])) return null;
  const root = b64Strict(lines[2]);
  return root && root.length === 32 ? { origin, size: Number(lines[1]), root } : null;
}

// ── clp-05 §6 step 14: split-view detection ────────────────────────────────
// A client keeps one memory per ledger host (``memory``: a Map, or a plain object persisted as JSON between runs).
// It pins the first log origin and log key it sees there (§4 item 7; ): a checkpoint under another
// origin, or another log key (``cp.logKey``, "<key_id>:<base64 public>", when the caller checked one), is a split
// view, never a first head, unless ``proveChange(pin, cp)`` proves the change from the pinned log. Per origin it
// remembers the last checkpoint it verified and accepts a new one only with a consistency proof from the remembered
// one (§2.1.4); a checkpoint of the same size with another root, or a proof that fails, is a split view: two logs
// shown to two readers. ``proofFor(first, second)`` returns the proof's hashes (GET /proofs/consistency?first=&second=).
const PIN = "\u0000pin";
async function rememberCheckpoint(memory, cp, proofFor, proveChange) {
  const get = (k) => (memory.get ? memory.get(k) : memory[k]);
  const put = (k, v) => (memory.set ? memory.set(k, v) : (memory[k] = v));
  const ident = { origin: cp.origin, log_key: cp.logKey ?? null };
  const pin = get(PIN);
  if (!pin) put(PIN, ident);
  else if (pin.origin !== ident.origin || (pin.log_key && ident.log_key && pin.log_key !== ident.log_key)) {
    if (!(proveChange && (await proveChange(pin, cp)))) return "split view";
    put(PIN, ident);
  } else if (!pin.log_key && ident.log_key) put(PIN, ident);
  const seen = get(cp.origin);
  const keep = (c) => put(c.origin, c);
  const now = { origin: cp.origin, size: cp.size, root: hex(cp.root) };
  if (!seen) {
    keep(now);
    return "first";
  }
  if (seen.size === now.size) return seen.root === now.root ? "same" : "split view";
  const [lo, hi] = seen.size < now.size ? [seen, now] : [now, seen];
  const path = (await proofFor(lo.size, hi.size)).map((p) => unhexStrict(p, 32));
  if (!consistent(lo.size, hi.size, unhex(lo.root), unhex(hi.root), path)) return "split view";
  keep(hi);
  return "consistent";
}

// ── OpenTimestamps: walk a detached .ots of a SHA-256 digest ───────────────
function readOts(buf) {
  const magic = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294", "hex");
  if (!buf.subarray(0, magic.length).equals(magic)) throw new Error("not an ots file");
  let i = magic.length;
  const varuint = () => {
    let v = 0, s = 0, b;
    do {
      b = buf[i++];
      v |= (b & 0x7f) << s;
      s += 7;
    } while (b & 0x80);
    return v;
  };
  const varbytes = () => {
    const n = varuint();
    const out = buf.subarray(i, i + n);
    i += n;
    return out;
  };
  if (varuint() !== 1) throw new Error("ots version");
  if (buf[i++] !== 0x08) throw new Error("ots: only sha256 file digests");
  const digest = buf.subarray(i, i + 32);
  i += 32;
  const atts = [];
  const walk = (msg) => {
    const one = (tag) => {
      if (tag === 0x00) {
        const t = buf.subarray(i, i + 8);
        i += 8;
        atts.push({ tag: hex(t), payload: varbytes(), msg });
      } else if (tag === 0x08) walk(sha256(msg));
      else if (tag === 0xf0) walk(Buffer.concat([msg, varbytes()]));
      else if (tag === 0xf1) {
        const a = varbytes();
        walk(Buffer.concat([a, msg]));
      } else throw new Error(`ots op ${tag.toString(16)} not handled here`);
    };
    let tag = buf[i++];
    while (tag === 0xff) {
      one(buf[i++]);
      tag = buf[i++];
    }
    one(tag);
  };
  walk(digest);
  if (i !== buf.length) throw new Error("ots trailing bytes");
  return { digest, atts };
}

// ── run ────────────────────────────────────────────────────────────────────
const summary = json("summary.json");
const keyset = json("keys.json");
const keys = Object.fromEntries(keyset.keys.map((k) => [k.key_id, Buffer.from(k.public, "base64")]));
// what §6 steps 2-4 take: each key's row (purpose, window, revocation), never a bare public key
const keyRows = Object.fromEntries(keyset.keys.map((k) => [k.key_id, k]));

// entries: every leaf, the root, the statement signature, the log leaf
for (const f of ["entry-a.json", "entry-b.json", "entry-c.json"]) {
  const e = json(f);
  const leaves = e.leaves.map((l) => {
    const salt = createHmac("sha256", unhex(e.secret)).update(enc(l.label)).digest();
    const leaf = sha256(Buffer.from([0]), LEAF_DOMAIN, salt, enc(canonical([l.label, e.facts[l.label]])));
    return { l, salt, leaf };
  });
  check(`${f}: salts are HMAC(secret, label)`, leaves.every(({ l, salt }) => hex(salt) === l.salt));
  check(`${f}: leaves in salt order`, leaves.every((x, j) => j === 0 || Buffer.compare(leaves[j - 1].salt, x.salt) < 0));
  check(`${f}: leaf hashes`, leaves.every(({ l, leaf }) => hex(leaf) === l.leaf));
  check(`${f}: padded as its layout says`, nFits(leaves.length, e.statement.layout ?? 1) && e.statement.n === leaves.length);
  check(`${f}: root`, hex(mth(leaves.map((x) => x.leaf))) === e.statement.root);
  check(`${f}: canonical statement`, canonical(e.statement) === e.statement_canonical);
  check(`${f}: statement signature`,
    edOk(keys[e.statement.key], Buffer.concat([STATEMENT_DOMAIN, enc(canonical(e.statement))]), unhex(e.sig)));
  const logLeaf = sha256(Buffer.from([0]), enc(canonical({ statement: e.statement, sig: e.sig })));
  check(`${f}: log leaf`, hex(logLeaf) === e.log_leaf);
}

// disclosures
check("disclosure-a.json verifies", verifyDisclosure(json("disclosure-a.json"), keyRows) === "ok");
check("disclosure-b-rev2.json verifies", verifyDisclosure(json("disclosure-b-rev2.json"), keyRows) === "ok");
check("disclosure-b-tampered.json is refused",
  verifyDisclosure(json("disclosure-b-tampered.json"), keyRows) === "deal.summary: not in the signed record");
check("disclosure-c.json (lcp/1.1, layout 2) verifies", verifyDisclosure(json("disclosure-c.json"), keyRows) === "ok");
check("a bare public key is no key row: refused (steps 2-4 need its window)",
  verifyDisclosure(json("disclosure-a.json"), keys) === "unknown or retired signing key");
// lcp/1.1: the currency is one leaf, so the leaf count is the same for 3 keys and for 1,000
const ec = json("entry-c.json");
check("entry-c.json: keys and metal in one asset.currency leaf",
  Array.isArray(ec.facts["asset.currency"]) && !Object.keys(ec.facts).some((k) => /^asset\.\d+$/.test(k) &&
    ["101785959", "2674", "5564", "2675"].includes(ec.facts[k].classid)));
check("entry-c.json: n is the same with 1,000 keys", ec.statement.n === 16 && ec.n_with_1000_keys === 16);
// steps 1-8: every case is refused with its first failing step's reason
for (const c of json("invalid.json").cases) {
  check(`invalid: ${c.name}`, verifyDisclosure(c.disclosure, keyRows) === c.reason);
}
// step 4: a revoked key, its revoke record's log index, and the statement's own
const rev = json("revocation.json");
for (const c of rev.cases) {
  const got = verifyDisclosure(c.disclosure, { [rev.key.key_id]: rev.key }, { logIndex: c.log_index ?? undefined });
  check(`revocation: ${c.name}`, got === c.expect);
}

// the log
const log = json("log.json");
const logLeaves = log.records.map((r) => sha256(Buffer.from([0]), enc(canonical({ statement: r.statement, sig: r.sig }))));
check("log: leaf hashes", log.records.every((r, j) => hex(logLeaves[j]) === r.leaf));
check("log: roots at every size", Object.entries(log.roots).every(([n, r]) => hex(mth(logLeaves.slice(0, +n))) === r));
check("log: every record's signature", log.records.every((r) => {
  const raw = r.statement.kind === "key" ? Buffer.from(r.statement.public, "base64") : keys[r.statement.key];
  return edOk(raw, Buffer.concat([STATEMENT_DOMAIN, enc(canonical(r.statement))]), unhex(r.sig));
}));
for (const p of log.inclusion) {
  const got = rootFromInclusion(logLeaves[p.index], p.index, p.tree_size, p.path.map(unhex));
  check(`log: inclusion of ${p.index} in ${p.tree_size}`, !!got && hex(got) === log.roots[p.tree_size]);
}
for (const p of log.consistency) {
  check(`log: consistency ${p.first} -> ${p.second}`,
    consistent(p.first, p.second, unhex(log.roots[p.first]), unhex(log.roots[p.second]), p.path.map(unhex)));
}
const badPath = log.consistency[0].path.map(unhex);
badPath[0] = sha256(badPath[0]);
check("log: a damaged consistency proof is refused",
  !consistent(log.consistency[0].first, log.consistency[0].second, unhex(log.roots[log.consistency[0].first]),
    unhex(log.roots[log.consistency[0].second]), badPath));

// the checkpoint
const note = text("checkpoint-6.note");
const logKey = keys[keyset.keys.find((k) => k.purpose === "log").key_id];
check("checkpoint: body", noteParts(note).body === summary.checkpoint_body);
check("checkpoint: root is the log's root at 6",
  Buffer.from(noteParts(note).body.split("\n")[2], "base64").equals(unhex(log.roots["6"])));
check("checkpoint: signed by the log key", noteSigOk(note, keyset.log_origin, logKey));
const vk = keyset.keys.find((k) => k.purpose === "log").note_verifier.split("+");
check("checkpoint: note_verifier names the key",
  vk[0] === keyset.log_origin && Buffer.from(vk[2], "base64").subarray(1).equals(logKey) &&
  vk[1] === hex(sha256(enc(vk[0]), enc("\n"), Buffer.from([1]), logKey).subarray(0, 4)));
const cp6 = parseCheckpoint(noteParts(note).body, keyset.log_origin);
check("checkpoint: origin, size and canonical root", !!cp6 && cp6.size === 6 && hex(cp6.root) === log.roots["6"]);
check("checkpoint: another log's origin is refused", parseCheckpoint(noteParts(note).body, "another/log") === null);
{
  const [, , b64] = noteParts(note).sigs[0].split(" ");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const body64 = b64.replace(/=+$/, "");
  const spare = b64.endsWith("==") ? 0b1111 : b64.endsWith("=") ? 0b11 : 0;
  const twin = body64.slice(0, -1) + alphabet[alphabet.indexOf(body64.at(-1)) | spare] + b64.slice(body64.length);
  check("checkpoint: a non-canonical base64 signature rejects the note",
    !!spare && twin !== b64 && !noteSigOk(note.replace(b64, twin), keyset.log_origin, logKey));
}

// strictness: one disclosure, one byte string (clp-05 §2.1, §6 step 8)
const rawA = text("disclosure-a.json");
check("disclosure-a.json: its text verifies under the strict reader", verifyDisclosure(rawA, keyRows) === "ok");
for (const [what, from, to] of [
  ["a number written 1700000100.0", '"fetched_at": 1700000100', '"fetched_at": 1700000100.0'],
  ["a number written in exponent form", '"fetched_at": 1700000100', '"fetched_at": 1.7000001e9'],
  ["a duplicate key", '"tier": "ledger_assured"', '"tier": "steam_proven", "tier": "ledger_assured"'],
  ["an index written 3.9", '"index": 3', '"index": 3.9'],
  ["an index written as a string", '"index": 3', '"index": "3"'],
  ["an unknown field in a fact", '"label": "trade.time"', '"label": "trade.time", "extra": 1'],
]) check(`disclosure: ${what} is refused`, rawA.includes(from) && verifyDisclosure(rawA.replace(from, to), keyRows) !== "ok");
{
  const a = json("disclosure-a.json");
  check("disclosure: a signature with trailing garbage is refused", verifyDisclosure({ ...a, sig: a.sig + "zz" }, keyRows) !== "ok");
  check("disclosure: an uppercase salt is refused", verifyDisclosure({ ...a, disclosed: [{ ...a.disclosed[0], salt: a.disclosed[0].salt.toUpperCase() }] }, keyRows) !== "ok");
}

// split view: a remembered checkpoint, and a consistency proof for every newer one
{
  const memory = new Map();
  const proofFor = async (first, second) => log.consistency.find((p) => p.first === first && p.second === second).path;
  const cp = (size, rootHex) => ({ origin: keyset.log_origin, size, root: unhex(rootHex) });
  const seq = [];
  seq.push(await rememberCheckpoint(memory, cp(3, log.roots["3"]), proofFor));
  seq.push(await rememberCheckpoint(memory, cp(6, log.roots["6"]), proofFor));
  seq.push(await rememberCheckpoint(memory, cp(6, log.roots["6"]), proofFor));
  check("split view: 3 then 6 is one log", seq.join() === "first,consistent,same" && memory.get(keyset.log_origin).size === 6);
  check("split view: another root at a remembered size is a split view",
    (await rememberCheckpoint(memory, cp(6, log.roots["5"]), proofFor)) === "split view");
  const fork = new Map([[keyset.log_origin, { origin: keyset.log_origin, size: 4, root: log.roots["3"] }]]);
  check("split view: a newer head not consistent with the remembered one is a split view",
    (await rememberCheckpoint(fork, cp(6, log.roots["6"]), proofFor)) === "split view");
  // the pin (§4 item 7, ): one memory per ledger host, whatever origin or log key it names next
  for (const c of json("split-view.json").cases) {
    const mem = new Map();
    const got = [];
    for (const s of c.steps)
      got.push(await rememberCheckpoint(mem, { origin: s.origin, size: s.size, root: unhex(s.root), logKey: s.log_key }, proofFor));
    check(`split view: ${c.name}`, got.join() === c.expect.join());
  }
  {
    const mem = new Map();
    await rememberCheckpoint(mem, cp(6, log.roots["6"]), proofFor);
    const renamed = { origin: keyset.log_origin + "-2", size: 6, root: unhex(log.roots["6"]) };
    check("split view: a renamed origin proven from the pinned log is taken",
      (await rememberCheckpoint(mem, renamed, proofFor, async () => true)) === "first" &&
      (await rememberCheckpoint(mem, cp(6, log.roots["6"]), proofFor)) === "split view");
  }
}

const cos = text("checkpoint-6.cosigned.note");
const witness = json("witness.json");
const wraw = Buffer.from(witness.verifier_key.split("+")[2], "base64").subarray(1);
check("checkpoint: cosigned note keeps the log signature", noteSigOk(cos, keyset.log_origin, logKey));
check("checkpoint: witness cosignature/v1", cosigOk(cos, witness.name, wraw, { logKey }));
check("checkpoint: a cosignature is refused without the log key to tell it apart", !cosigOk(cos, witness.name, wraw));
check("checkpoint: a witness key equal to the log key or another witness's is refused",
  !cosigOk(cos, witness.name, wraw, { logKey: wraw }) && !cosigOk(cos, witness.name, wraw, { logKey, otherKeys: [wraw] }));
{
  const at = Number(b64Strict(cos.trimEnd().split("\n").pop().split(" ")[2]).readBigUInt64BE(4));
  check("checkpoint: a cosignature from the future or past the policy's age is refused",
    !cosigOk(cos, witness.name, wraw, { logKey, now: at - 3600 }) &&
    !cosigOk(cos, witness.name, wraw, { logKey, now: at + 86400 * 2, maxAge: 86400 }) &&
    cosigOk(cos, witness.name, wraw, { logKey, now: at + 60, maxAge: 86400 }));
}

// OpenTimestamps
const digest = sha256(enc(note));
check("ots: anchored digest = SHA-256(signed note)", hex(digest) === summary.anchored_digest);
const pend = readOts(bin("checkpoint-6.pending.ots"));
check("ots pending: file digest", pend.digest.equals(digest));
check("ots pending: one pending attestation to the calendar", pend.atts.length === 1 &&
  pend.atts[0].tag === "83dfe30d2ef90c8e" && pend.atts[0].payload.subarray(1).toString() === summary.ots.pending_calendar);
const att = readOts(bin("checkpoint-6.attested-synthetic.ots"));
check("ots attested: Bitcoin attestation and its claimed Merkle root",
  att.atts.length === 1 && att.atts[0].tag === "0588960d73d71901" &&
  hex(Buffer.from(att.atts[0].msg).reverse()) === summary.ots.attested_synthetic.merkle_root_claimed);

// confirmation
const c = json("confirm.json");
const eb = json("entry-b.json");
const probe = sha256(enc("lcp/1/probe\0"),
  enc(canonical([eb.facts["trade.id"], eb.facts["party.lo"], eb.facts["party.hi"]])));
check("confirm: probe", hex(probe) === c.question.probe);
check("confirm: fact digests", c.question.facts.every((f) =>
  hex(sha256(enc("lcp/1/fact\0"), unhex(c.question.nonce), enc(canonical([f.label, eb.facts[f.label]])))) === f.digest));
for (const k of ["answer_holds", "answer_not_held"]) {
  const a = c[k];
  check(`confirm: ${k} signed and bound to the question`, answerProblem(a, c.question, keyRows) === null);
  check(`confirm: ${k} never checks against a bare key`,
    answerProblem(a, c.question, keys)?.startsWith("a bare public key") === true);
  const revoked = { ...keyRows[a.statement.key], revoked_at: "2030-01-01T00:00:00Z", revoke_index: 10 };
  check(`confirm: ${k} from a key later revoked needs its log index`,
    answerProblem(a, c.question, { [a.statement.key]: revoked }) === "signed by a key later revoked; log order not checked");
}
check("step 11a: steam_proven is the ledger's word to a disclosure-only verifier",
  tierWords("steam_proven").startsWith("the ledger says") && tierWords("ledger_assured") === "the ledger says ledger assured");
check("confirm: not-held answer carries no matches", !("matches" in c.answer_not_held.statement) &&
  c.answer_not_held.statement.holds === false);

console.log(failed ? `${failed} check(s) failed` : "all notary vectors verify");
process.exit(failed ? 1 : 0);
