// The relayer: submits a team's proven spend to the pool from its own
// account, so no member's account appears on the payment. Node only; the key
// stays in the Stellar CLI's key store (identity `conclave-relayer`).
//
// Outcome follows docs/API_NOTES.md: CONFIRMED (a transaction hash, or the
// spend's nullifiers are already spent), FAILED (refused before or by the
// pool, nothing spent), or UNKNOWN (no answer; the same request can be sent
// again safely, because a spend can only ever be applied once).
import { spawn } from "node:child_process";
import { type ExtData, hashExtData } from "../core/extData";
import { ASSETS, type AssetCode } from "../core/assets";
import { BOX_BYTES } from "../core/noteBox";

export interface TransactRequest {
	proof: { a: string; b: string; c: string };
	pub: { root: string; publicAmount: string; extDataHash: string; expiry: number; inputNullifier: [string, string]; outputCommitment: [string, string] };
	ext: { recipient: string; extAmount: string; encryptedOutput0: string; encryptedOutput1: string };
	/** The pool it is for; absent means the server's first (XLM) pool. The proof's hash binds the pool anyway. */
	pool?: string;
}
export type TransactResult =
	| { status: "confirmed"; tx?: string; note?: string }
	| { status: "failed"; reason: string }
	| { status: "unknown"; reason: string; /** Certain nothing reached the network (yet unclear whether it would pass). */ notSent?: true };

/** BN254 scalar field: every public input of the proof is below this. */
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const SOME_SPENT = "a note in this payment was already spent by another payment";

/** `asset` sets the faucet cap for deposits (XLM if not given). */
export interface RelayerConfig { pool: string; token: string; network: string; identity: string; relayerAddress: string; asset?: AssetCode }

const hex32 = (x: bigint) => x.toString(16).padStart(64, "0");
const HEX = /^(?:[0-9a-f]{2})+$/;
const DIGITS = /^\d{1,78}$/; // a field element in decimal
const ACCOUNT_OR_CONTRACT = /^[GC][A-Z2-7]{55}$/;

