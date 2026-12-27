// Makes Groth16 proofs off the page's main thread, so the wallet stays
// responsive while a proof is made (it froze the tab before).
// The circuit files are loaded once (artifactCache.ts) and kept in memory, so later
// proofs skip the 13.5 MB download; `warm` starts that load before it is needed.
import { bytesToHex } from "@noble/hashes/utils.js";
// @ts-expect-error snarkjs ships no types
import * as snarkjs from "snarkjs";
import deployment from "../../deployments/testnet.json";
import { type Artifacts, loadArtifacts } from "./artifactCache";

const CACHE = "conclave-circuits-v1";
let files: Promise<Artifacts> | undefined;

function artifacts(): Promise<Artifacts> {
	files ??= (async () => {
		const cache = typeof caches === "undefined" ? undefined : await caches.open(CACHE).catch(() => undefined);
		const a = await loadArtifacts(
			{
				fetchFn: (u) => fetch(u),
				cache: cache && { match: (u) => cache.match(u), put: (u, r) => cache.put(u, r), delete: (u) => cache.delete(u) },
				sha256: async (b) => bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>))),
				log: (msg, detail) => console.warn(`prover: ${msg}`, detail ?? ""),
			},
			{ wasm: "/artifacts/group_tx_2_2.wasm", zkey: "/artifacts/group_tx_2_2.zkey" },
			{ zkey: deployment.provingKeySha256, wasm: (deployment as { circuitWasmSha256?: string }).circuitWasmSha256 },
			// Production builds refuse files the pool would refuse; `next dev` runs with a local key.
			{ strict: process.env.NODE_ENV === "production" },
		);
		console.info("prover: circuit files ready", { from: a.from, seconds: Number(a.seconds.toFixed(2)) });
		return a;
	})();
	// A failed load is tried again next time, not remembered.
	files.catch(() => {
		files = undefined;
	});
	return files;
}

self.onmessage = async (e: MessageEvent<{ id: number; input?: Record<string, unknown>; warm?: boolean }>) => {
	const { id, input, warm } = e.data;
	try {
		const t = performance.now();
		const a = await artifacts();
		if (warm) return void self.postMessage({ id, warmed: true });
		const loaded = performance.now();
		const { proof } = await snarkjs.groth16.fullProve(input, { type: "mem", data: a.wasm }, { type: "mem", data: a.zkey });
		const seconds = (performance.now() - t) / 1000;
		console.info("prover: proof made", { loadSeconds: Number(((loaded - t) / 1000).toFixed(2)), proveSeconds: Number(((performance.now() - loaded) / 1000).toFixed(2)) });
		self.postMessage({ id, proof, seconds });
	} catch (err) {
		console.error("prover: failed", err);
		self.postMessage({ id, error: (err as Error).message });
	}
};
