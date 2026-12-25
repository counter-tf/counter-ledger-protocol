// SPDX-License-Identifier: Apache-2.0
// Validate every clp/1 example (and the notary vectors that are protocol messages) against the JSON Schema bundle.

//   node tools/check-examples.mjs

// examples/<Model>--<slug>.json is checked against #/$defs/<Model>; examples/<Model>--<slug>.jsonl line by line.
// Ajv comes from this repository's own devDependencies (npm ci).
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const spec = resolve(here, "..");
const require = createRequire(resolve(here, "../package.json"));
const Ajv2020 = require("ajv/dist/2020").default;

const bundle = JSON.parse(readFileSync(resolve(spec, "schemas/clp.schema.json"), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
ajv.addFormat("date-time", dateTime);
ajv.addFormat("date", /^\d{4}-\d{2}-\d{2}$/);
ajv.addFormat("uri", /^[a-z][a-z0-9+.-]*:[^\s]*$/i);
ajv.addFormat("int32", { type: "number", validate: (n) => Number.isInteger(n) && n >= -(2 ** 31) && n < 2 ** 31 });
ajv.addFormat("int64", { type: "number", validate: (n) => Number.isSafeInteger(n) });
for (const f of ["float", "double", "byte", "binary", "password"]) ajv.addFormat(f, true);
ajv.addSchema(bundle);

const vectors = {
  "disclosure-a.json": "LedgerConfirmation.Disclosure",
  "disclosure-b-rev2.json": "LedgerConfirmation.Disclosure",
  "keys.json": "LedgerConfirmation.KeySet",
  "witness.json": "Witness",
};

let n = 0, bad = 0;
function run(label, model, doc) {
  const validate = ajv.getSchema(`${bundle.$id}#/$defs/${model}`);
  if (!validate) {
    console.log(`FAIL ${label}: no schema ${model}`);
    bad += 1;
    return;
  }
  n += 1;
  if (!validate(doc)) {
    bad += 1;
    console.log(`FAIL ${label} (${model})`);
    for (const e of validate.errors) console.log(`     ${e.instancePath || "/"} ${e.message}`);
  } else {
    console.log(`ok   ${label} (${model})`);
  }
}

for (const f of readdirSync(resolve(spec, "examples")).sort()) {
  const m = f.match(/^([A-Za-z.]+)--.+\.(json|jsonl)$/);
  if (!m) continue;
  const body = readFileSync(resolve(spec, "examples", f), "utf8");
  if (m[2] === "json") run(f, m[1], JSON.parse(body));
  else body.split("\n").filter(Boolean).forEach((line, i) => run(`${f}:${i + 1}`, m[1], JSON.parse(line)));
}
const cl = JSON.parse(readFileSync(resolve(spec, "test-vectors/notary/confirm.json"), "utf8"));
run("confirm.json question", "LedgerConfirmation.Question", cl.question);
run("confirm.json answer_holds", "LedgerConfirmation.Answer", cl.answer_holds);
run("confirm.json answer_not_held", "LedgerConfirmation.Answer", cl.answer_not_held);
for (const [f, model] of Object.entries(vectors)) {
  run(f, model, JSON.parse(readFileSync(resolve(spec, "test-vectors/notary", f), "utf8")));
}
const log = JSON.parse(readFileSync(resolve(spec, "test-vectors/notary/log.json"), "utf8"));
log.inclusion.forEach((p, i) => run(`log.json inclusion[${i}]`, "LedgerConfirmation.InclusionProof", p));
log.consistency.forEach((p, i) => run(`log.json consistency[${i}]`, "LedgerConfirmation.ConsistencyProof", p));

// examples/invalid/: each MUST fail its schema (the schemas are not vacuous)
let refused = 0;
for (const f of readdirSync(resolve(spec, "examples/invalid")).sort()) {
  const m = f.match(/^([A-Za-z.]+)--.+\.json$/);
  if (!m) continue;
  const validate = ajv.getSchema(`${bundle.$id}#/$defs/${m[1]}`);
  const ok = validate && !validate(JSON.parse(readFileSync(resolve(spec, "examples/invalid", f), "utf8")));
  console.log(`${ok ? "ok  " : "FAIL"} invalid/${f} is refused`);
  if (ok) refused += 1;
  else bad += 1;
}

console.log(bad ? `${bad} problem(s) in ${n} documents` : `${n} documents valid, ${refused} invalid ones refused`);
process.exit(bad ? 1 : 0);
