// Rebuilding the pool's history from events: order, duplicates and gaps.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { applyEvents, emptyHistory } from "../src/core/history";

const u256 = (n: bigint) => nativeToScVal(n, { type: "u256" });
const commitmentEvent = (commitment: bigint, index: number, ledger = 10) => ({
	topic: [xdr.ScVal.scvSymbol("new_commitment_event"), u256(commitment)],
	value: nativeToScVal({ encrypted_output: Buffer.from([index]), index }, { type: { encrypted_output: ["symbol", "bytes"], index: ["symbol", "u32"] } }),
	ledger,
});
const nullifierEvent = (n: bigint) => ({ topic: [xdr.ScVal.scvSymbol("new_nullifier_event"), u256(n)], value: xdr.ScVal.scvVoid(), ledger: 11 });

describe("pool history", () => {
	it("collects commitments in index order and spent nullifiers", () => {
		const h = applyEvents(emptyHistory(1), [commitmentEvent(7n, 0), commitmentEvent(8n, 1), nullifierEvent(99n)]);
		expect(h.commitments.map((c) => c.commitment)).toEqual([7n, 8n]);
		expect(h.commitments[1]!.encryptedOutput).toEqual(new Uint8Array([1]));
		expect(h.nullifiers).toEqual([99n]);
		expect(h.lastLedger).toBe(11);
	});

	it("ignores an event it has already seen (overlapping pages)", () => {
		const h = applyEvents(emptyHistory(1), [commitmentEvent(7n, 0), commitmentEvent(7n, 0), nullifierEvent(1n), nullifierEvent(1n)]);
		expect(h.commitments).toHaveLength(1);
		expect(h.nullifiers).toHaveLength(1);
	});

	it("refuses a gap instead of building a wrong tree", () => {
		expect(() => applyEvents(emptyHistory(1), [commitmentEvent(7n, 0), commitmentEvent(9n, 2)])).toThrow("gap");
	});
});