/** Runs the Stellar CLI without blocking the server (the relay keeps answering meanwhile). */
function stellar(args: string[]): Promise<{ status: number | null; out: string; err: string; timedOut: boolean }> {
	return new Promise((resolve) => {
		const child = spawn("stellar", args, { stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		let err = "";
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, 120_000);
		child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
		child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
		child.on("error", (e) => {
			clearTimeout(timer);
			resolve({ status: null, out: out.trim(), err: `${err}\n${e.message}`.trim(), timedOut });
		});
		child.on("close", (status) => {
			clearTimeout(timer);
			resolve({ status, out: out.trim(), err: err.trim(), timedOut });
		});
	});
}

async function isSpent(cfg: RelayerConfig, nullifier: string): Promise<boolean | undefined> {
	const r = await stellar(["contract", "invoke", "--id", cfg.pool, "--source", cfg.identity, "--network", cfg.network, "--send=no", "--", "is_spent", "--n", nullifier]);
	return r.status === 0 ? r.out === "true" : undefined;
}

/**
 * What a `transact` invocation's CLI result tells us. "failed" only when the
 * pool refused it in simulation and the CLI never started sending: then
 * nothing was spent. Everything else that is not a success is "unknown" (the
 * caller checks the nullifier; a resend is safe).
 */
export function classifyCli(r: { status: number | null; err: string; timedOut: boolean }): TransactResult {
	if (r.status === 0) {
		const tx = /tx\/([0-9a-f]{64})/.exec(r.err)?.[1];
		return tx ? { status: "confirmed", tx } : { status: "confirmed" };
	}
	const sending = /Sending transaction/i.test(r.err);
	if (!r.timedOut && !sending && /transaction simulation failed/i.test(r.err)) {
		const code = /Error\(Contract, #(\d+)\)/.exec(r.err)?.[1];
		return { status: "failed", reason: code ? `pool refused it (error ${code})` : r.err.split("\n").slice(-2).join(" ") };
	}
	return { status: "unknown", reason: r.timedOut ? "timed out" : r.err.split("\n").slice(-2).join(" ") };
}

export function checkRequest(cfg: RelayerConfig, req: TransactRequest): string | undefined {
	const { ext, pub } = req;
	if (!req.proof || !pub || !ext) return "malformed request";
	if (![req.proof.a, req.proof.b, req.proof.c, ext.encryptedOutput0, ext.encryptedOutput1].every((h) => typeof h === "string" && HEX.test(h))) return "malformed hex";
	if (req.proof.a.length !== 128 || req.proof.b.length !== 256 || req.proof.c.length !== 128) return "malformed proof";
	const numbers = [pub.root, pub.publicAmount, pub.extDataHash, ...(pub.inputNullifier ?? []), ...(pub.outputCommitment ?? [])];
	if (pub.inputNullifier?.length !== 2 || pub.outputCommitment?.length !== 2 || !numbers.every((x) => typeof x === "string" && DIGITS.test(x) && BigInt(x) < FIELD)) return "malformed public inputs";
	if (!Number.isInteger(pub.expiry) || pub.expiry < 0 || pub.expiry > 0xffffffff) return "malformed expiry";
	if (typeof ext.recipient !== "string" || !ACCOUNT_OR_CONTRACT.test(ext.recipient)) return "malformed recipient";
	if (typeof ext.extAmount !== "string" || !/^-?\d{1,40}$/.test(ext.extAmount)) return "bad amount";
	// Every note box (real or placeholder) has one size: the post-quantum box, BOX_BYTES, as hex.
	const boxHex = new RegExp(`^[0-9a-f]{${BOX_BYTES * 2}}$`);
	if (typeof ext.encryptedOutput0 !== "string" || typeof ext.encryptedOutput1 !== "string" || !boxHex.test(ext.encryptedOutput0) || !boxHex.test(ext.encryptedOutput1)) return "encrypted output is not a note box";
	let extAmount: bigint;
	try {
		extAmount = BigInt(ext.extAmount);
	} catch {
		return "bad amount";
	}
	// Deposits come out of the relayer's own test XLM (the faucet), so cap them.
	if (extAmount > ASSETS[cfg.asset ?? "XLM"].maxDeposit) return "deposit above the faucet limit";
	if (extAmount >= 0n && ext.recipient !== cfg.relayerAddress) return "only cash-outs may name another recipient";
	const extData: ExtData = {
		recipient: ext.recipient,
		extAmount,
		encryptedOutput0: Buffer.from(ext.encryptedOutput0, "hex"),
		encryptedOutput1: Buffer.from(ext.encryptedOutput1, "hex"),
	};
	if (hashExtData(extData, cfg.pool, cfg.token) !== BigInt(pub.extDataHash)) return "external data does not match the proof";
	return undefined;
}

/** How the relayer reaches the pool: the Stellar CLI (dev) or the SDK with a key from the environment (hosted). */
export interface PoolGateway {
	/** undefined: could not tell. */
	isSpent(nullifier: string): Promise<boolean | undefined>;
	/** Submits a checked request; the result is already classified into the three outcomes. */
	submit(req: TransactRequest): Promise<TransactResult>;
}

export function cliGateway(cfg: RelayerConfig): PoolGateway {
	return {
		isSpent: (n) => isSpent(cfg, n),
		async submit(req) {
			const proof = {
				proof: req.proof,
				root: req.pub.root,
				input_nullifiers: req.pub.inputNullifier,
				output_commitment0: req.pub.outputCommitment[0],
				output_commitment1: req.pub.outputCommitment[1],
				public_amount: req.pub.publicAmount,
				ext_data_hash: hex32(BigInt(req.pub.extDataHash)),
				expiry: req.pub.expiry,
				asp_membership_root: "0",
				asp_non_membership_root: "0",
			};
			const extData = {
				recipient: req.ext.recipient,
				ext_amount: req.ext.extAmount,
				encrypted_output0: req.ext.encryptedOutput0,
				encrypted_output1: req.ext.encryptedOutput1,
			};
			return classifyCli(await stellar([
				"contract", "invoke", "--id", cfg.pool, "--source", cfg.identity, "--network", cfg.network, "--",
				"transact", "--proof", JSON.stringify(proof), "--ext_data", JSON.stringify(extData), "--sender", cfg.relayerAddress,
			]));
		},
	};
}

/**
 * Checks the request, then submits it once. Safe to call again with the same
 * request: an applied spend is recognised by its nullifier.
 */
export async function transact(cfg: RelayerConfig, req: TransactRequest, gateway: PoolGateway = cliGateway(cfg), opts: { settleMs?: number } = {}): Promise<TransactResult> {
	const problem = checkRequest(cfg, req);
	if (problem) return { status: "failed", reason: problem };
	// Already applied? Both inputs must be spent: input 1 is always unique to
	// this proposal (a fresh placeholder or a second note), while input 0 may be
	// a note another payment spent. Devices still confirm by seeing the outputs.
	// Checked inside the queue: a duplicate request that waited there must not be sent twice.
	const outcome = await submitOneAtATime(cfg.relayerAddress, async (): Promise<TransactResult> => {
		const before = await spentState(gateway, req);
		if (before === "both") return { status: "confirmed", note: "already applied" };
		if (before === "some") return { status: "failed", reason: SOME_SPENT };
		return gateway.submit(req);
	});
	if (outcome.status === "failed" && outcome.reason === SOME_SPENT) {
		// The two reads may straddle the ledger where this very spend landed: look again
		// before saying no (outside the queue, so other payments are not held up).
		await new Promise((r) => setTimeout(r, opts.settleMs ?? 6000));
		const again = await spentState(gateway, req);
		if (again === "both") return { status: "confirmed", note: "already applied" };
		if (again === "some") return outcome;
		return { status: "unknown", reason: "the pool's answer changed between reads; try again", notSent: true };
	}
	if (outcome.status === "confirmed") return outcome;
	// Refused or unclear: an earlier attempt of this same spend may have landed
	// meanwhile (a refusal can mean "already spent"). The nullifiers settle it.
	if ((await spentState(gateway, req)) === "both") return { status: "confirmed", note: "confirmed by nullifier" };
	return outcome;
}

/** "both" spent, "some" spent, "none" spent, or "unclear" (a read failed). */
async function spentState(gateway: PoolGateway, req: TransactRequest): Promise<"both" | "some" | "none" | "unclear"> {
	const [a, b] = await Promise.all(req.pub.inputNullifier.map((n) => gateway.isSpent(n)));
	// A failed read is never taken as a no: "unclear" sends, and the pool decides.
	if (a === undefined || b === undefined) return "unclear";
	return a && b ? "both" : a || b ? "some" : "none";
}

/**
 * One submission at a time per relayer account: two at once would use the same
 * sequence number, and one would be rejected for it.
 */
const queues = new Map<string, Promise<unknown>>();
function submitOneAtATime<T>(account: string, f: () => Promise<T>): Promise<T> {
	const run = (queues.get(account) ?? Promise.resolve()).then(f, f);
	queues.set(account, run.catch(() => undefined));
	return run;
}
