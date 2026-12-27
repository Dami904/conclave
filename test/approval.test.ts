// Propose -> check -> approve -> sign -> combine, at full circuit size, with a
// simulated pool history. Done when the combined signature makes a circuit
// input the real spending circuit (levels 20) accepts, and every refusal holds.
import { beforeAll, describe, expect, it } from "vitest";
import { type SignerState, aggregate, approve, roundKey, signIfChosen, spendViews, staleRounds } from "../src/core/approval";
import { type PoolHistory, emptyHistory } from "../src/core/history";
import { formatReceiveAddress, openNote, viewEncryptionKey } from "../src/core/noteBox";
import { type CheckedProposal, type Proposal, type ProposalContext, STROOPS_PER_XLM, buildProposal, checkProposal } from "../src/core/proposal";
import type { Doc } from "../src/core/setup";
import { withSignature } from "../src/core/spend";
import { scanWallet, teamAddress } from "../src/core/wallet";
import { type Calc, circuitHasher, loadCalc, makeTeam } from "./support";

const XLM = STROOPS_PER_XLM;
const POOL = "CABZ6B6NGZUCV5QD42X6CAHAJNMN6DCPB65XTXZJRNI4XJZP4I2Q4J6X";
const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const RELAYER = "GAZGXJTOXD7TFVQTLP2BKXH5V2FBYWAPA2GMPZWD7KH4RR3NVU2NOXXV";
const LEDGER = 1000;

let hasher: Awaited<ReturnType<typeof circuitHasher>>;
let circuit: Calc;
// Seat-derived identifiers, exactly as wallet setup makes them.
const team = makeTeam(["conclave/v1/seat/1", "conclave/v1/seat/2", "conclave/v1/seat/3"]);
const other = makeTeam(["dave", "erin", "frank"]);

const ctx = async (h: PoolHistory, t = team): Promise<ProposalContext> => ({
	hasher, team: t, wallet: await scanWallet(hasher, t, h), pool: POOL, token: TOKEN, relayer: RELAYER,
});

/** What the pool does with an accepted spend: two new leaves with their boxes, two spent nullifiers. */
function applyToPool(h: PoolHistory, c: CheckedProposal): PoolHistory {
	const n = h.commitments.length;
	return {
		...h,
		commitments: [
			...h.commitments,
			{ index: n, commitment: c.spend.public.outputCommitment[0]!, encryptedOutput: c.ext.encryptedOutput0, ledger: LEDGER },
			{ index: n + 1, commitment: c.spend.public.outputCommitment[1]!, encryptedOutput: c.ext.encryptedOutput1, ledger: LEDGER },
		],
		nullifiers: [...h.nullifiers, ...c.spend.public.inputNullifier],
	};
}

/** Runs approvals for `seats` (in that order) through relay-shaped documents; returns the signature. */
async function approveWith(p: Proposal, h: PoolHistory, seats: number[], threshold = 2) {
	const docs: Doc[] = [{ path: `spend/${p.id}/proposal`, by: 1, body: p }];
	const states: Record<number, SignerState> = {};
	const checked: Record<number, CheckedProposal> = {};
	for (const s of seats) {
		checked[s] = await checkProposal(await ctx(h), p, LEDGER); // each device rebuilds on its own
		const r = approve({ nonces: {} }, team.keys[s - 1]!, spendViews(docs)[0]!, s);
		states[s] = r.state;
		docs.push({ ...r.write, by: s });
	}
	for (const s of seats) {
		const r = signIfChosen(states[s]!, team.keys[s - 1]!, spendViews(docs)[0]!, s, threshold, checked[s]!.spend.message);
		states[s] = r.state;
		if (r.write) docs.push({ ...r.write, by: s });
	}
	const view = spendViews(docs)[0]!;
	return { sig: aggregate(team.keys[0]!, view, threshold, checked[seats[0]!]!.spend.message), checked: checked[seats[0]!]!, states, docs };
}

