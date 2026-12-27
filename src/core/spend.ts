// Builds a team spend in two steps, matching circuits/src/groupTransaction.circom:
//   1. prepareSpend: computes nullifiers and output commitments and the exact
//      message the members sign (every device recomputes it before signing);
//   2. withSignature: attaches the aggregated FROST signature, giving the
//      circuit input for the prover.
import { poseidon } from "../../packages/frost-bjj/src/index";
import { BN254_FIELD } from "./extData";

/** ASCII "conclave.spend.v1": the circuit's SPEND_TAG. */
export const SPEND_TAG = 0x636f6e636c6176652e7370656e642e7631n;

/** Hashes computed with the circuit's own code (see circuits/test/note_helpers_lib.circom). */
export interface NoteHasher {
	levels: number;
	note(args: {
		groupKey: [bigint, bigint]; viewKey: bigint; amount: bigint; blinding: bigint;
		pathIndex: number; pathElements: bigint[];
	}): Promise<{ owner: bigint; commitment: bigint; nullifier: bigint; root: bigint }>;
	output(amount: bigint, pubkey: bigint, blinding: bigint): Promise<bigint>;
}

export interface TeamPublic {
	groupKey: [bigint, bigint];
	viewKey: bigint;
}
export interface SpendInput { amount: bigint; blinding: bigint; pathIndex: number; pathElements: bigint[] }
export interface SpendOutput { amount: bigint; pubkey: bigint; blinding: bigint }

/** A placeholder input: zero amount, needs no tree position (the circuit skips its root check). */
export function placeholderInput(levels: number, blinding: bigint): SpendInput {
	return { amount: 0n, blinding, pathIndex: 0, pathElements: Array(levels).fill(0n) };
}

/** Field encoding of a signed public amount (negative = withdrawal), as the pool computes it. */
export function fieldAmount(amount: bigint): bigint {
	return ((amount % BN254_FIELD) + BN254_FIELD) % BN254_FIELD;
}

export async function owner(hasher: NoteHasher, team: TeamPublic): Promise<bigint> {
	return (await hasher.note({ ...team, ...placeholderInput(hasher.levels, 0n) })).owner;
}

export async function prepareSpend(hasher: NoteHasher, args: {
	team: TeamPublic;
	inputs: [SpendInput, SpendInput];
	outputs: [SpendOutput, SpendOutput];
	/** extAmount minus the pool fee; negative for a withdrawal. */
	publicAmount: bigint;
	extDataHash: bigint;
	expiry: number;
	/** A root the pool knows; required to match when any input has an amount. */
	root: bigint;
}) {
	const { team, inputs, outputs } = args;
	// Sequential on purpose: a hasher may wrap a single circuit instance.
	const notes = [];
	for (const i of inputs) notes.push(await hasher.note({ ...team, ...i }));
	notes.forEach((n, k) => {
		if (inputs[k]!.amount !== 0n && n.root !== args.root) throw new Error(`input ${k} is not under the given root`);
	});
	const inSum = inputs.reduce((s, i) => s + i.amount, 0n);
	const outSum = outputs.reduce((s, o) => s + o.amount, 0n);
	if (inSum + args.publicAmount !== outSum) throw new Error("value is not conserved");
	const outputCommitment: bigint[] = [];
	for (const o of outputs) outputCommitment.push(await hasher.output(o.amount, o.pubkey, o.blinding));
	const pub = {
		root: args.root,
		publicAmount: fieldAmount(args.publicAmount),
		extDataHash: args.extDataHash,
		expiry: BigInt(args.expiry),
		inputNullifier: notes.map((n) => n.nullifier),
		outputCommitment,
	};
	const message = poseidon([SPEND_TAG, pub.publicAmount, pub.extDataHash, pub.expiry, ...pub.inputNullifier, ...pub.outputCommitment]);
	const witness = {
		groupKey: team.groupKey,
		viewKey: team.viewKey,
		inAmount: inputs.map((i) => i.amount),
		inBlinding: inputs.map((i) => i.blinding),
		inPathIndices: inputs.map((i) => i.pathIndex),
		inPathElements: inputs.map((i) => i.pathElements),
		outAmount: outputs.map((o) => o.amount),
		outPubkey: outputs.map((o) => o.pubkey),
		outBlinding: outputs.map((o) => o.blinding),
	};
	return { public: pub, message, witness };
}
export type PreparedSpend = Awaited<ReturnType<typeof prepareSpend>>;

export function withSignature(spend: PreparedSpend, sig: { s: bigint; e: bigint }) {
	return { ...spend.public, ...spend.witness, sigS: sig.s, sigE: sig.e };
}
