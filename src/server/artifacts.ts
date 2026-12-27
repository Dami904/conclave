// The circuit files this server hands to browsers, checked at start against the deployment record:
// the proving key, the circuit (recorded since 2026-12-24) and the helper circuits browsers use for
// note commitments (since 2026-12-27). Any other file gives proofs or notes the pool refuses, so
// the server stops rather than serve it. Older records are checked for what they list.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ArtifactRecord {
	provingKeySha256: string;
	circuitWasmSha256?: string;
	helperWasmSha256?: Record<string, string>;
}

function sha256Of(file: string): string {
	if (!existsSync(file)) throw new Error(`missing ${file}`);
	return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function checkArtifactFiles(dir: string, record: ArtifactRecord): void {
	const zkey = join(dir, "group_tx_2_2.zkey");
	const zkeySha = sha256Of(zkey);
	if (zkeySha !== record.provingKeySha256) {
		throw new Error(`${zkey} is not the deployed circuit's proving key (sha256 ${zkeySha}, expected ${record.provingKeySha256})`);
	}
	if (record.circuitWasmSha256) {
		const wasm = join(dir, "group_tx_2_2.wasm");
		if (sha256Of(wasm) !== record.circuitWasmSha256) {
			throw new Error(`${wasm} is not the deployed circuit (expected sha256 ${record.circuitWasmSha256}); rebuild the circuits from this source`);
		}
	}
	for (const [name, want] of Object.entries(record.helperWasmSha256 ?? {})) {
		const file = join(dir, `${name}.wasm`);
		if (sha256Of(file) !== want) throw new Error(`${file} is not the deployed ${name} circuit (expected sha256 ${want}); rebuild the circuits from this source`);
	}
}
