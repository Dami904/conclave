// Note and tree hashes computed by the circuits' own code (witness
// calculation), so the app can never disagree with the proof about a hash.
// Works in Node and in the browser: the caller supplies loaded calculators.
import type { NoteHasher } from "./spend";

export type Calc = { calculateWitness(input: object, sanityCheck: boolean): Promise<bigint[]> };
export type CircuitHasher = NoteHasher & { compress(l: bigint, r: bigint): Promise<bigint> };

/**
 * A circom witness calculator keeps its state in one WebAssembly instance:
 * overlapping calls overwrite each other's inputs (7 of 8 wrong in a test).
 * Wrap it so calls run one at a time.
 */
export function serialized(calc: Calc): Calc {
	let tail: Promise<unknown> = Promise.resolve();
	return {
		calculateWitness(input, sanityCheck) {
			const run = tail.then(() => calc.calculateWitness(input, sanityCheck));
			tail = run.catch(() => undefined);
			return run;
		},
	};
}

/** `notesCalc`: note_helpers_<levels>; `hashCalc`: hash_helpers. */
export function makeHasher(notesCalc: Calc, hashCalc: Calc, levels = 20): CircuitHasher {
	const notes = serialized(notesCalc);
	const hash = serialized(hashCalc);
	return {
		levels,
		async note(a) {
			const w = await notes.calculateWitness(
				{
					groupKey: a.groupKey, viewKey: a.viewKey, amount: a.amount, blinding: a.blinding,
					pathIndex: a.pathIndex, pathElements: a.pathElements, outAmount: 0n, outPubkey: 0n, outBlinding: 0n,
				},
				true,
			);
			return { owner: w[1]!, commitment: w[2]!, nullifier: w[3]!, root: w[4]! };
		},
		async output(amount, pubkey, blinding) {
			const w = await notes.calculateWitness(
				{ groupKey: [0n, 1n], viewKey: 0n, amount: 0n, blinding: 0n, pathIndex: 0, pathElements: Array(levels).fill(0n), outAmount: amount, outPubkey: pubkey, outBlinding: blinding },
				true,
			);
			return w[5]!;
		},
		async compress(left, right) {
			return (await hash.calculateWitness({ left, right }, true))[1]!;
		},
	};
}
