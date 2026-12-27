// Compiles every circuit with circom (needs circom 2.2.x on PATH).
// Output: build/circuits/<name>.r1cs and <name>_js/ (witness generator).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/circuits";
const circuits = [
	["circuits/src/group_tx_2_2.circom", []],
	["circuits/src/hash_helpers.circom", []],
	["circuits/test/group_tx_test.circom", ["--sym"]],
	["circuits/test/note_helpers.circom", []],
	["circuits/test/note_helpers_20.circom", []],
];

mkdirSync(out, { recursive: true });
// circom writes CommonJS witness generators; this package is ESM.
writeFileSync(`${out}/package.json`, '{ "type": "commonjs" }\n');

// Mutant: the same circuit with the team-signature check switched off. Tests
// use it to prove that the refusals come from that check (a guard that
// prevents fund loss must have a test that fails when the guard is removed).
const mutantDir = "build/mutants";
mkdirSync(mutantDir, { recursive: true });
const source = readFileSync("circuits/src/groupTransaction.circom", "utf8");
const guard = "signature.enabled <== 1;";
if (source.split(guard).length !== 2) throw new Error("mutant: expected exactly one signature guard");
writeFileSync(
	`${mutantDir}/groupTransaction_nosig.circom`,
	source.replace(guard, "signature.enabled <== 0;").replaceAll('include "../', 'include "../../circuits/'),
);
writeFileSync(
	`${mutantDir}/group_tx_nosig.circom`,
	'pragma circom 2.2.2;\ninclude "groupTransaction_nosig.circom";\n' +
		"component main {public [root, publicAmount, extDataHash, expiry, inputNullifier, outputCommitment]} = GroupTransaction(5, 2, 2);\n",
);
circuits.push([`${mutantDir}/group_tx_nosig.circom`, []]);

for (const [file, extra] of circuits) {
	console.log(`circom ${file}`);
	execFileSync("circom", [file, "--r1cs", "--wasm", ...extra, "-l", "node_modules", "-o", out], { stdio: "inherit" });
}