describe("propose, check, approve, send", () => {
	beforeAll(async () => {
		[hasher, circuit] = await Promise.all([circuitHasher(), loadCalc("group_tx_2_2")]);
	});

	it("adds money, sees the balance, then pays privately with two approvals", async () => {
		let h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: 10n * XLM }, LEDGER);
		const d = await approveWith(dep, h, [1, 2]);
		await expect(circuit.calculateWitness(withSignature(d.checked.spend, d.sig!), true)).resolves.toBeDefined();
		h = applyToPool(h, d.checked);
		expect((await scanWallet(hasher, team, h)).balance).toBe(10n * XLM);

		const to = await teamAddress(hasher, other);
		const pay = buildProposal(await ctx(h), { kind: "pay", amount: 4n * XLM, to }, LEDGER);
		const r = await approveWith(pay, h, [3, 2]);
		expect(r.checked.words).toMatch(/^Pay 4 XLM privately to conclave2\..*6 XLM stays in the wallet\.$/);
		await expect(circuit.calculateWitness(withSignature(r.checked.spend, r.sig!), true)).resolves.toBeDefined();
		h = applyToPool(h, r.checked);

		expect((await scanWallet(hasher, team, h)).balance).toBe(6n * XLM);
		expect((await scanWallet(hasher, other, h)).balance).toBe(4n * XLM);
		// Nonces are gone after signing.
		expect(Object.keys(r.states[3]!.nonces)).toHaveLength(0);
	});

	it("every approver refuses to pay an address that is for another asset (its note would land in the wrong pool)", async () => {
		let h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: 10n * XLM }, LEDGER);
		h = applyToPool(h, (await approveWith(dep, h, [1, 2])).checked);
		const usdcAddress = { ...(await teamAddress(hasher, other)), asset: "USDC" as const };
		const xlmCtx = await ctx(h);
		expect(() => buildProposal(xlmCtx, { kind: "pay", amount: XLM, to: usdcAddress }, LEDGER)).toThrow(/receives USDC.*holds XLM/);
		// Built by a device that skipped the check: the others still refuse it.
		const forged = buildProposal({ ...(await ctx(h)), asset: "USDC" }, { kind: "pay", amount: XLM, to: usdcAddress }, LEDGER);
		await expect(checkProposal(await ctx(h), forged, LEDGER)).rejects.toThrow(/receives USDC.*holds XLM/);
		// A USDC wallet pays a USDC address, and its words say USDC.
		const ok = await checkProposal({ ...(await ctx(h)), asset: "USDC" }, forged, LEDGER);
		expect(ok.words).toMatch(/^Pay 1 USDC privately to conclave2\.usdc\./);
	});

	it("a third approver is not in the signing set and its nonces are deleted unused", async () => {
		const h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: XLM }, LEDGER);
		const r = await approveWith(dep, h, [2, 1, 3]);
		expect(r.sig).toBeDefined();
		expect(Object.keys(r.states[3]!.nonces)).toHaveLength(0);
		expect(r.docs.some((d) => /\/share\/3(\/[0-9a-f]{16})?$/.test(d.path))).toBe(false);
		expect(r.docs.some((d) => /\/share\/1\/[0-9a-f]{16}$/.test(d.path))).toBe(true); // the pattern does match real shares
	});

	it("one approval alone signs nothing", async () => {
		const h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: XLM }, LEDGER);
		const r = await approveWith(dep, h, [1]);
		expect(r.sig).toBeUndefined();
	});

	describe("approvers refuse a proposal that does not add up", async () => {
		const funded = async () => {
			const h = emptyHistory(0);
			const dep = buildProposal(await ctx(h), { kind: "deposit", amount: 10n * XLM }, LEDGER);
			return applyToPool(h, (await approveWith(dep, h, [1, 2])).checked);
		};
		const tamper = async (change: (p: Proposal) => void, reason: RegExp) => {
			const h = await funded();
			const p = buildProposal(await ctx(h), { kind: "pay", amount: 4n * XLM, to: await teamAddress(hasher, other) }, LEDGER);
			change(p);
			await expect(checkProposal(await ctx(h), p, LEDGER)).rejects.toThrow(reason);
		};
		it("change that does not come back", () => tamper((p) => { p.outputs[1].amount = "0"; }, /change does not come back/));
		it("an amount that differs from the payment output", () => tamper((p) => { p.amount = String(3n * XLM); }, /does not match the amount/));
		it("a note the wallet does not own", () => tamper((p) => { p.inputs[0].index = 1; }, /not one of this wallet's notes/));
		it("a note with the wrong blinding", () => tamper((p) => { p.inputs[0].blinding = "7"; }, /does not match the note/));
		it("the same note twice", () => tamper((p) => { p.inputs[1] = { ...p.inputs[0] }; }, /used twice/));
		it("an expired proposal", () => tamper((p) => { p.expiry = LEDGER - 1; }, /expired/));
		it("a proposal open for more than a day", () => tamper((p) => { p.expiry = LEDGER + 100_000; }, /longer than 24 hours/));
		it("paying the wallet itself", async () => {
			const h = await funded();
			const self = await teamAddress(hasher, team);
			const p = buildProposal(await ctx(h), { kind: "pay", amount: XLM, to: self }, LEDGER);
			await expect(checkProposal(await ctx(h), p, LEDGER)).rejects.toThrow(/pays the wallet itself/);
		});
	});

	it("a swapped recipient changes the message, so earlier approvals cannot be reused", async () => {
		let h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: 10n * XLM }, LEDGER);
		h = applyToPool(h, (await approveWith(dep, h, [1, 2])).checked);
		const p = buildProposal(await ctx(h), { kind: "pay", amount: 4n * XLM, to: await teamAddress(hasher, other) }, LEDGER);
		const honest = await checkProposal(await ctx(h), p, LEDGER);
		const mallory = makeTeam(["m1", "m2", "m3"]);
		const swapped = { ...p, to: formatReceiveAddress(await teamAddress(hasher, mallory)) };
		const changed = await checkProposal(await ctx(h), swapped, LEDGER);
		expect(changed.spend.message).not.toBe(honest.spend.message);
		expect(changed.words).not.toBe(honest.words);
	});

	it("a broken signature piece names its seat and nothing is combined", async () => {
		const h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: XLM }, LEDGER);
		const r = await approveWith(dep, h, [1, 2]);
		const bad = r.docs.map((d) => (/\/share\/2(\/[0-9a-f]{16})?$/.test(d.path) ? { ...d, body: { ...(d.body as object), z: "12345" } } : d));
		expect(() => aggregate(team.keys[0]!, spendViews(bad)[0]!, 2, r.checked.spend.message)).toThrow(/seat 2 is broken/);
	});

	it("only the recipient team can open the payment's note", async () => {
		let h = emptyHistory(0);
		const dep = buildProposal(await ctx(h), { kind: "deposit", amount: 10n * XLM }, LEDGER);
		h = applyToPool(h, (await approveWith(dep, h, [1, 2])).checked);
		const to = await teamAddress(hasher, other);
		const pay = await checkProposal(await ctx(h), buildProposal(await ctx(h), { kind: "pay", amount: 4n * XLM, to }, LEDGER), LEDGER);
		expect(openNote(viewEncryptionKey(other.viewKey), to.owner, pay.ext.encryptedOutput0)?.amount).toBe(4n * XLM);
		expect(openNote(viewEncryptionKey(team.viewKey), to.owner, pay.ext.encryptedOutput0)).toBeUndefined();
	});
});

