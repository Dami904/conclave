// Node-side helpers for live testnet scripts: circuit-backed hashing, the
// Stellar CLI (which holds the keys: secrets never pass through this code),
// and the deployment record.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAsset, poolFor } from "../src/core/assets";

export const deployment = JSON.parse(readFileSync("deployments/testnet.json", "utf8")) as {
	network: string; networkPassphrase: string; rpcUrl: string; admin: string; token: string;
	verifier: string; pool: string; levels: number; deployedLedger: number;
	pools?: { asset: string; pool: string; token: string; deployedLedger: number }[];
};

/** The pool a live run uses: ASSET=USDC picks the USDC pool, otherwise XLM. */
const asked = process.env.ASSET ?? "XLM";
if (!isAsset(asked)) throw new Error(`ASSET must be XLM or USDC (got ${asked})`);
export const livePool = poolFor(deployment, asked);

export { circuitHasher as nodeHasher } from "../test/support";

/** Runs `stellar contract invoke` on the pool. Returns stdout and the transaction hash, if one was sent. */
export function invokePool(source: string, fn: string, args: Record<string, unknown>, send = true) {
	const argv = ["contract", "invoke", "--id", livePool.pool, "--source", source, "--network", deployment.network];
	if (!send) argv.push("--send=no");
	argv.push("--", fn);
	for (const [k, v] of Object.entries(args)) argv.push(`--${k}`, typeof v === "string" ? v : JSON.stringify(v));
	try {
		const out = execFileSync("stellar", argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
		return { out: out.trim(), hash: undefined as string | undefined };
	} catch (e) {
		const err = e as { stdout?: string; stderr?: string };
		throw new Error(`stellar ${fn} failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
	}
}

/** Like invokePool, but captures stderr too, where the CLI reports the transaction hash. */
export function sendToPool(source: string, fn: string, args: Record<string, unknown>) {
	const argv = ["contract", "invoke", "--id", livePool.pool, "--source", source, "--network", deployment.network, "--", fn];
	for (const [k, v] of Object.entries(args)) argv.push(`--${k}`, typeof v === "string" ? v : JSON.stringify(v));
	const r = require_spawn(argv);
	const hash = /([0-9a-f]{64})/.exec(r.stderr + r.stdout)?.[1];
	if (r.status !== 0) throw new Error(`stellar ${fn} failed (exit ${r.status}):\n${r.stderr}\n${r.stdout}`);
	return { out: r.stdout.trim(), log: r.stderr, hash };
}

import { spawnSync } from "node:child_process";
function require_spawn(argv: string[]) {
	const r = spawnSync("stellar", argv, { encoding: "utf8" });
	return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export function address(identity: string): string {
	return execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim();
}

export async function latestLedger(): Promise<number> {
	const res = await fetch(deployment.rpcUrl, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
	});
	return ((await res.json()) as { result: { sequence: number } }).result.sequence;
}
