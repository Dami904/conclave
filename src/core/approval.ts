// Approving a proposal: FROST signing over the relay, in two rounds.
//
//   spend/<id>/proposal        the proposal (by its proposer)
//   spend/<id>/commit/<seat>   an approval: public nonce commitments
//   spend/<id>/share/<seat>    a signature share, from seats in the signing set
//   spend/<id>/sent            { tx } once submitted
//   spend/<id>/refused         { reason } once the pool or relayer gave a definite no
//   spend/<id>/cancel/<seat>   a member calls it off: it counts from the proposer, or once
//                              as many members as it takes to spend have called it off
//
// The signing set is the first `threshold` approvals in relay order, which
// every device sees identically. Nonces are single use: they are deleted as
// soon as they sign or turn out not to be needed, and a seat never commits
// twice to one round (the relay slot is write-once).
//
// A member who approved and then went quiet would stall the payment. So any
// member may open a new signing round once the current one has its signing set
// but has stalled:
//
//   spend/<id>/round/<r>/<s>    seat s opens round r (r = current + 1, at most MAX_ROUNDS).
//                               One slot per seat: an ignored early write cannot block the round for others.
//   spend/<id>/r<r>/commit/<s>  approvals in round r, with fresh nonces
//   spend/<id>/r<r>/share/<s>   shares in round r
//
// The proposal and its message do not change, so earlier approvals still
// stand: devices that approved before commit again by themselves, and the
// first `threshold` of them form the new set. Nonces are kept per round and
// those of earlier rounds are deleted, so no nonce ever signs twice.
//
// Slots only their owner can name. The relay cannot read sealed documents, so
// it cannot tell whose slot is whose; it keeps the first write. A member could
// therefore pre-write another seat's slot and block it. So every per-seat
// document ends in a tag derived from the writer's own key share
// (`.../commit/<seat>/<tag>`): other members cannot predict it, and two tabs of
// one seat still collide on the same slot. Readers still require the signer to
// be the seat in the path, and take the first document per seat. Older
// documents without a tag are still read.
import type { Key } from "@noble/curves/abstract/frost.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import {
	type SerializedNonceCommitments,
	type SerializedNonces,
	type SerializedSignatureShare,
	deserializeNonceCommitments,
	deserializeNonces,
	deserializeSignatureShare,
	frostAggregate,
	frostCommit,
	frostSign,
	frostVerifyShare,
	serializeNonceCommitments,
	serializeNonces,
	serializeSignatureShare,
} from "../../packages/frost-bjj/src/index";
import type { Proposal } from "./proposal";
import { type Doc, idHex } from "./setup";

/** How many signing rounds one proposal may have (round 0 plus stand-in rounds). */
export const MAX_ROUNDS = 5;

export interface SpendView {
	id: string;
	proposal?: { by: number; body: Proposal };
	/** The current signing round (0 unless a stand-in round was opened). */
	round?: number;
	/** Approvals in the current round, in relay order. */
	commits: { seat: number; commitment: SerializedNonceCommitments }[];
	/** Shares in the current round. */
	shares: Map<number, SerializedSignatureShare>;
	/** Seats that approved in any round. */
	approvedEver?: Set<number>;
	sent?: { tx: string; by: number };
	/** A definite no, recorded by the device that sent it, so no other member sends it again. */
	refused?: { reason: string; by: number };
	/** Seats that asked to call it off, in relay order. */
	cancelBy?: number[];
	/** Seats that said they were about to submit it (written before each submit). */
	attemptBy?: number[];
	/** Called off: by its proposer, or by `threshold` members. No device signs or sends it. */
	cancelled?: boolean;
}

/** `base` plus a tag only this seat can compute (from its key share): other members cannot pre-write it. */
export function ownSlot(key: Key, base: string): string {
	const tag = bytesToHex(sha256(concatBytes(utf8ToBytes(`conclave/slot/v1|${base}|`), key.secret.signingShare))).slice(0, 16);
	return `${base}/${tag}`;
}

/** Where a round's nonces live in SignerState (round 0 keeps the plain id). */
export const roundKey = (id: string, round = 0) => (round === 0 ? id : `${id}/r${round}`);
const prefix = (v: SpendView) => ((v.round ?? 0) === 0 ? `spend/${v.id}` : `spend/${v.id}/r${v.round}`);

/** Per-device signing state; persisted with the wallet. Holds secret nonces. */
export interface SignerState {
	nonces: Record<string, SerializedNonces>;
	/** The commitment published for each kept nonce pair, to check the relay shows ours before signing. */
	commits?: Record<string, SerializedNonceCommitments>;
	/**
	 * Shares made but not yet published. Making one uses up its nonces, so it is
	 * saved in the same step and published (again) until the relay has it.
	 */
	pendingShares?: Record<string, { path: string; body: unknown }>;
}

const drop = (state: SignerState, k: string): SignerState => {
	if (!(k in state.nonces) && !(k in (state.commits ?? {}))) return state;
	const { [k]: _n, ...nonces } = state.nonces;
	const { [k]: _c, ...commits } = state.commits ?? {};
	return { ...state, nonces, commits };
};

