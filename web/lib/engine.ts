// Browser side of the heavy lifting: circuit hashing, proving, reading the
// pool from Stellar RPC, and handing proven spends to the relayer.
import { loadHelper, retryOnFailure } from "./artifactCache";
import { loadProgress } from "./loadProgress";
import { relayerAddressFrom } from "./relayerInfo";
import { rpc } from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
// @ts-expect-error circom_runtime ships no types
import { WitnessCalculatorBuilder } from "circom_runtime";
import deployment from "../../deployments/testnet.json";
import { type Calc, type CircuitHasher, makeHasher } from "../../src/core/hasher";
import { type PoolHistory, emptyHistory, syncHistory } from "../../src/core/history";
import { type HistoryJson, extendHistory, historyFromJson, historyToJson } from "../../src/core/historyCodec";
import { poolReader } from "../../src/core/poolReader";
import { type AssetCode, type PoolInfo, poolFor } from "../../src/core/assets";
import { toSorobanProof } from "../../src/core/proof";
import type { CheckedProposal } from "../../src/core/proposal";
import { withSignature } from "../../src/core/spend";
import { readRelayerAnswer } from "../../src/core/relayerAnswer";
import type { TransactRequest, TransactResult } from "../../src/relayer/transact";

export { deployment };
const server = new rpc.Server(deployment.rpcUrl);

const helperSha256 = (deployment as { helperWasmSha256?: Record<string, string> }).helperWasmSha256;

async function loadCalc(name: string): Promise<Calc> {
	const bytes = await loadHelper(
		name,
		{
			// Revalidated each load: a browser-cached copy from before a redeploy would fail the check.
			fetchFn: (u) => fetch(u, { cache: "no-cache" }),
			sha256: async (b) => bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>))),
			log: (msg, detail) => console.warn(`hasher: ${msg}`, detail ?? ""),
		},
		helperSha256,
		// Production builds refuse files the pool would refuse; `next dev` may run with a local build.
		{ strict: process.env.NODE_ENV === "production" },
	);
	return WitnessCalculatorBuilder(bytes) as Promise<Calc>;
}

// Every wallet refresh asks for this; a failed load (a network blip) is tried again on the next one.
export const hasher: () => Promise<CircuitHasher> = retryOnFailure(() =>
	Promise.all([loadCalc(`note_helpers_${deployment.levels}`), loadCalc("hash_helpers")]).then(([n, h]) => makeHasher(n, h, deployment.levels)),
);

export async function latestLedger(): Promise<number> {
	return (await server.getLatestLedger()).sequence;
}

// The pool's public history: this browser's cached copy, then the history
// mirror (RPC forgets events after ~7 days), then RPC for the newest events.
// Nothing here is trusted: the wallet runner checks the tree root and its
// notes' nullifiers against the pool itself. One of these per pool (XLM, USDC).
export interface PoolEngine {
	asset: AssetCode;
	pool: string;
	token: string;
	history(): Promise<PoolHistory>;
	resetHistory(): void;
	reader: ReturnType<typeof poolReader>;
	submit(checked: CheckedProposal, proof: { a: string; b: string; c: string }): Promise<TransactResult>;
}

function makePoolEngine(info: PoolInfo): PoolEngine {
	// The XLM pool keeps its earlier cache key, so its cached history survives.
	const cacheKey = `conclave:pool-history:${info.pool}`;
	const mirrorQuery = info.asset === "XLM" ? "" : `&pool=${info.pool}`;
	const loadCache = (): PoolHistory => {
		try {
			const raw = localStorage.getItem(cacheKey);
			if (raw) return historyFromJson(JSON.parse(raw) as HistoryJson);
		} catch (e) {
			console.error("pool history cache unreadable; starting over", { asset: info.asset }, e);
		}
		return emptyHistory(info.deployedLedger);
	};
	let history: PoolHistory = loadCache();
	let syncing: Promise<PoolHistory> | undefined;
	const fromMirror = async (h: PoolHistory): Promise<PoolHistory> => {
		const res = await fetch(`/pool/history?from=${h.commitments.length}${mirrorQuery}`);
		if (!res.ok) throw new Error(`history mirror answered ${res.status}`);
		return extendHistory(h, historyFromJson((await res.json()) as HistoryJson));
	};
	return {
		asset: info.asset,
		pool: info.pool,
		token: info.token,
		history() {
			syncing ??= (async () => {
				let h = history;
				let mirrored = false;
				loadProgress.set({ step: 1, notes: h.commitments.length });
				try {
					h = await fromMirror(h);
					mirrored = true;
				} catch (e) {
					console.error("history mirror unavailable; using RPC only", { asset: info.asset }, e);
				}
				loadProgress.set({ step: 2, notes: h.commitments.length });
				try {
					h = await syncHistory(server, info.pool, h);
				} catch (e) {
					// RPC refuses ranges older than ~7 days; the mirror covers those.
					if (!mirrored) throw e;
					console.error("RPC history read failed; using the mirror's copy", { asset: info.asset }, e);
				}
				history = h;
				loadProgress.set({ step: 3, notes: h.commitments.length });
				try {
					localStorage.setItem(cacheKey, JSON.stringify(historyToJson(h)));
				} catch (e) {
					console.error("could not cache pool history", e);
				}
				return h;
			})().finally(() => (syncing = undefined));
			return syncing;
		},
		resetHistory() {
			localStorage.removeItem(cacheKey);
			history = emptyHistory(info.deployedLedger);
		},
		reader: poolReader(server, info.pool),
		submit: (checked, proof) => submitTo(info.asset === "XLM" ? undefined : info.pool, checked, proof),
	};
}

