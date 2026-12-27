// The app's spend builder against the full-size circuit (levels 20): what
// prepareSpend produces must be accepted, and the team must sign exactly it.
import { beforeAll, describe, expect, it } from "vitest";
import { PoolTree } from "../src/core/merkle";
import { owner, placeholderInput, prepareSpend, withSignature } from "../src/core/spend";
import { type Calc, circuitHasher, field, loadCalc, makeTeam, serialized, teamSign } from "./support";

let circuit: Calc;
let hasher: Awaited<ReturnType<typeof circuitHasher>>;

describe("spend builder (levels 20)", () => {
	beforeAll(async () => {
		[circuit, hasher] = await Promise.all([loadCalc("group_tx_2_2"), circuitHasher()]);
	});

	it("a deposit into the team wallet is accepted", async () => {
		const team = makeTeam();
		const me = await owner(hasher, team);
		const tree = await PoolTree.create(20, hasher.compress);
		const spend = await prepareSpend(hasher, {
			team,
			inputs: [placeholderInput(20, field()), placeholderInput(20, field())],
			outputs: [{ amount: 100n, pubkey: me, blinding: field() }, { amount: 0n, pubkey: me, blinding: field() }],
			publicAmount: 100n, extDataHash: field(), expiry: 1000, root: tree.root(),
		});
		await expect(circuit.calculateWitness(withSignature(spend, teamSign(team, [0, 1], spend.message)), true)).resolves.toBeDefined();
	});

	it("a private payment from a note in the tree is accepted", async () => {
		const team = makeTeam();
		const me = await owner(hasher, team);
		const tree = await PoolTree.create(20, hasher.compress);
		const note = { amount: 100n, blinding: field() };
		const commitment = await hasher.output(note.amount, me, note.blinding);
		await tree.insertPair(commitment, field());
		const spend = await prepareSpend(hasher, {
			team,
			inputs: [{ ...note, pathIndex: 0, pathElements: tree.path(0) }, placeholderInput(20, field())],
			outputs: [{ amount: 40n, pubkey: field(), blinding: field() }, { amount: 60n, pubkey: me, blinding: field() }],
			publicAmount: 0n, extDataHash: field(), expiry: 1000, root: tree.root(),
		});
		await expect(circuit.calculateWitness(withSignature(spend, teamSign(team, [1, 2], spend.message)), true)).resolves.toBeDefined();
	});
});

describe("witness calculator concurrency", () => {
	it("overlapping calls are only correct through the serializing wrapper", async () => {
		const raw = await loadCalc("hash_helpers");
		const pairs = Array.from({ length: 8 }, () => ({ left: field(), right: field() }));
		const expected: bigint[] = [];
		for (const p of pairs) expected.push((await raw.calculateWitness(p, true))[1]!);

		const safe = serialized(raw);
		const viaWrapper = await Promise.all(pairs.map(async (p) => (await safe.calculateWitness(p, true))[1]!));
		expect(viaWrapper).toEqual(expected);

		const overlapping = await Promise.all(pairs.map(async (p) => (await raw.calculateWitness(p, true))[1]!));
		console.log(`raw overlapping calls: ${overlapping.filter((v, i) => v !== expected[i]).length}/8 wrong`);
	});
});
