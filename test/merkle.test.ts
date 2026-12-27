// The app's tree must match the pool contract's: same empty-slot values (taken
// from the contract's table) and the same roots the circuit accepts.
import { beforeAll, describe, expect, it } from "vitest";
import { PoolTree, zeroHashes } from "../src/core/merkle";
import { type Calc, buildPayment, field, loadCalc, makeTeam, useHelpers } from "./support";

let compressCalc: Calc;
const compress = async (left: bigint, right: bigint) => (await compressCalc.calculateWitness({ left, right }, true))[1]!;

// soroban-utils ZERO_HASHES (contract source), levels 1, 2, 20 and 32.
const CONTRACT_ZEROS: Record<number, bigint> = {
	1: 0x21f4ea2492ade006a8ee7fb764060a95a4eef5ca931e037bcdf05fc28067d008n,
	2: 0x0ebfb4d2f05bb6a473c9bff72586fec806f1ac237015c570d7c78249cf7d7740n,
	20: 0x27b9937e47a65983ad50a5b7f6b9cf0542c91a8dfa1714cef89013438a06f9b7n,
	32: 0x134b50df02e2ccb98b59af2c2c55d7a41ff102681730c42ba364dbff1271cf62n,
};

describe("pool tree", () => {
	beforeAll(async () => {
		compressCalc = await loadCalc("hash_helpers");
	});

	it("the circuit's hash reproduces the contract's empty-slot table", async () => {
		const zeros = await zeroHashes(32, compress);
		for (const [level, value] of Object.entries(CONTRACT_ZEROS)) expect(zeros[Number(level)]).toBe(value);
	});

	it("an empty tree's root is the contract's level-20 zero", async () => {
		expect((await PoolTree.create(20, compress)).root()).toBe(CONTRACT_ZEROS[20]);
	});

	it("paths lead to the root for every leaf", async () => {
		const tree = await PoolTree.create(5, compress);
		for (let i = 0; i < 3; i++) await tree.insertPair(field(), field());
		for (let i = 0; i < tree.size; i++) {
			let node = (tree as unknown as { layers: bigint[][] }).layers[0]![i]!;
			let index = i;
			for (const sibling of tree.path(i)) {
				node = index & 1 ? await compress(sibling, node) : await compress(node, sibling);
				index >>= 1;
			}
			expect(node).toBe(tree.root());
		}
	});

	it("a note placed in the tree is accepted by the spending circuit", async () => {
		const [spend, helpers] = await Promise.all([loadCalc("group_tx_test"), loadCalc("note_helpers")]);
		useHelpers(helpers, 5);
		const team = makeTeam();
		const tree = await PoolTree.create(5, compress);
		await tree.insertPair(field(), field());
		const input = await buildPayment(team, {
			placeNote: async (commitment) => {
				await tree.insertPair(commitment, field());
				const index = tree.indexOf(commitment);
				return { pathIndex: index, pathElements: tree.path(index), root: tree.root() };
			},
		});
		await expect(spend.calculateWitness(input, true)).resolves.toBeDefined();
	});
});