const engines = new Map<AssetCode, PoolEngine>();
/** The engine for a wallet's pool; throws if this deployment has no pool for that asset. */
export function poolEngine(asset: AssetCode): PoolEngine {
	let e = engines.get(asset);
	if (!e) {
		e = makePoolEngine(poolFor(deployment, asset));
		engines.set(asset, e);
	}
	return e;
}


/** The relayer's account, from this site's /relayer/info (checked; a failure is retried on the next call). */
export const relayerAddress = relayerAddressFrom(() => fetch("/relayer/info"));

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (v: { proof: unknown; seconds: number }) => void; reject: (e: Error) => void }>();

function proverWorker(): Worker {
	if (!worker) {
		worker = new Worker(new URL("./prover.worker.ts", import.meta.url), { type: "module" });
		worker.onmessage = (e: MessageEvent<{ id: number; proof?: unknown; seconds?: number; error?: string }>) => {
			const w = waiting.get(e.data.id);
			if (!w) return;
			waiting.delete(e.data.id);
			if (e.data.error) w.reject(new Error(e.data.error));
			else w.resolve({ proof: e.data.proof, seconds: e.data.seconds! });
		};
	}
	return worker;
}

/** Starts loading the circuit files in the background (on opening a payment), so signing does not wait for them. */
export function warmProver() {
	const id = nextId++;
	waiting.set(id, { resolve: () => {}, reject: (e) => console.warn("prover warm-up failed; it will load when needed", e) });
	proverWorker().postMessage({ id, warm: true });
}

/** Proves a signed spend in this browser, in a worker so the page stays responsive. */
export async function prove(checked: CheckedProposal, sig: { s: bigint; e: bigint }) {
	const worker = proverWorker();
	const id = nextId++;
	const done = new Promise<{ proof: unknown; seconds: number }>((resolve, reject) => waiting.set(id, { resolve, reject }));
	worker.postMessage({ id, input: withSignature(checked.spend, sig) });
	const { proof, seconds } = await done;
	return { proof: toSorobanProof(proof as Parameters<typeof toSorobanProof>[0]), seconds };
}

/** `pool` names a pool other than the first (XLM); the relayer refuses a pool it does not serve. */
async function submitTo(pool: string | undefined, checked: CheckedProposal, proof: { a: string; b: string; c: string }): Promise<TransactResult> {
	const pub = checked.spend.public;
	const req: TransactRequest = {
		proof,
		pub: {
			root: pub.root.toString(), publicAmount: pub.publicAmount.toString(), extDataHash: pub.extDataHash.toString(), expiry: Number(pub.expiry),
			inputNullifier: pub.inputNullifier.map(String) as [string, string], outputCommitment: pub.outputCommitment.map(String) as [string, string],
		},
		ext: {
			recipient: checked.ext.recipient, extAmount: checked.ext.extAmount.toString(),
			encryptedOutput0: bytesToHex(checked.ext.encryptedOutput0), encryptedOutput1: bytesToHex(checked.ext.encryptedOutput1),
		},
		...(pool ? { pool } : {}),
	};
	try {
		const res = await fetch("/relayer/transact", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) });
		return readRelayerAnswer(res.status, await res.text());
	} catch (e) {
		return { status: "unknown", reason: (e as Error).message };
	}
}
