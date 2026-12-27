// The relayer's pool gateway for hosting: builds the call from the pool's own
// on-chain interface (contract.Client), simulates, signs with a key held in
// the server's environment, sends and waits. Every outcome is classified into
// the three states of docs/API_NOTES.md; nothing unclear is called "failed".
import { type Keypair, contract, rpc } from "@stellar/stellar-sdk";
import type { PoolGateway, TransactRequest, TransactResult } from "./transact";

const hexBytes = (h: string) => Buffer.from(h, "hex");
const hex32 = (x: bigint) => x.toString(16).padStart(64, "0");

/** The `transact` arguments as native values; the client converts them using the pool's spec. */
export function transactArgs(req: TransactRequest, sender: string) {
	return {
		proof: {
			proof: { a: hexBytes(req.proof.a), b: hexBytes(req.proof.b), c: hexBytes(req.proof.c) },
			root: BigInt(req.pub.root),
			input_nullifiers: req.pub.inputNullifier.map(BigInt),
			output_commitment0: BigInt(req.pub.outputCommitment[0]),
			output_commitment1: BigInt(req.pub.outputCommitment[1]),
			public_amount: BigInt(req.pub.publicAmount),
			ext_data_hash: hexBytes(hex32(BigInt(req.pub.extDataHash))),
			expiry: req.pub.expiry,
			asp_membership_root: 0n,
			asp_non_membership_root: 0n,
		},
		ext_data: {
			recipient: req.ext.recipient,
			ext_amount: BigInt(req.ext.extAmount),
			encrypted_output0: hexBytes(req.ext.encryptedOutput0),
			encrypted_output1: hexBytes(req.ext.encryptedOutput1),
		},
		sender,
	};
}

const contractCode = (text: string) => /Error\(Contract, #(\d+)\)/.exec(text)?.[1];

/**
 * Codes that mean this transaction can never be valid as built: a definite no.
 * Every other code (a sequence clash, fees, balance, timing, anything new) is
 * about the relayer's state or the moment, so it is "unknown": try again later.
 */
const DEFINITE = new Set(["txMalformed", "txBadAuth", "txBadAuthExtra", "txNoAccount", "txNotSupported", "txMissingOperation", "txSorobanInvalid"]);

/**
 * The result code of a rejected transaction (e.g. "txBadSeq"). SDK 17 decodes
 * it as a plain object, `{ result: { type } }` (observed); older ones used accessors.
 */
export function errorCode(errorResult: unknown): string | undefined {
	const r = errorResult as { result?: unknown } | undefined;
	const plain = (r?.result as { type?: unknown } | undefined)?.type;
	if (typeof plain === "string") return plain;
	try {
		const name = (r as { result(): { switch(): { name: string } } }).result().switch().name;
		return typeof name === "string" ? name : undefined;
	} catch {
		return undefined;
	}
}

/** What sendTransaction's answer means. undefined: accepted for processing (PENDING), go and wait. */
export function classifySend(r: Pick<rpc.Api.SendTransactionResponse, "status" | "hash"> & { errorResult?: unknown }): TransactResult | undefined {
	switch (r.status) {
		case "PENDING":
			return undefined;
		case "ERROR": {
			// Not included, so nothing applied. Whether trying again can help depends on the code:
			// a clash on the account's sequence number, a fee or balance shortfall, or lateness is
			// the relayer's state, not the spend's; resending later may well work.
			const code = errorCode(r.errorResult);
			if (code && DEFINITE.has(code)) return { status: "failed", reason: `the network rejected the transaction (${code}, ${r.hash})` };
			return { status: "unknown", reason: `the network turned it away for now (${code ?? "no code"}, ${r.hash})` };
		}
		case "DUPLICATE":
			return { status: "unknown", reason: `already submitted and still pending (${r.hash})` };
		default:
			// TRY_AGAIN_LATER and anything new: not settled either way.
			return { status: "unknown", reason: `network answered ${r.status} (${r.hash})` };
	}
}

/** What the final getTransaction answer means. */
export function classifyGet(r: { status: string }, hash: string): TransactResult {
	if (r.status === "SUCCESS") return { status: "confirmed", tx: hash };
	if (r.status === "FAILED") return { status: "failed", reason: `the transaction failed on chain (${hash})` };
	return { status: "unknown", reason: `no result yet for ${hash}` };
}

/**
 * The pool's read functions return `Result<bool, Error>`, which the client
 * gives as `{ value }` (ok) or `{ error }`. Anything but a clear boolean is
 * "could not tell" (undefined), never false.
 */
export function readBool(result: unknown): boolean | undefined {
	if (typeof result === "boolean") return result;
	if (result && typeof result === "object" && "value" in result && typeof (result as { value: unknown }).value === "boolean") return (result as { value: boolean }).value;
	return undefined;
}

export interface SdkGatewayOptions {
	rpcUrl: string;
	pool: string;
	networkPassphrase: string;
	/** The account that pays the fee and appears as `sender`. */
	relayerAddress: string;
	/** A key held in memory (hosted: the key from the server environment). */
	signer?: Keypair;
	/** Or any signer: base64 transaction XDR in, signed XDR out (e.g. cliSigner). Neither: simulation only. */
	sign?: (xdr: string) => Promise<string>;
	/** How long to wait for a result after sending. */
	waitSeconds?: number;
	server?: rpc.Server;
	/** Where failed reads and sends are logged (the server's logger). */
	log?: { error(msg: string, f?: object): void };
}

type TransactClient = contract.Client & {
	transact(args: ReturnType<typeof transactArgs>, options?: contract.MethodOptions): Promise<contract.AssembledTransaction<unknown>>;
	is_spent(args: { n: bigint }): Promise<contract.AssembledTransaction<unknown>>;
};

export function sdkGateway(o: SdkGatewayOptions): PoolGateway & { simulate(req: TransactRequest): Promise<TransactResult> } {
	const server = o.server ?? new rpc.Server(o.rpcUrl);
	let clientP: Promise<TransactClient> | undefined;
	const client = () =>
		(clientP ??= contract.Client.from({
			contractId: o.pool,
			networkPassphrase: o.networkPassphrase,
			rpcUrl: o.rpcUrl,
			publicKey: o.relayerAddress,
			...(o.signer
				? contract.basicNodeSigner(o.signer, o.networkPassphrase)
				: o.sign
					? { signTransaction: async (x: string) => ({ signedTxXdr: await o.sign!(x), signerAddress: o.relayerAddress }) }
					: {}),
		}).then((c) => c as TransactClient));

	/** Builds and simulates. A refusal here means nothing was sent. */
	// restore: if the pool's entries were archived (its rent ran out), the SDK first
	// sends a restore transaction, signed and paid by the relayer, then simulates again.
	// Only with a key; a key-less simulation just reports the failure.
	const assemble = async (req: TransactRequest, restore = false): Promise<{ tx: contract.AssembledTransaction<unknown> } | { refused: TransactResult }> => {
		try {
			const tx = await (await client()).transact(transactArgs(req, o.relayerAddress), restore ? { restore: true } : undefined);
			if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
				const code = contractCode(tx.simulation.error);
				return { refused: { status: "failed", reason: code ? `pool refused it (error ${code})` : tx.simulation.error.slice(0, 200) } };
			}
			return { tx };
		} catch (e) {
			const text = String((e as Error).message ?? e);
			const code = contractCode(text);
			// A simulation refusal can surface as a thrown error too; anything else (network) is unclear.
			if (code) return { refused: { status: "failed", reason: `pool refused it (error ${code})` } };
			return { refused: { status: "unknown", reason: `could not prepare the transaction: ${text.slice(0, 200)}`, notSent: true } };
		}
	};

	return {
		async isSpent(n) {
			try {
				const tx = await (await client()).is_spent({ n: BigInt(n) });
				return readBool(tx.result);
			} catch (error) {
				o.log?.error("is_spent read failed", { nullifier: n, error: (error as Error).message });
				return undefined;
			}
		},

		async simulate(req) {
			const a = await assemble(req);
			if ("refused" in a) return a.refused;
			// A simulation that asks for a restore first is not a pass: the pool's storage is archived.
			if (a.tx.simulation && rpc.Api.isSimulationRestore(a.tx.simulation)) return { status: "unknown", reason: "the pool needs restoring (its rent ran out)" };
			return { status: "confirmed", note: "simulation passed (not sent)" };
		},

		async submit(req) {
			if (!o.signer && !o.sign) return { status: "failed", reason: "this relayer has no signing key configured" };
			const a = await assemble(req, true);
			if ("refused" in a) return a.refused;
			return sendAndWait(a.tx, server, { waitSeconds: o.waitSeconds, log: o.log });
		},
	};
}

