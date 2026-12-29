// Changing members: a new wallet with the new member list, then the old one moves its
// money there. Each step spends the two largest notes whole, so nothing is left behind.
import { describe, expect, it } from "vitest";
import { MAX_BATCH } from "../src/core/batch";
import { movePlan } from "../src/core/move";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { WalletRunner } from "../src/core/walletRunner";
import { setupTeams } from "./teams";

const XLM = STROOPS_PER_XLM;

describe("moving a wallet's money", () => {
	it("pairs notes largest first, skips empty ones, and moves at most 10 notes at once", () => {
		expect(movePlan([5n, 0n, 1n, 7n, 3n])).toEqual({ steps: [12n, 4n], left: 0 });
		expect(movePlan([2n])).toEqual({ steps: [2n], left: 0 });
		expect(movePlan([0n])).toEqual({ steps: [], left: 0 });
		const many = movePlan(Array.from({ length: 13 }, (_, i) => BigInt(i + 1)));
		expect([many.steps.length, many.left]).toEqual([MAX_BATCH, 3]);
		expect(many.steps[0]).toBe(25n);
	});

	it("can be proposed from a page that has only just opened (nothing read yet)", async () => {
		const { runners, otherRunner, carry, team, pool } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 2n * XLM }, [1, 2]);
		const to = (await otherRunner.tick()).address;
		const own = (await runners[0]!.tick()).address;
		const fresh = () => new WalletRunner(team[0]!, { nonces: {} }, () => {}, pool.deps, true);
		await expect(fresh().planMove(own)).rejects.toThrow(/own address/);
		const r = await fresh().planMove(to);
		expect(r.kind).toBe("payment");
	}, 600_000);

	it("a wallet with one or two notes moves in one payment, and ends empty", async () => {
		const { runners, otherRunner, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 3n * XLM }, [1, 2]);
		await carry(1, { kind: "deposit", amount: 2n * XLM }, [1, 2]);
		const to = (await otherRunner.tick()).address;
		const r = await runners[0]!.planMove(to);
		expect(r.kind).toBe("payment");
		await runners[0]!.approve(r.id);
		await runners[1]!.approve(r.id);
		for (let i = 0; i < 8; i++) {
			for (const x of runners) await x.tick();
			await new Promise((res) => setTimeout(res, 300));
			if ((await runners[0]!.tick()).balance === 0n) break;
		}
		const st = (await runners[0]!.tick()).proposals.find((p) => p.id === r.id);
		if (process.env.MOVE_DEBUG) console.log("move status", JSON.stringify(st));
		expect((await runners[2]!.tick()).balance).toBe(0n);
		expect((await otherRunner.tick()).balance).toBe(5n * XLM);
	}, 600_000);
});