/** Forget the nonces made for one round of a proposal (its commit was refused, or it is no longer wanted). */
export function forgetNonces(state: SignerState, id: string, round = 0): SignerState {
	return drop(state, roundKey(id, round));
}

/** Forget every round's nonces for a proposal. */
export function forgetAllRounds(state: SignerState, id: string): SignerState {
	let s = state;
	for (let r = 0; r <= MAX_ROUNDS; r++) s = drop(s, roundKey(id, r));
	return s;
}

/** Nonces kept for rounds before the current one: they must never sign. */
export function staleRounds(state: SignerState, v: SpendView): number[] {
	const out: number[] = [];
	for (let r = 0; r < (v.round ?? 0); r++) if (state.nonces[roundKey(v.id, r)]) out.push(r);
	return out;
}

type Round = { commits: SpendView["commits"]; shares: SpendView["shares"] };

/**
 * The proposals on the relay, each in its current signing round. A round is
 * opened only after the one before had `threshold` approvals (by then the
 * signing set was fixed, so it can only have stalled), read in relay order so
 * every device agrees.
 */
export function spendViews(docs: Doc[], threshold = 1): SpendView[] {
	const views = new Map<string, SpendView & { rounds: Map<number, Round> }>();
	const view = (id: string) => {
		let v = views.get(id);
		if (!v) {
			v = { id, round: 0, commits: [], shares: new Map(), approvedEver: new Set(), rounds: new Map() };
			views.set(id, v);
		}
		return v;
	};
	const roundOf = (v: { rounds: Map<number, Round> }, r: number) => {
		let x = v.rounds.get(r);
		if (!x) {
			x = { commits: [], shares: new Map() };
			v.rounds.set(r, x);
		}
		return x;
	};
	const refusals = new Map<string, { reason: string; by: number }[]>();
	const sents = new Map<string, { tx: string; by: number }[]>();
	const cancels = new Map<string, number[]>();
	const attempts = new Map<string, number[]>();
	for (const d of docs) {
		const m =
			/^spend\/([0-9a-f]{12})\/(?:(proposal)|(?:(sent|refused|cancel|attempt)(?:\/([1-9]\d?))?|round\/([1-9])\/([1-9]\d?)|(?:r([1-9])\/)?(commit|share)\/([1-9]\d?))(?:\/[0-9a-f]{16})?)$/.exec(d.path);
		if (!m) continue;
		const v = view(m[1]!);
		if (m[2]) {
			const body = d.body as Proposal;
			if (body.id === v.id && !v.proposal) v.proposal = { by: d.by, body };
		} else if (m[3]) {
			if (m[4] && Number(m[4]) !== d.by) continue; // a seat writes only its own slot
			if (m[3] === "attempt") {
				if (m[4] && !attempts.get(v.id)?.includes(d.by)) attempts.set(v.id, [...(attempts.get(v.id) ?? []), d.by]);
			} else if (m[3] === "cancel") {
				if (m[4] && !cancels.get(v.id)?.includes(d.by)) cancels.set(v.id, [...(cancels.get(v.id) ?? []), d.by]);
			} else if (m[3] === "sent") {
				const list = sents.get(v.id) ?? [];
				list.push({ tx: String((d.body as { tx?: unknown })?.tx ?? "").slice(0, 100), by: d.by });
				sents.set(v.id, list);
			} else {
				const list = refusals.get(v.id) ?? [];
				list.push({ reason: String((d.body as { reason?: unknown })?.reason ?? "refused").slice(0, 200), by: d.by });
				refusals.set(v.id, list);
			}
		} else if (m[5] !== undefined) {
			const r = Number(m[5]);
			if (Number(m[6]) !== d.by) continue;
			// Only a member who approved may open a round, and only once the current one has its set.
			if (r === v.round! + 1 && r <= MAX_ROUNDS && v.approvedEver!.has(d.by) && roundOf(v, v.round!).commits.length >= threshold) v.round = r;
		} else {
			const r = m[7] ? Number(m[7]) : 0;
			const seat = Number(m[9]);
			if (seat !== d.by || r > MAX_ROUNDS) continue;
			if (m[8] === "commit") {
				const c = d.body as SerializedNonceCommitments;
				const rd = roundOf(v, r);
				if (c.identifier === idHex(seat) && !rd.commits.some((x) => x.seat === seat)) {
					rd.commits.push({ seat, commitment: c });
					v.approvedEver!.add(seat);
				}
			} else {
				const rd = roundOf(v, r);
				if (!rd.shares.has(seat)) rd.shares.set(seat, d.body as SerializedSignatureShare); // first per seat
			}
		}
	}
	return [...views.values()]
		.filter((v) => v.proposal)
		.map(({ rounds, ...v }) => {
			const cur = rounds.get(v.round!) ?? { commits: [], shares: new Map() };
			// A refusal counts only from the proposer or a member who approved (anyone else could kill any proposal).
			const refused = refusals.get(v.id)?.find((x) => x.by === v.proposal!.by || v.approvedEver!.has(x.by));
			// "Sent" from the proposer first, then an approver; devices still check it against the pool.
			const sentList = sents.get(v.id) ?? [];
			const sent = sentList.find((x) => x.by === v.proposal!.by) ?? sentList.find((x) => v.approvedEver!.has(x.by)) ?? sentList[0];
			const cancelBy = cancels.get(v.id) ?? [];
			const cancelled = cancelBy.includes(v.proposal!.by) || cancelBy.length >= threshold;
			// A send attempt counts from any member: after a while any member may send as a stand-in.
			// (A false one only keeps the payment open until it expires.)
			const attemptBy = attempts.get(v.id) ?? [];
			return { ...v, refused, sent, cancelBy, cancelled, attemptBy, commits: cur.commits, shares: cur.shares };
		});
}