describe("stand-in rounds", () => {
	beforeAll(async () => {
		hasher ??= await circuitHasher();
	});

	it("a new round counts only once the one before had its signing set, and old nonces never sign in it", async () => {
		const p = buildProposal(await ctx(emptyHistory(0)), { kind: "deposit", amount: XLM }, LEDGER);
		const docs: Doc[] = [{ path: `spend/${p.id}/proposal`, by: 1, body: p }];
		// Opened too early (one approval of two): ignored by everyone.
		const s1 = approve({ nonces: {} }, team.keys[0]!, spendViews(docs, 2)[0]!, 1);
		docs.push({ path: s1.write.path, by: 1, body: s1.write.body }, { path: `spend/${p.id}/round/1/1`, by: 1, body: {} });
		expect(spendViews(docs, 2)[0]!.round).toBe(0);
		const s2 = approve({ nonces: {} }, team.keys[1]!, spendViews(docs, 2)[0]!, 2);
		docs.push({ path: s2.write.path, by: 2, body: s2.write.body });
		// Now the set {1, 2} is fixed and seat 2 goes quiet. Seat 3 never approved, so it cannot open a round...
		docs.push({ path: `spend/${p.id}/round/1/3`, by: 3, body: {} });
		expect(spendViews(docs, 2)[0]!.round).toBe(0);
		// A doc in seat 2's slot signed by seat 3 is ignored by every reader.
		expect(spendViews([...docs, { path: `spend/${p.id}/round/1/2`, by: 3, body: {} }], 2)[0]!.round).toBe(0);
		// Seat 2, who approved, opens it from its own slot.
		docs.push({ path: `spend/${p.id}/round/1/2`, by: 2, body: {} });
		const v1 = spendViews(docs, 2)[0]!;
		expect(v1.round).toBe(1);
		expect(v1.commits).toEqual([]); // everyone commits afresh
		expect([...v1.approvedEver!]).toEqual([1, 2]);
		// Seat 2's round-0 nonces are stale and cannot sign round 1.
		expect(staleRounds(s2.state, v1)).toEqual([0]);
		expect(signIfChosen(s2.state, team.keys[1]!, v1, 2, 2, 123n).write).toBeUndefined();
		// A fresh approval in round 1 uses new nonces, under a new key and path.
		const again = approve(s1.state, team.keys[0]!, v1, 1);
		expect(again.write.path).toMatch(new RegExp(`^spend/${p.id}/r1/commit/1/[0-9a-f]{16}$`)); // tagged: only seat 1 can name it
		expect(again.state.nonces[roundKey(p.id, 1)]).not.toEqual(s1.state.nonces[p.id]);
		expect(() => approve(again.state, team.keys[0]!, v1, 1)).toThrow(/already approved/);
	});

	it("a refusal counts only from the proposer or a member who approved", async () => {
		const p = buildProposal(await ctx(emptyHistory(0)), { kind: "deposit", amount: XLM }, LEDGER);
		const base: Doc[] = [{ path: `spend/${p.id}/proposal`, by: 1, body: p }];
		const s2 = approve({ nonces: {} }, team.keys[1]!, spendViews(base, 2)[0]!, 2);
		base.push({ path: s2.write.path, by: 2, body: s2.write.body });
		const refusedBy = (by: number) => spendViews([...base, { path: `spend/${p.id}/refused`, by, body: { reason: "pool refused it" } }], 2)[0]!.refused;
		expect(refusedBy(3)).toBeUndefined(); // seat 3 neither proposed nor approved
		expect(refusedBy(1)?.reason).toBe("pool refused it"); // the proposer
		expect(refusedBy(2)?.reason).toBe("pool refused it"); // an approver
	});
});
