// An expired proposal still says what it was: found live, where it read "A payment this device could not read".
import { describe, expect, it } from "vitest";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { setupTeams } from "./teams";

describe("expired proposals", () => {
	it("keep their words, in the past tense, on every member's device", async () => {
		const { runners, pool } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: 2n * STROOPS_PER_XLM }, { memo: "nobody approves", expiry: "1h" });
		const before = (await runners[1]!.tick()).proposals.find((p) => p.id === id)!;
		expect(before.words).toMatch(/Add 2 XLM/);
		pool.deps.latestLedger = async () => 1000 + 60_000; // well past the hour
		for (const r of runners) {
			const p = (await r.tick()).proposals.find((x) => x.id === id)!;
			expect(p.expired).toBe(true);
			expect(p.sent).toBeUndefined();
			expect(p.words).toBe("Was to add 2 XLM from the testnet faucet.");
		}
	});
});
