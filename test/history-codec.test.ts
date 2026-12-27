import { describe, expect, it } from "vitest";
import { type PoolHistory, emptyHistory } from "../src/core/history";
import { extendHistory, historyFromJson, historyToJson } from "../src/core/historyCodec";
import { BOX_BYTES } from "../src/core/noteBox";

const rec = (index: number, commitment: bigint) => ({ index, commitment, encryptedOutput: new Uint8Array([index, 1, 2]), ledger: 100 + index });
const hist = (n: number, nullifiers: bigint[] = []): PoolHistory => ({ ...emptyHistory(5), commitments: Array.from({ length: n }, (_, i) => rec(i, BigInt(1000 + i))), nullifiers, lastLedger: 100 + n });

describe("history copies", () => {
	it("round-trips through JSON", () => {
		const h = { ...hist(4, [7n, 2n ** 250n]), cursor: "c1" };
		expect(historyFromJson(JSON.parse(JSON.stringify(historyToJson(h))))).toEqual(h);
		expect(historyToJson(h, 2).commitments.map((c) => c.index)).toEqual([2, 3]);
	});

	it("extends with a later part, ignores what it already has, adds new nullifiers once", () => {
		const more = { ...hist(6, [1n, 9n]), commitments: hist(6).commitments.slice(2) };
		const out = extendHistory(hist(4, [1n]), more);
		expect(out.commitments.map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(out.nullifiers).toEqual([1n, 9n]);
		expect(out.lastLedger).toBe(106);
	});

	it("refuses a part that disagrees or leaves a gap", () => {
		const changed = { ...hist(4), commitments: [rec(2, 1n)] };
		expect(() => extendHistory(hist(4), changed)).toThrow(/disagrees at commitment 2/);
		const gap = { ...hist(8), commitments: hist(8).commitments.slice(5) };
		expect(() => extendHistory(hist(4), gap)).toThrow(/gap at commitment 4/);
	});

	it("refuses malformed numbers and oversized boxes", () => {
		const j = historyToJson(hist(2));
		expect(() => historyFromJson({ ...j, nullifiers: ["zz"] })).toThrow(/bad hex/);
		// Larger than one transaction's events can carry (16,384 bytes on testnet): never real.
		expect(() => historyFromJson({ ...j, commitments: [{ ...j.commitments[0]!, encryptedOutput: "ab".repeat(16_385) }] })).toThrow(/encrypted output/);
	});

	it("keeps today's post-quantum note boxes, and odd-sized ones anyone could post to the pool", () => {
		for (const size of [BOX_BYTES, 1, 16_384]) {
			const h = { ...hist(2), commitments: hist(2).commitments.map((c) => ({ ...c, encryptedOutput: new Uint8Array(size).fill(7) })) };
			expect(historyFromJson(JSON.parse(JSON.stringify(historyToJson(h))))).toEqual(h);
		}
	});
});
