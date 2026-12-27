// Payment notes and cancelling: a proposal can carry a short note for the
// members, and a proposal can be called off by its proposer (or by as many
// members as it takes to spend), after which no device signs or sends it.
import { describe, expect, it } from "vitest";
import { spendViews } from "../src/core/approval";
import { EXPIRY_CHOICES, EXPIRY_LEDGERS, STROOPS_PER_XLM } from "../src/core/proposal";
import type { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { setupTeams } from "./teams";

const XLM = STROOPS_PER_XLM;
const sessionOf = (r: unknown) => (r as { session: SetupSession }).session;

describe("payment notes", () => {
	it("every member sees the proposer's note", async () => {
		const { runners } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM }, { memo: "Starting balance for December" });
		const seen = (await runners[2]!.tick()).proposals.find((p) => p.id === id)!;
		expect(seen.memo).toBe("Starting balance for December");
		expect(seen.refused).toBeUndefined();
	});

	it("refuses a note that is too long", async () => {
		const { runners } = await setupTeams();
		await expect(runners[0]!.propose({ kind: "deposit", amount: XLM }, { memo: "x".repeat(281) })).rejects.toThrow(/note/);
	});

	it("approvers refuse a proposal whose note is not plain text", async () => {
		const { runners } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		// A tampered copy under a new id, written by seat 1 itself.
		const doc = sessionOf(runners[0]).docs.find((d) => d.path === `spend/${id}/proposal`)!;
		const bad = { ...(doc.body as object), id: "bbbbbbbbbbbb", memo: { html: "<b>" } };
		await sessionOf(runners[0]).write("spend/bbbbbbbbbbbb/proposal", bad);
		const seen = (await runners[1]!.tick()).proposals.find((p) => p.id === "bbbbbbbbbbbb")!;
		expect(seen.refused).toMatch(/note/);
	});
});

