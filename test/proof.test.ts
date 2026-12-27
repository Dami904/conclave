// A real Groth16 proof at the pool's full size (tree depth 20): make it,
// verify it, and time it. Skipped until the development keys exist
// (`node scripts/dev-keys.mjs`). Those keys are throwaway and testnet only.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error snarkjs ships no types
import * as snarkjs from "snarkjs";
import { type Team, buildPayment, loadCalc, makeTeam, useHelpers } from "./support";

const ZKEY = "build/keys/group_tx_2_2.zkey";
const VK = "build/keys/group_tx_2_2_vk.json";
const WASM = "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm";

describe("full-size proof", () => {
	let team: Team;
	beforeAll(async () => {
		useHelpers(await loadCalc("note_helpers_20"), 20);
		team = makeTeam();
	});

	it("proves a 2-of-3 private payment and the proof verifies; a changed public input does not", async () => {
		const input = await buildPayment(team);
		const started = performance.now();
		const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
		const seconds = (performance.now() - started) / 1000;
		console.log(`proof made in ${seconds.toFixed(1)} s (Node, single machine)`);

		const vk = JSON.parse(readFileSync(VK, "utf8"));
		expect(await snarkjs.groth16.verify(vk, publicSignals, proof)).toBe(true);

		const tampered = [...publicSignals];
		tampered[2] = (BigInt(tampered[2]) + 1n).toString(); // extDataHash
		expect(await snarkjs.groth16.verify(vk, tampered, proof)).toBe(false);
	}, 300_000);
});
