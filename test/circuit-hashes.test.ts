// The circuits compiled from this source must be the ones the deployment record pins: browsers and
// the hosted server refuse any other file. Runs where the circuits are built (CI downloads them for
// the test job); skipped on a fresh clone that has not run pnpm circuits:build.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import deployment from "../deployments/testnet.json";

const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const files: Record<string, string> = {
	circuit: "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm",
	[`note_helpers_${deployment.levels}`]: `build/circuits/note_helpers_${deployment.levels}_js/note_helpers_${deployment.levels}.wasm`,
	hash_helpers: "build/circuits/hash_helpers_js/hash_helpers.wasm",
};
const built = Object.values(files).every((f) => existsSync(f));

describe.skipIf(!built)("compiled circuits match the deployment record", () => {
	it("the circuit", () => {
		expect(sha(files.circuit!), "rebuild with the pinned circom, or record the new hash before deploying").toBe(deployment.circuitWasmSha256);
	});

	it("the helper circuits, and no others", () => {
		const record = deployment.helperWasmSha256 as Record<string, string>;
		expect(Object.keys(record).sort()).toEqual([`note_helpers_${deployment.levels}`, "hash_helpers"].sort());
		for (const [name, want] of Object.entries(record)) expect(sha(files[name]!), name).toBe(want);
	});
});
