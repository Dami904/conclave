// Payment drafts: only well-formed drafts are read back.
import { describe, expect, it } from "vitest";
import { parseDraft } from "../web/lib/drafts";

describe("payment drafts", () => {
	it("reads back a draft and nothing else", () => {
		const d = { kind: "pay", to: "conclave2.x", amount: "2.5", memo: "rent" };
		expect(parseDraft(d)).toEqual(d);
		expect(parseDraft({ ...d, kind: "steal" })).toBeUndefined();
		expect(parseDraft({ ...d, amount: 5 })).toBeUndefined();
		expect(parseDraft({ ...d, memo: "x".repeat(401) })).toBeUndefined();
		// A post-quantum receive address is ~2,200 characters (USDC ones a little more): a pay draft must keep it.
		const pqTo = `conclave2.usdc.${"a".repeat(64)}.${"B".repeat(2134)}`;
		expect(parseDraft({ ...d, kind: "pay", to: pqTo })?.to).toBe(pqTo);
		expect(parseDraft({ ...d, to: "x".repeat(4001) })).toBeUndefined();
		expect(parseDraft(null)).toBeUndefined();
		expect(parseDraft({ ...d, extra: "<script>" })).toEqual(d);
	});
});
