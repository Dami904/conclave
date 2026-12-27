// The hosted relayer's outcome rules, and transact()'s retry safety with any gateway.
import { describe, expect, it } from "vitest";
import { classifyGet, classifySend, errorCode, readBool, sendAndWait } from "../src/relayer/sdkGateway";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { type TransactRequest, type TransactResult, transact } from "../src/relayer/transact";
import { relayerFixture } from "./relayRequest";
import { BOX_BYTES } from "../src/core/noteBox";

const H = "ab".repeat(32);

describe("hosted relayer outcomes", () => {
	it("sendTransaction: only PENDING goes on to wait; an ERROR without a readable code is unclear", () => {
		expect(classifySend({ status: "PENDING", hash: H })).toBeUndefined();
		expect(classifySend({ status: "ERROR", hash: H })?.status).toBe("unknown");
		expect(classifySend({ status: "DUPLICATE", hash: H })?.status).toBe("unknown");
		expect(classifySend({ status: "TRY_AGAIN_LATER", hash: H })?.status).toBe("unknown");
	});

	it("a rejection caused by the relayer's own state is unclear (retry later); only a malformed transaction is a definite no", () => {
		// Real result bytes, decoded by the SDK as in production: fee (int64), result code (int32), ext (0).
		const decoded = (code: number) => {
			const b = Buffer.alloc(16);
			b.writeBigInt64BE(100n, 0);
			b.writeInt32BE(code, 8);
			return xdr.TransactionResult.fromXDR(b);
		};
		const rejected = (code: number) => ({ status: "ERROR" as const, hash: H, errorResult: decoded(code) });
		expect(errorCode(decoded(-5))).toBe("txBadSeq");
		expect(classifySend(rejected(-5))?.status).toBe("unknown"); // txBadSeq
		expect(classifySend(rejected(-7))?.status).toBe("unknown"); // txInsufficientBalance
		expect(classifySend(rejected(-9))?.status).toBe("unknown"); // txInsufficientFee
		expect(classifySend(rejected(-16))?.status).toBe("failed"); // txMalformed
		expect(errorCode(decoded(-16))).toBe("txMalformed");
		expect(classifySend({ status: "ERROR", hash: H, errorResult: "odd" })?.status).toBe("unknown"); // unreadable: never a definite no
		expect(classifySend({ status: "TRY_AGAIN_LATER", hash: H }) as { reason: string }).toMatchObject({ reason: expect.stringContaining(H) });
	});

	it("getTransaction: SUCCESS confirmed with the hash, FAILED failed, no answer unknown", () => {
		expect(classifyGet({ status: "SUCCESS" }, H)).toEqual({ status: "confirmed", tx: H });
		expect(classifyGet({ status: "FAILED" }, H).status).toBe("failed");
		expect(classifyGet({ status: "NOT_FOUND" }, H).status).toBe("unknown");
	});
});

describe("reading the pool's Result<bool> answers", () => {
	it("unwraps ok values and never turns an error or odd shape into false", () => {
		expect(readBool({ value: true })).toBe(true); // what the client returns for is_spent (observed on testnet)
		expect(readBool({ value: false })).toBe(false);
		expect(readBool(true)).toBe(true);
		expect(readBool({ error: { message: "x" } })).toBeUndefined();
		expect(readBool(undefined)).toBeUndefined();
		expect(readBool({ value: 1 })).toBeUndefined();
	});
});