/** What sendAndWait needs from a built transaction (an SDK AssembledTransaction). */
export interface Signable { sign(o: { force: boolean }): Promise<void>; signed?: { hash(): Uint8Array | Buffer } }

/** Signs, sends and waits. Anything short of a clear answer from the network is "unknown", with the hash. */
export async function sendAndWait(
	tx: Signable,
	server: Pick<rpc.Server, "sendTransaction" | "getTransaction">,
	o: { waitSeconds?: number; pollMs?: number; log?: SdkGatewayOptions["log"] } = {},
): Promise<TransactResult> {
	let hash = "";
	try {
		await tx.sign({ force: true });
		const signed = tx.signed!;
		hash = Buffer.from(signed.hash()).toString("hex");
		const sent = await server.sendTransaction(signed as Parameters<typeof server.sendTransaction>[0]);
		const early = classifySend(sent);
		if (early) return early;
	} catch (e) {
		// The request may or may not have reached the network.
		const reason = `sending failed${hash ? ` (${hash})` : ""}: ${String((e as Error).message ?? e).slice(0, 200)}`;
		o.log?.error("relayer send failed", { hash, error: String((e as Error).message ?? e) });
		return { status: "unknown", reason };
	}
	const deadline = Date.now() + (o.waitSeconds ?? 60) * 1000;
	let last: { status: string } = { status: "NOT_FOUND" };
	let readErrors = 0;
	while (Date.now() < deadline) {
		await new Promise((r) => setTimeout(r, o.pollMs ?? 2000));
		try {
			last = await server.getTransaction(hash);
		} catch (error) {
			readErrors++; // a read error says nothing about the transaction
			if (readErrors === 1) o.log?.error("getTransaction failed while waiting", { hash, error: (error as Error).message });
			continue;
		}
		if (last.status !== "NOT_FOUND") break;
	}
	const result = classifyGet(last, hash);
	return result.status === "unknown" && readErrors ? { ...result, reason: `${result.reason} (${readErrors} reads failed)` } : result;
}