export function signingSet(v: SpendView, threshold: number): number[] | undefined {
	return v.commits.length >= threshold ? v.commits.slice(0, threshold).map((c) => c.seat) : undefined;
}

/** Approve: make fresh nonces, keep them secret, publish their commitments. */
export function approve(state: SignerState, key: Key, v: SpendView, seat: number) {
	const k = roundKey(v.id, v.round);
	if (state.nonces[k] || v.commits.some((c) => c.seat === seat)) throw new Error("you already approved this");
	const { nonces, commitments } = frostCommit(key.secret);
	return {
		state: { ...state, nonces: { ...state.nonces, [k]: serializeNonces(nonces) }, commits: { ...state.commits, [k]: serializeNonceCommitments(commitments) } },
		write: { path: ownSlot(key, `${prefix(v)}/commit/${seat}`), body: serializeNonceCommitments(commitments) },
	};
}

/**
 * An approval this device saved but the relay does not show (its write timed out before it
 * landed): the same commitment, to send again. Undefined when there is nothing to resend.
 */
export function unsentCommit(state: SignerState, key: Key, v: SpendView, seat: number) {
	const k = roundKey(v.id, v.round);
	const mine = state.commits?.[k];
	if (!state.nonces[k] || !mine || v.commits.some((c) => c.seat === seat)) return undefined;
	return { path: ownSlot(key, `${prefix(v)}/commit/${seat}`), body: mine };
}

/** True when the relay shows exactly this device's saved commitment for the seat and round. */
export function showsMyCommit(state: SignerState, v: SpendView, seat: number): boolean {
	const mine = state.commits?.[roundKey(v.id, v.round)];
	const shown = v.commits.find((c) => c.seat === seat)?.commitment;
	return !!mine && !!shown && JSON.stringify(mine) === JSON.stringify(shown);
}

/**
 * Round 2 for this seat. `message` must be the one this device computed with
 * checkProposal, never one taken from another device. Returns the share to
 * publish (if any) and the state with the used or unneeded nonces deleted.
 */
export function signIfChosen(state: SignerState, key: Key, v: SpendView, seat: number, threshold: number, message: bigint) {
	const k = roundKey(v.id, v.round);
	const nonceJson = state.nonces[k];
	const set = signingSet(v, threshold);
	if (!nonceJson || !set) return { state, write: undefined };
	const rest = drop(state, k);
	if (!set.includes(seat) || v.shares.has(seat)) return { state: rest, write: undefined };
	// The relay must show the commitment these nonces were made for. If another
	// device or tab of this seat committed first, ours would make a broken share.
	const mine = state.commits?.[k];
	const shown = v.commits.find((c) => c.seat === seat)?.commitment;
	if (mine && JSON.stringify(mine) !== JSON.stringify(shown)) return { state: rest, write: undefined };
	const list = v.commits.slice(0, threshold).map((c) => deserializeNonceCommitments(c.commitment));
	const share = frostSign(key.secret, key.public, deserializeNonces(nonceJson), list, message);
	return {
		state: rest,
		write: { path: ownSlot(key, `${prefix(v)}/share/${seat}`), body: serializeSignatureShare({ identifier: String(share.identifier), z: share.z }) },
	};
}

/** Combines the signing set's shares, checking each one first so a bad share names its seat. */
export function aggregate(key: Key, v: SpendView, threshold: number, message: bigint) {
	const set = signingSet(v, threshold);
	if (!set?.every((s) => v.shares.has(s))) return undefined;
	const list = v.commits.slice(0, threshold).map((c) => deserializeNonceCommitments(c.commitment));
	const shares = set.map((s) => deserializeSignatureShare(v.shares.get(s)!));
	set.forEach((seat, k) => {
		if (shares[k]!.identifier !== idHex(seat) || !frostVerifyShare(key.public, list, message, shares[k]!.identifier, shares[k]!.z)) {
			throw new Error(`The signature piece from seat ${seat} is broken. Nothing was sent.`);
		}
	});
	return frostAggregate(key.public, list, message, shares);
}