describe("cancelling a payment", () => {
	it("the proposer calls it off: nobody signs or sends it, and a new one can start", async () => {
		const { runners, settle, pool } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: 2n * XLM });
		// Enough approvals to spend are in, but nobody has signed yet.
		await runners[1]!.approve(id);
		await runners[2]!.approve(id);
		await runners[0]!.cancel(id);
		for (const r of runners) {
			const p = (await r.tick()).proposals.find((x) => x.id === id)!;
			expect(p.cancelled).toBe(true);
			expect(p.words).toBe("Was to add 2 XLM from the testnet faucet.");
		}
		await expect(runners[0]!.approve(id)).rejects.toThrow(/cancelled/);
		await settle();
		expect(pool.state.submitted).toHaveLength(0);
		// Nonces made for it are gone, and it no longer blocks a new proposal.
		for (const r of runners) expect(Object.keys(r.signer.nonces)).toHaveLength(0);
		const snap = await runners[1]!.tick();
		expect(snap.open).toBe(false);
		await expect(runners[1]!.propose({ kind: "deposit", amount: XLM })).resolves.toMatch(/^[0-9a-f]{12}$/);
	});

	it("one other member cannot call it off; as many members as it takes to spend can", async () => {
		const { runners } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[1]!.cancel(id);
		expect((await runners[2]!.tick()).proposals.find((x) => x.id === id)!.cancelled).toBeFalsy();
		await runners[2]!.cancel(id);
		expect((await runners[0]!.tick()).proposals.find((x) => x.id === id)!.cancelled).toBe(true);
	});

	it("a sent payment cannot be called off", async () => {
		const { runners, carry } = await setupTeams();
		const id = await carry(1, { kind: "deposit", amount: XLM }, [1, 2]);
		await expect(runners[0]!.cancel(id)).rejects.toThrow(/already sent/);
	});

	it("a send with no clear answer cannot be called off, and a cancel never hides that it landed", async () => {
		const { runners, settle, pool } = await setupTeams();
		const real = pool.deps.submit;
		// The pool applies it, but the answer is lost on the way back.
		pool.deps.submit = async (c, proof) => {
			await real(c, proof);
			return { status: "unknown", reason: "timeout" };
		};
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await settle();
		expect(pool.state.submitted).toHaveLength(1);
		for (const r of runners) await expect(r.cancel(id)).rejects.toThrow(/tried to send/);
		// Cancel documents written anyway (a hostile or racing device): the payment still shows as carried out.
		await sessionOf(runners[1]).write(`spend/${id}/cancel/2`, { at: 0 });
		await sessionOf(runners[2]).write(`spend/${id}/cancel/3`, { at: 0 });
		for (const r of runners) {
			const p = (await r.tick()).proposals.find((x) => x.id === id)!;
			expect(p.cancelled).toBeFalsy();
			expect(p.sent).toBeTruthy();
		}
	});

	it("a cancel that arrives while the proof is being made stops the send", async () => {
		const { runners, settle, pool } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		const real = pool.deps.prove;
		let checkedInside = false;
		pool.deps.prove = async (c, sig) => {
			// The sender is busy: it cannot call it off itself; the other two can.
			await expect(runners[0]!.cancel(id)).rejects.toThrow(/sending/);
			await runners[1]!.cancel(id);
			await runners[2]!.cancel(id);
			checkedInside = true;
			return real(c, sig);
		};
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await settle();
		expect(checkedInside).toBe(true);
		expect(pool.state.submitted).toHaveLength(0);
		for (const r of runners) expect((await r.tick()).proposals.find((x) => x.id === id)!.cancelled).toBe(true);
	});

	it("a send that may not have landed keeps the payment open until it expires, then it is called off", async () => {
		const { runners, settle, pool } = await setupTeams();
		pool.deps.submit = async () => ({ status: "unknown", reason: "timeout" }); // nothing applied
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await settle();
		// The attempt was recorded on the relay before the submit.
		expect(sessionOf(runners[2]).docs.some((d) => d.path.startsWith(`spend/${id}/attempt/1/`))).toBe(true);
		await sessionOf(runners[1]).write(`spend/${id}/cancel/2`, { at: 0 });
		await sessionOf(runners[2]).write(`spend/${id}/cancel/3`, { at: 0 });
		const snap = await runners[2]!.tick();
		const p = snap.proposals.find((x) => x.id === id)!;
		expect(p.cancelled).toBeFalsy();
		expect(p.sent).toBeFalsy();
		expect(snap.open).toBe(true);
		await expect(runners[2]!.propose({ kind: "deposit", amount: XLM })).rejects.toThrow(/still open/);
		// Past its expiry the pool refuses it for good: now it is called off.
		pool.deps.latestLedger = async () => 1000 + EXPIRY_LEDGERS + 10;
		for (const r of runners) expect((await r.tick()).proposals.find((x) => x.id === id)!.cancelled).toBe(true);
	});

	it("a submit that throws counts as no clear answer: the payment cannot be called off", async () => {
		const { runners, settle, pool } = await setupTeams();
		pool.deps.submit = async () => {
			throw new Error("socket closed");
		};
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await settle();
		await expect(runners[0]!.cancel(id)).rejects.toThrow(/tried to send/);
		expect((await runners[0]!.tick()).proposals.find((x) => x.id === id)!.note).toMatch(/No clear answer/);
	});

	it("an attempt counts from any member, including a stand-in who did not approve", () => {
		const id = "aaaaaaaaaaaa";
		const docs = [
			{ path: `spend/${id}/proposal`, by: 1, body: { id, kind: "deposit", amount: "1", expiry: 9 } },
			{ path: `spend/${id}/attempt/3/0123456789abcdef`, by: 3, body: { at: 1 } },
		];
		expect(spendViews(docs as never, 2)[0]!.attemptBy).toEqual([3]);
	});

	it("a tab that is not signing never writes signer state for a called-off payment", async () => {
		const { runners, pool } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[1]!.approve(id);
		const stale = { ...runners[1]!.signer };
		expect(Object.keys(stale.nonces)).toContain(id);
		await runners[0]!.cancel(id);
		let writes = 0;
		const viewer = new WalletRunner(sessionOf(runners[1]), stale, () => void writes++, pool.deps, false);
		expect((await viewer.tick()).proposals.find((x) => x.id === id)!.cancelled).toBe(true);
		expect(writes).toBe(0);
	});

	it("propose again makes a fresh proposal with the same payment and note", async () => {
		const { runners } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: 3n * XLM }, { memo: "Retry me" });
		await runners[0]!.cancel(id);
		const again = await runners[1]!.proposeAgain(id);
		expect(again).not.toBe(id);
		const p = (await runners[2]!.tick()).proposals.find((x) => x.id === again)!;
		expect(p.words).toBe("Add 3 XLM from the testnet faucet to the wallet.");
		expect(p.memo).toBe("Retry me");
	});
});

describe("how long a payment stays open", () => {
	it("is 6 hours unless the proposer picks 1 or 24, and nothing else", async () => {
		const { runners } = await setupTeams();
		const ledger = (await runners[0]!.tick()).ledger;
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		const p = (await runners[1]!.tick()).proposals.find((x) => x.id === id)!;
		expect(p.expiry! - ledger).toBeGreaterThanOrEqual(EXPIRY_CHOICES["6h"]);
		expect(p.expiry! - ledger).toBeLessThan(EXPIRY_CHOICES["6h"] + 20);
		await runners[0]!.cancel(id);
		const short = await runners[0]!.propose({ kind: "deposit", amount: XLM }, { expiry: "1h" });
		expect((await runners[1]!.tick()).proposals.find((x) => x.id === short)!.expiry! - ledger).toBeLessThan(EXPIRY_CHOICES["1h"] + 20);
		await runners[0]!.cancel(short);
		await expect(runners[0]!.propose({ kind: "deposit", amount: XLM }, { expiry: "48h" as never })).rejects.toThrow(/1, 6 or 24 hours/);
		expect(EXPIRY_CHOICES["24h"]).toBe(EXPIRY_LEDGERS);
	});
});
