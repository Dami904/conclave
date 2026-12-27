// The hosted server refuses to start with circuit files the deployed pool would refuse: the proving
// key, the circuit and the helper circuits browsers load, each against the deployment record.
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkArtifactFiles } from "../src/server/artifacts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const files = { "group_tx_2_2.zkey": "key", "group_tx_2_2.wasm": "circuit", "note_helpers_20.wasm": "notes", "hash_helpers.wasm": "hashes" };
const record = {
	provingKeySha256: sha("key"),
	circuitWasmSha256: sha("circuit"),
	helperWasmSha256: { note_helpers_20: sha("notes"), hash_helpers: sha("hashes") },
};
function dir(over: Record<string, string> = {}) {
	const d = mkdtempSync(join(tmpdir(), "conclave-artifacts-"));
	for (const [name, text] of Object.entries({ ...files, ...over })) writeFileSync(join(d, name), text);
	return d;
}

describe("server circuit files", () => {
	it("accepts the recorded files", () => {
		expect(() => checkArtifactFiles(dir(), record)).not.toThrow();
	});

	it("refuses a proving key, circuit or helper circuit that is not the recorded one", () => {
		expect(() => checkArtifactFiles(dir({ "group_tx_2_2.zkey": "other" }), record)).toThrow(/not the deployed circuit's proving key/);
		expect(() => checkArtifactFiles(dir({ "group_tx_2_2.wasm": "other" }), record)).toThrow(/is not the deployed circuit/);
		expect(() => checkArtifactFiles(dir({ "hash_helpers.wasm": "other" }), record)).toThrow(/not the deployed hash_helpers circuit/);
		expect(() => checkArtifactFiles(dir({ "note_helpers_20.wasm": "other" }), record)).toThrow(/not the deployed note_helpers_20 circuit/);
	});

	it("refuses a missing file", () => {
		const empty = mkdtempSync(join(tmpdir(), "conclave-artifacts-"));
		expect(() => checkArtifactFiles(empty, record)).toThrow(/missing/);
	});

	it("checks only what an older record lists", () => {
		expect(() => checkArtifactFiles(dir({ "hash_helpers.wasm": "other", "group_tx_2_2.wasm": "other" }), { provingKeySha256: sha("key") })).not.toThrow();
	});
});
