// Shared test helpers: team key generation, FROST signing and circuit inputs.
import { formatReceiveAddress, viewEncryptionKey } from "../src/core/noteBox";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { DKG_Round2, Key } from "@noble/curves/abstract/frost.js";
import { babyjubjub } from "@noble/curves/misc.js";
import {
	dkgRound1,
	dkgRound2,
	dkgRound3,
	frostAggregate,
	frostCommit,
	frostSign,
	poseidon,
	randomScalar,
} from "../packages/frost-bjj/src/index";

const require = createRequire(import.meta.url);
export const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
let LEVELS = 5;
const SPEND_TAG = 0x636f6e636c6176652e7370656e642e7631n;
const BUILD = new URL("../build/circuits/", import.meta.url);

import { type Calc, type CircuitHasher, makeHasher, serialized } from "../src/core/hasher";
export type { Calc };
export async function loadCalc(name: string): Promise<Calc> {
	const builder = require(new URL(`${name}_js/witness_calculator.js`, BUILD).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
	return builder(readFileSync(new URL(`${name}_js/${name}.wasm`, BUILD)));
}

let helpers: Calc;

/** Points the helpers at a compiled note-helper circuit of the given tree depth. */
export function useHelpers(calc: Calc, levels: number) {
	helpers = calc;
	LEVELS = levels;
}

export const field = () => randomScalar(); // below the curve order, so always a valid field element
export const neg = (x: bigint) => (P - x) % P;

/** A full 2-of-3 key generation between three devices. */
export function makeTeam(names = ["alice", "bob", "carol"]) {
	const r1 = names.map((address) => dkgRound1({ address, threshold: 2, total: names.length }));
	const r2 = r1.map((me, i) =>
		dkgRound2({ myRound1Secret: me.secret, othersRound1Public: r1.filter((_, j) => j !== i).map((o) => o.public) }),
	);
	const keys: Key[] = r1.map((me, i) =>
		dkgRound3({
			myRound1Secret: me.secret,
			othersRound1Public: r1.filter((_, j) => j !== i).map((o) => o.public),
			othersRound2Public: r2.filter((_, j) => j !== i).map((pkgs) => pkgs[me.public.identifier] as DKG_Round2),
		}),
	);
	const point = babyjubjub.Point.fromBytes(keys[0]!.public.commitments[0] as Uint8Array).toAffine();
	return { keys, groupKey: [point.x, point.y] as [bigint, bigint], viewKey: field() };
}
export type Team = ReturnType<typeof makeTeam>;

/** Two members sign with FROST; nobody ever holds the whole key. */
export function teamSign(team: Team, signers: number[], msg: bigint) {
	const round1 = signers.map((i) => frostCommit(team.keys[i]!.secret));
	const list = round1.map((r) => r.commitments);
	const shares = signers.map((i, k) => frostSign(team.keys[i]!.secret, team.keys[i]!.public, round1[k]!.nonces, list, msg));
	return frostAggregate(team.keys[0]!.public, list, msg, shares);
}

export async function noteValues(team: { groupKey: bigint[]; viewKey: bigint }, n: {
	amount: bigint; blinding: bigint; pathIndex: number; pathElements: bigint[];
}, out = { amount: 0n, pubkey: 0n, blinding: 0n }) {
	const w = await helpers.calculateWitness(
		{
			groupKey: team.groupKey, viewKey: team.viewKey, amount: n.amount, blinding: n.blinding,
			pathIndex: n.pathIndex, pathElements: n.pathElements,
			outAmount: out.amount, outPubkey: out.pubkey, outBlinding: out.blinding,
		},
		true,
	);
	return { owner: w[1]!, commitment: w[2]!, nullifier: w[3]!, root: w[4]!, outCommitment: w[5]! };
}

export async function outCommitment(amount: bigint, pubkey: bigint, blinding: bigint) {
	const zero = { groupKey: [0n, 1n], viewKey: 0n };
	return (await noteValues(zero, { amount: 0n, blinding: 0n, pathIndex: 0, pathElements: Array(LEVELS).fill(0n) }, { amount, pubkey, blinding })).outCommitment;
}

export function message(t: { publicAmount: bigint; extDataHash: bigint; expiry: bigint; inputNullifier: bigint[]; outputCommitment: bigint[] }) {
	return poseidon([SPEND_TAG, t.publicAmount, t.extDataHash, t.expiry, ...t.inputNullifier, ...t.outputCommitment]);
}

/**
 * A team holding a 100-unit note pays 60 privately to `recipient` and keeps
 * 40 as change. Returns the circuit input; `opts` lets tests change pieces.
 */
export async function buildPayment(team: Team, opts: {
	pay?: bigint; change?: bigint; publicAmount?: bigint; signers?: number[];
	sign?: (msg: bigint) => { s: bigint; e: bigint };
	/** Puts the note's commitment in a real tree; by default a made-up path is used. */
	placeNote?: (commitment: bigint) => Promise<{ pathIndex: number; pathElements: bigint[]; root: bigint }>;
} = {}) {
	const note = { amount: 100n, blinding: field(), pathIndex: 3, pathElements: Array.from({ length: LEVELS }, field) };
	const placeholder = { amount: 0n, blinding: field(), pathIndex: 0, pathElements: Array(LEVELS).fill(0n) };
	let rootOverride: bigint | undefined;
	if (opts.placeNote) {
		const placed = await opts.placeNote((await noteValues(team, note)).commitment);
		note.pathIndex = placed.pathIndex;
		note.pathElements = placed.pathElements;
		rootOverride = placed.root;
	}
	const a = await noteValues(team, note);
	if (rootOverride !== undefined && rootOverride !== a.root) throw new Error("tree root and circuit root differ");
	const b = await noteValues(team, placeholder);
	const recipient = field();
	const pay = opts.pay ?? 60n;
	const change = opts.change ?? 40n;
	const outBlinding = [field(), field()];
	const outputs = [
		{ amount: pay, pubkey: recipient, blinding: outBlinding[0]! },
		{ amount: change, pubkey: a.owner, blinding: outBlinding[1]! },
	];
	const outputCommitment = [
		await outCommitment(outputs[0]!.amount, outputs[0]!.pubkey, outputs[0]!.blinding),
		await outCommitment(outputs[1]!.amount, outputs[1]!.pubkey, outputs[1]!.blinding),
	];
	const pub = {
		root: a.root,
		publicAmount: opts.publicAmount ?? 0n,
		extDataHash: field(),
		expiry: 123456n,
		inputNullifier: [a.nullifier, b.nullifier],
		outputCommitment,
	};
	const msg = message(pub);
	const sig = opts.sign ? opts.sign(msg) : teamSign(team, opts.signers ?? [0, 1], msg);
	return {
		...pub,
		groupKey: team.groupKey,
		viewKey: team.viewKey,
		sigS: sig.s,
		sigE: sig.e,
		inAmount: [note.amount, placeholder.amount],
		inBlinding: [note.blinding, placeholder.blinding],
		inPathIndices: [note.pathIndex, placeholder.pathIndex],
		inPathElements: [note.pathElements, placeholder.pathElements],
		outAmount: outputs.map((o) => o.amount),
		outPubkey: outputs.map((o) => o.pubkey),
		outBlinding,
	};
}

/** Note hashes computed by the circuits themselves (levels 20), for the app code and live scripts. */
export async function circuitHasher(): Promise<CircuitHasher> {
	const [notesCalc, hashCalc] = await Promise.all([loadCalc("note_helpers_20"), loadCalc("hash_helpers")]);
	return makeHasher(notesCalc, hashCalc, 20);
}

export { serialized };

/** A well-formed post-quantum receive address, the same for the same number. */
export const receiveAddress = (n: number) => formatReceiveAddress({ owner: BigInt(n) + 1n, encKey: viewEncryptionKey(BigInt(n) + 7n).publicKey });
