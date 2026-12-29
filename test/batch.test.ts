// Batch payments: the team approves a list of up to five payments once; the planner's
// device then proposes each as its own payment, one after another, and members who
// approved the batch approve each step only if it matches the list exactly.
import { Keypair } from "@stellar/stellar-sdk";
import { receiveAddress } from "./support";
import { describe, expect, it } from "vitest";
import { MAX_BATCH, batchViews, checkPlan } from "../src/core/batch";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { formatReceiveAddress, parseReceiveAddress } from "../src/core/noteBox";
import type { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { setupTeams } from "./teams";

const XLM = STROOPS_PER_XLM;
const sessionOf = (r: unknown) => (r as { session: SetupSession }).session;

/** Ticks every device until `until` holds (or `passes` run out); sends finish in the background. */
async function run(runners: { tick(): Promise<unknown> }[], passes = 12, until?: () => Promise<boolean>) {
	for (let i = 0; i < passes; i++) {
		for (const r of runners) await r.tick();
		if (until && (await until())) return;
		await new Promise((res) => setTimeout(res, 400));
	}
}

describe("batch payments", () => {
	it("a plan has 2 to 5 well-formed payments", () => {
		const g = Keypair.random().publicKey();
		const one = { kind: "withdraw" as const, to: g, amount: "10" };
		expect(() => checkPlan({ items: [one] })).toThrow(/2 to 5/);
		expect(() => checkPlan({ items: Array(MAX_BATCH + 1).fill(one) })).toThrow(/2 to 5/);
		expect(() => checkPlan({ items: [one, { ...one, amount: "0" }] })).toThrow(/more than zero/);
		expect(() => checkPlan({ items: [one, { ...one, to: "nope" }] })).toThrow(/Stellar account/);
		expect(checkPlan({ items: [one, { ...one, memo: "rent" }] }).items).toHaveLength(2);
		// A plan from a wallet of one asset may not pay an address for the other (each step would fail until it expired).
		const usdc = formatReceiveAddress({ ...parseReceiveAddress(receiveAddress(1)), asset: "USDC" });
		const payUsdc = { kind: "pay" as const, to: usdc, amount: "5" };
		expect(() => checkPlan({ items: [one, payUsdc] }, "XLM")).toThrow(/payment 2: this address receives USDC; this wallet holds XLM/);
		expect(checkPlan({ items: [payUsdc, { ...payUsdc, amount: "6" }] }, "USDC").items).toHaveLength(2);
		// A pay address is kept in its one canonical form, so the step built from it matches it.
		const addr = receiveAddress(1);
		expect(checkPlan({ items: [one, { kind: "pay", to: `  ${addr}\n`, amount: "5" }] }).items[1]!.to).toBe(addr);
		expect(checkPlan({ items: [{ ...one, to: ` ${g} ` }, one] }).items[0]!.to).toBe(g);
	});

	it("approved once, every step goes out in order, and the batch ends done", async () => {
		const { runners, otherRunner, carry, pool } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const to = (await otherRunner.tick()).address;
		const g = Keypair.random().publicKey();
		const bid = await runners[0]!.planBatch([
			{ kind: "pay", to, amount: XLM.toString(), memo: "first" },
			{ kind: "withdraw", to: g, amount: (2n * XLM).toString() },
		]);
		await runners[1]!.approveBatch(bid);
		await run(runners, 60, async () => {
			const s = (await runners[0]!.tick()).batches.find((x) => x.id === bid)!;
			if (process.env.BATCH_DEBUG) console.log("pass", s.stepsSent, s.current, s.note);
			return s.done;
		});
		const b = (await runners[2]!.tick()).batches.find((x) => x.id === bid)!;
		expect([b.stepsSent, b.items.length, b.done]).toEqual([2, 2, true]);
		expect(pool.state.submitted).toHaveLength(3);
		parseReceiveAddress(to); // the plan kept the address as given
	}, 600_000);

	it("a step that differs from the plan, or comes from another member, is not approved by itself", async () => {
		const { runners, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		const bid = await runners[0]!.planBatch([
			{ kind: "withdraw", to: g, amount: XLM.toString() },
			{ kind: "withdraw", to: g, amount: XLM.toString() },
		]);
		await runners[1]!.approveBatch(bid);
		// Seat 3 (who never approved the batch) makes a valid 1 XLM payment, then copies it as "step 0":
		// once with a different note (not the plan), once exactly as the plan says (not the planner).
		const id = await runners[2]!.propose({ kind: "withdraw", amount: XLM, to: g });
		const doc = sessionOf(runners[2]).docs.find((d) => d.path === `spend/${id}/proposal`)!;
		await sessionOf(runners[2]).write("spend/cccccccccccc/proposal", { ...(doc.body as object), id: "cccccccccccc", memo: "not the plan", batch: { id: bid, step: 0 } });
		// The planner's own device, tampered with: step 0 with a note the team never approved.
		await sessionOf(runners[0]).write("spend/eeeeeeeeeeee/proposal", { ...(doc.body as object), id: "eeeeeeeeeeee", memo: "not the plan", batch: { id: bid, step: 0 } });
		await sessionOf(runners[2]).write("spend/dddddddddddd/proposal", { ...(doc.body as object), id: "dddddddddddd", batch: { id: bid, step: 0 } });
		for (const r of runners) await r.tick();
		const snap = await runners[1]!.tick();
		expect(snap.proposals.find((p) => p.id === "cccccccccccc")!.iApproved).toBe(false);
		expect(snap.proposals.find((p) => p.id === "dddddddddddd")!.iApproved).toBe(false);
		expect(snap.proposals.find((p) => p.id === "eeeeeeeeeeee")!.iApproved).toBe(false);
	});

	it("called off by its planner, no further step starts", async () => {
		const { runners, carry, pool } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		const bid = await runners[0]!.planBatch([
			{ kind: "withdraw", to: g, amount: XLM.toString() },
			{ kind: "withdraw", to: g, amount: XLM.toString() },
		]);
		// Planning the same list again while it runs is refused (a retry must not pay twice).
		await expect(
			runners[0]!.planBatch([
				{ kind: "withdraw", to: g, amount: XLM.toString() },
				{ kind: "withdraw", to: g, amount: XLM.toString() },
			]),
		).rejects.toThrow(/already planned/);
		await runners[0]!.cancelBatch(bid);
		await runners[1]!.approveBatch(bid).catch(() => undefined);
		await run(runners, 4);
		const b = (await runners[1]!.tick()).batches.find((x) => x.id === bid)!;
		expect([b.cancelled, b.stepsSent]).toEqual([true, 0]);
		expect(pool.state.submitted).toHaveLength(1);
	});

	it("a step that landed but was never recorded is never paid again after it expires", async () => {
		const { runners, carry, pool } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		const bid = await runners[0]!.planBatch([
			{ kind: "withdraw", to: g, amount: XLM.toString() },
			{ kind: "withdraw", to: g, amount: (2n * XLM).toString() },
		]);
		await runners[1]!.approveBatch(bid);
		// Step 0 goes out, but no device manages to record it as sent (the sender's tab closes).
		const writes = runners.map((r) => sessionOf(r).write.bind(sessionOf(r)));
		runners.forEach((r, k) => {
			sessionOf(r).write = (async (path: string, body: unknown) => {
				if (/\/sent\//.test(path)) throw new Error("tab closed");
				return writes[k]!(path, body as never);
			}) as never;
		});
		const tick = (rs: typeof runners) => Promise.all(rs.map((r) => r.tick().catch(() => undefined)));
		for (let i = 0; i < 30 && pool.state.submitted.length < 2; i++) {
			await tick(runners);
			await new Promise((res) => setTimeout(res, 300));
		}
		expect(pool.state.submitted).toHaveLength(2);
		runners.forEach((r, k) => {
			sessionOf(r).write = writes[k] as never;
		});
		// The planner comes back in a fresh tab (it remembers nothing), after step 0 expired.
		const planner = new WalletRunner(sessionOf(runners[0]), runners[0]!.signer, () => {}, pool.deps, true);
		const all = [planner, runners[1]!, runners[2]!];
		pool.deps.latestLedger = async () => 1000 + 20_000;
		pool.serve((h) => ({ ...h, lastLedger: 1000 + 20_000 }));
		await run(all, 30, async () => ((await planner.tick()).batches.find((x) => x.id === bid)?.done ?? false) || pool.state.submitted.length > 3);
		const paidFirst = pool.state.submitted.filter((x) => x.extAmount === -XLM);
		expect(paidFirst).toHaveLength(1);
	}, 900_000);

	it("cancels with the planner, or with as many members as it takes to spend; one other member is not enough", () => {
		const g = Keypair.random().publicKey();
		const plan = { path: "batch/aaaaaaaaaaaa/plan", by: 1, body: { items: [{ kind: "withdraw", to: g, amount: "1" }, { kind: "withdraw", to: g, amount: "2" }], expiry: 9 } };
		const cancel = (seat: number) => ({ path: `batch/aaaaaaaaaaaa/cancel/${seat}/0123456789abcdef`, by: seat, body: {} });
		expect(batchViews([plan, cancel(2)], 2)[0]!.cancelled).toBe(false);
		expect(batchViews([plan, cancel(2), cancel(3)], 2)[0]!.cancelled).toBe(true);
		expect(batchViews([plan, cancel(1)], 2)[0]!.cancelled).toBe(true);
		// A cancel in someone else's name counts for nothing.
		expect(batchViews([plan, { ...cancel(1), by: 2 }], 2)[0]!.cancelled).toBe(false);
	});

	it("does not start before enough members approve it, nor after it expires", async () => {
		const { runners, carry, pool } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		const items = [
			{ kind: "withdraw" as const, to: g, amount: XLM.toString() },
			{ kind: "withdraw" as const, to: g, amount: XLM.toString() },
		];
		const steps = () => sessionOf(runners[0]).docs.filter((d) => d.path.endsWith("/proposal") && (d.body as { batch?: unknown }).batch);
		const bid = await runners[0]!.planBatch(items);
		await run(runners, 3);
		expect(steps()).toHaveLength(0); // only the planner approved
		pool.deps.latestLedger = async () => 1000 + 60_000; // past the batch's 3 days
		await runners[1]!.approveBatch(bid).catch(() => undefined);
		await run(runners, 3);
		expect(steps()).toHaveLength(0);
		expect((await runners[0]!.tick()).batches.find((x) => x.id === bid)!.expired).toBe(true);
	});

	it("approves neither a later step early nor a second proposal for the same step", async () => {
		const { runners, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		const bid = await runners[0]!.planBatch([
			{ kind: "withdraw", to: g, amount: XLM.toString() },
			{ kind: "withdraw", to: g, amount: XLM.toString() },
		]);
		// Before the batch has its approvals (so the planner has not started it), the planner's device
		// writes: step 1, then step 0 twice. All valid payments.
		const id = await runners[0]!.propose({ kind: "withdraw", amount: XLM, to: g });
		const body = sessionOf(runners[0]).docs.find((d) => d.path === `spend/${id}/proposal`)!.body as object;
		const write = (pid: string, step: number) => sessionOf(runners[0]).write(`spend/${pid}/proposal`, { ...body, id: pid, batch: { id: bid, step } });
		await write("111111111111", 1);
		await write("222222222222", 0);
		await write("333333333333", 0);
		await runners[1]!.approveBatch(bid);
		await runners[1]!.tick();
		const snap = await runners[1]!.tick();
		if (process.env.BATCH_DEBUG) console.log("BATCH", JSON.stringify(snap.batches), JSON.stringify(snap.proposals.map((p) => [p.id, p.refused, p.note])));
		const approved = (pid: string) => snap.proposals.find((p) => p.id === pid)!.iApproved;
		expect([approved("111111111111"), approved("222222222222"), approved("333333333333")]).toEqual([false, true, false]);
	});

	it("an approved batch held up by another open payment says so, on every member's device", async () => {
		const { runners, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		await runners[1]!.propose({ kind: "withdraw", amount: XLM, to: g }); // open, nobody else approves
		const bid = await runners[0]!.planBatch([
			{ kind: "withdraw", to: g, amount: XLM.toString() },
			{ kind: "withdraw", to: g, amount: XLM.toString() },
		]);
		await runners[1]!.approveBatch(bid);
		await run(runners, 2);
		for (const r of runners) {
			const b = (await r.tick()).batches.find((x) => x.id === bid)!;
			expect(b.stepsSent).toBe(0);
			expect(b.note).toMatch(/another payment is open: step 1 starts once it is sent, called off or expires/i);
			expect(b.held).toBe(true);
		}
	});

	it("once the planner starts a step, no other payment can be proposed beside it", async () => {
		const { runners, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const g = Keypair.random().publicKey();
		const bid = await runners[0]!.planBatch([
			{ kind: "withdraw", to: g, amount: XLM.toString() },
			{ kind: "withdraw", to: g, amount: XLM.toString() },
		]);
		await runners[1]!.approveBatch(bid);
		expect((await runners[0]!.tick()).open).toBe(true); // the pass that starts step 0 says so
		await expect(runners[0]!.propose({ kind: "withdraw", amount: XLM, to: g })).rejects.toThrow(/still open/);
	});
});