describe("transact with a gateway", () => {
	const { cfg, request } = relayerFixture();
	// Fixed nullifiers ("11", "12") so each case can say which are spent.
	const fixed = (r: TransactRequest): TransactRequest => ({ ...r, pub: { ...r.pub, inputNullifier: ["11", "12"] } });
	/** A gateway whose nullifiers read as `spent` (a map; missing means a failed read), counting submits. */
	const gateway = (spent: Record<string, boolean | undefined>, outcome: TransactResult = { status: "confirmed", tx: "t" }) => {
		const g = { submitted: 0, isSpent: async (n: string) => spent[n], submit: async () => {
			g.submitted++;
			return outcome;
		} };
		return g;
	};

	it("sends a well-formed request whose inputs are unspent", async () => {
		const g = gateway({ "11": false, "12": false });
		expect(await transact(cfg, fixed(request()), g)).toEqual({ status: "confirmed", tx: "t" });
		expect(g.submitted).toBe(1);
	});

	it("both inputs already spent: a retry of something that worked, not sent again", async () => {
		const g = gateway({ "11": true, "12": true });
		expect(await transact(cfg, fixed(request()), g)).toEqual({ status: "confirmed", note: "already applied" });
		expect(g.submitted).toBe(0);
	});

	it("only one input spent, still after a second look: another payment used that note, a definite no", async () => {
		const g = gateway({ "11": true, "12": false });
		expect((await transact(cfg, fixed(request()), g, { settleMs: 1 })).status).toBe("failed");
		expect(g.submitted).toBe(0);
	});

	it("one input spent at first, both a moment later: this spend just landed, so it is confirmed", async () => {
		const spent: Record<string, boolean> = { "11": false, "12": true };
		let reads = 0;
		const g = { submitted: 0, isSpent: async (n: string) => {
			if (++reads > 2) spent["11"] = true; // the second look sees the ledger where it landed
			return spent[n];
		}, submit: async (): Promise<TransactResult> => ({ status: "confirmed", tx: "t" }) };
		expect(await transact(cfg, fixed(request()), g, { settleMs: 1 })).toEqual({ status: "confirmed", note: "already applied" });
	});

	it("requests queued behind the same spend are not sent again once it landed", async () => {
		const spent: Record<string, boolean> = { "11": false, "12": false };
		let submitted = 0;
		const g = { isSpent: async (n: string) => spent[n], submit: async (): Promise<TransactResult> => {
			submitted++;
			await new Promise((r) => setTimeout(r, 20));
			spent["11"] = spent["12"] = true;
			return { status: "confirmed", tx: "t" };
		} };
		const [a, b] = await Promise.all([transact(cfg, fixed(request()), g), transact(cfg, fixed(request()), g)]);
		expect(submitted).toBe(1);
		expect([a, b]).toContainEqual({ status: "confirmed", note: "already applied" });
	});

	it("the second look happens outside the queue: other payments are not held up", async () => {
		const g = { isSpent: async (n: string) => n === "11", submit: async (): Promise<TransactResult> => ({ status: "confirmed", tx: "t" }) };
		const other = { isSpent: async () => false, submit: async (): Promise<TransactResult> => ({ status: "confirmed", tx: "other" }) };
		const slow = transact(cfg, fixed(request()), g, { settleMs: 2000 });
		await new Promise((r) => setTimeout(r, 50));
		const t0 = Date.now();
		expect(await transact(cfg, fixed(request()), other)).toEqual({ status: "confirmed", tx: "other" });
		expect(Date.now() - t0).toBeLessThan(1000);
		expect((await slow).status).toBe("failed");
	});

	it("a failed read is never taken as a no: it sends, and the pool decides", async () => {
		const g = gateway({ "11": true, "12": undefined });
		expect((await transact(cfg, fixed(request()), g)).status).toBe("confirmed");
		expect(g.submitted).toBe(1);
	});

	it("after an unclear or refused send, both inputs spent means it landed", async () => {
		const spent: Record<string, boolean> = { "11": false, "12": false };
		const g = { submitted: 0, isSpent: async (n: string) => spent[n], submit: async (): Promise<TransactResult> => {
			spent["11"] = spent["12"] = true; // it landed, but the answer was lost
			return { status: "unknown", reason: "timeout" };
		} };
		expect(await transact(cfg, fixed(request()), g)).toEqual({ status: "confirmed", note: "confirmed by nullifier" });
	});

	it.each([
		["a deposit above the faucet limit", request((e) => {
			e.extAmount = String(101n * STROOPS_PER_XLM);
		}), "faucet limit"],
		["a deposit naming another recipient", request((e) => {
			e.recipient = Keypair.random().publicKey();
		}), "only cash-outs"],
		["external data that does not match the proof", { ...request(), ext: { ...request().ext, encryptedOutput0: "ee".repeat(BOX_BYTES) } }, "does not match"],
		["a short proof", { ...request(), proof: { a: "11", b: "2".repeat(256), c: "3".repeat(128) } }, "malformed proof"],
		["odd-length hex", { ...request(), ext: { ...request().ext, encryptedOutput1: "abc" } }, "malformed hex"],
		["a public input outside the proof's number field", { ...request(), pub: { ...request().pub, root: "9".repeat(78) } }, "malformed public inputs"],
		["a non-numeric public input", { ...request(), pub: { ...request().pub, root: "0x5" } }, "malformed public inputs"],
		["a bad recipient", { ...request(), ext: { ...request().ext, recipient: "not-an-account" } }, "malformed recipient"],
		["an oversized note", request((e) => {
			e.encryptedOutput0 = "ab".repeat(BOX_BYTES + 1);
		}), "not a note box"],
		["an old-size note", request((e) => {
			e.encryptedOutput1 = "ab".repeat(112);
		}), "not a note box"],
	])("refuses %s without sending", async (_name, req, reason) => {
		const g = gateway({ "11": false, "12": false });
		const r = await transact(cfg, fixed(req as TransactRequest), g);
		expect(r.status).toBe("failed");
		expect((r as { reason: string }).reason).toContain(reason);
		expect(g.submitted).toBe(0);
	});
});

describe("sending and waiting (fake network)", () => {
	const HASH = "ab".repeat(32);
	const tx = { sign: async () => {}, signed: { hash: () => Buffer.from(HASH, "hex") } };
	type Fake = Parameters<typeof sendAndWait>[1];
	const net = (send: () => Promise<unknown>, get: () => Promise<unknown>) => ({ sendTransaction: send, getTransaction: get }) as unknown as Fake;
	const opts = { waitSeconds: 0.2, pollMs: 5 };

	it("a send that throws may have reached the network: unknown, with the hash", async () => {
		const r = await sendAndWait(tx, net(async () => { throw new Error("socket hang up"); }, async () => ({ status: "NOT_FOUND" })), opts);
		expect(r).toMatchObject({ status: "unknown", reason: expect.stringContaining(HASH) });
	});

	it("waits through NOT_FOUND to SUCCESS: confirmed with the hash", async () => {
		let polls = 0;
		const r = await sendAndWait(tx, net(async () => ({ status: "PENDING", hash: HASH }), async () => ({ status: ++polls < 3 ? "NOT_FOUND" : "SUCCESS" })), opts);
		expect(r).toEqual({ status: "confirmed", tx: HASH });
	});

	it("failed reads while waiting are unknown, never failed, and are counted", async () => {
		const r = await sendAndWait(tx, net(async () => ({ status: "PENDING", hash: HASH }), async () => { throw new Error("503"); }), opts);
		expect(r.status).toBe("unknown");
		expect((r as { reason: string }).reason).toMatch(/reads failed/);
		expect((r as { reason: string }).reason).toContain(HASH);
	});

	it("only a FAILED result on chain is a definite no", async () => {
		const r = await sendAndWait(tx, net(async () => ({ status: "PENDING", hash: HASH }), async () => ({ status: "FAILED" })), opts);
		expect(r.status).toBe("failed");
	});
});
