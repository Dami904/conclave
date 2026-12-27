// Fails the run early, with the fix, when the circuit build is missing:
// most tests prove with the real circuits, and without them they would fail
// with a bare "file not found".
import { existsSync } from "node:fs";

const NEEDED = [
	"build/circuits/group_tx_2_2_js/group_tx_2_2.wasm",
	"build/circuits/note_helpers_20_js/note_helpers_20.wasm",
	"build/circuits/hash_helpers_js/hash_helpers.wasm",
	"build/keys/group_tx_2_2.zkey",
	"build/keys/group_tx_2_2_vk.json",
];

export default function setup() {
	const missing = NEEDED.filter((f) => !existsSync(f));
	if (missing.length) {
		throw new Error(
			`Tests need the circuit build (missing: ${missing.join(", ")}).\n` +
				"Install circom 2.2.3 (cargo install --locked --git https://github.com/iden3/circom --tag v2.2.3 circom), then run:\n" +
				"  pnpm circuits:build && pnpm circuits:keys:dev",
		);
	}
}
