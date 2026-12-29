// Wallet setup: turns an invite link into a t-of-n team key, through the
// blind relay, with no device ever holding the whole spending key.
//
// Documents (all sealed with the wallet secret and signed by their seat, see seal.ts):
//   seat/<i>          { name, sign, box }      a device claims seat i (self-signed: first claim wins)
//   params            { v, name, threshold, total }   written by seat 1, the creator
//   dkg/<i>/r1        round-1 broadcast of seat i (public commitments)
//   dkg/<i>/r2/<j>    seat i's secret share for seat j, in a box only seat j opens
//   view/<j>          the wallet's view key, from seat 1, in a box only seat j opens
//   done/<i>          { groupKey }             the group key seat i computed
//
// Order of events on each device:
//   claim a seat -> wait for every seat -> confirm each teammate's code
//   -> publish round 1 -> send shares -> (creator) send view key
//   -> compute the key -> publish the group key -> all agree = ready.
// A device sends secret shares only after confirming every teammate's code,
// so a stranger who got the link cannot receive one unnoticed.
//
// `advance` is pure: same state and documents in, same result out (apart
// from fresh randomness), which makes the whole flow testable without a screen.
import type { DKG_Round1 } from "@noble/curves/abstract/frost.js";
import { babyjubjub } from "@noble/curves/misc.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { babyjubjub_FROST } from "../../packages/frost-bjj/src/babyjubjub";
import {
	type SerializedDKGRound1,
	type SerializedDKGRound3,
	deserializeDkgRound1,
	deserializeDkgRound3,
	dkgRound1,
	dkgRound2,
	dkgRound3,
	serializeDkgRound1,
	serializeDkgRound3,
} from "../../packages/frost-bjj/src/index";
import { newBoxKey, openBox, sealTo } from "./box";
import { newSeatKey, seatPublicKey } from "./seal";
import { type AssetCode, isAsset } from "./assets";

export const MAX_MEMBERS = 9;

/** `asset`: the pool the wallet lives in (absent: XLM, for wallets made before USDC). */
export interface WalletParams { v: 1; name: string; threshold: number; total: number; asset?: AssetCode }
export interface SeatClaim { name: string; sign: string; box: string }
/** An opened, signature-checked document. */
export interface Doc { path: string; by: number; body: unknown }

export interface SetupState {
	walletId: string;
	myName: string;
	role: "creator" | "joiner";
	/** Only the creator has these before the params document exists. */
	params?: WalletParams;
	signSecret: string;
	boxSecret: string;
	boxPublic: string;
	seat?: number;
	/** The seat this device last tried to claim, while it waits to see who won. */
	claiming?: number;
	/** Per teammate: the three codes shown, fixed once shown. */
	choices: Record<number, string[]>;
	confirmed: number[];
	stopped?: string;
	/** A code did not match here: tell the team once with a `stop/<seat>` note, so they stop too. */
	tellStop?: boolean;
	round1?: SerializedDKGRound1;
	sharesSent?: boolean;
	viewKey?: string;
	viewSent?: boolean;
	key?: SerializedDKGRound3;
	groupKey?: [string, string];
	/** Teammates' signing keys (hex) as first seen in their seat claims, pinned for later documents. */
	seatKeys?: Record<number, string>;
	/** Rebuilt by teammates after a lost device (repairFlow.ts): no setup steps left to run. */
	repaired?: boolean;
}

export type SetupStatus =
	| { step: "claiming" }
	| { step: "waiting-for-members"; joined: number; total: number }
	| { step: "check-codes"; myCode: string; pending: { seat: number; name: string; choices: string[] }[] }
	| { step: "generating" }
	| { step: "ready"; groupKey: [bigint, bigint]; viewKey: bigint; seat: number; params: WalletParams }
	| { step: "stopped"; reason: string };

export interface Write { path: string; body: unknown }

// ---- starting ---------------------------------------------------------------

function freshKeys() {
	const sign = newSeatKey();
	const box = newBoxKey();
	return { signSecret: bytesToHex(sign.secret), boxSecret: bytesToHex(box.secret), boxPublic: bytesToHex(box.publicKey) };
}

export function startCreator(walletId: string, myName: string, params: Omit<WalletParams, "v">): SetupState {
	const p: WalletParams = { v: 1, ...params };
	checkParams(p);
	return { walletId, myName, role: "creator", params: p, ...freshKeys(), choices: {}, confirmed: [], viewKey: randomField().toString() };
}

export function startJoiner(walletId: string, myName: string): SetupState {
	return { walletId, myName, role: "joiner", ...freshKeys(), choices: {}, confirmed: [] };
}

export function checkParams(p: WalletParams) {
	if (p.v !== 1) throw new Error("unknown wallet version");
	if (!Number.isInteger(p.total) || p.total < 2 || p.total > MAX_MEMBERS) throw new Error(`a wallet has 2 to ${MAX_MEMBERS} members`);
	if (!Number.isInteger(p.threshold) || p.threshold < 2 || p.threshold > p.total) throw new Error("approvals needed must be between 2 and the number of members");
	if (typeof p.name !== "string" || p.name.length < 1 || p.name.length > 40) throw new Error("wallet name must be 1 to 40 characters");
	if (p.asset !== undefined && !isAsset(p.asset)) throw new Error("unknown asset for this wallet");
}

export function mySignPublic(state: SetupState): Uint8Array {
	return seatPublicKey(hexToBytes(state.signSecret));
}

// ---- the setup check --------------------------------------------------------

/** A seat's code: six digits from its claimed keys. Everyone computes the same code for a seat. */
export function seatCode(walletId: string, seat: number, claim: SeatClaim): string {
	const h = sha256(utf8ToBytes(JSON.stringify(["conclave/v1/code", walletId, seat, claim.sign, claim.box])));
	const n = (((h[0]! << 16) | (h[1]! << 8) | h[2]!) >>> 0) % 1_000_000;
	const s = n.toString().padStart(6, "0");
	return `${s.slice(0, 3)} ${s.slice(3)}`;
}

function decoys(real: string): string[] {
	const out = new Set<string>([real]);
	while (out.size < 3) {
		const n = crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000;
		const s = n.toString().padStart(6, "0");
		out.add(`${s.slice(0, 3)} ${s.slice(3)}`);
	}
	return shuffle([...out]);
}

function shuffle<T>(a: T[]): T[] {
	for (let i = a.length - 1; i > 0; i--) {
		const j = crypto.getRandomValues(new Uint32Array(1))[0]! % (i + 1);
		[a[i], a[j]] = [a[j]!, a[i]!];
	}
	return a;
}

/**
 * The member picked `picked` (or null for "none of these") as `seat`'s code.
 * A wrong pick stops setup on this device: someone else may hold the link.
 */
export function confirmCode(state: SetupState, docs: Doc[], seat: number, picked: string | null): SetupState {
	// A tap can queue behind the step that answered it: once a seat is confirmed, setup has stopped, or the
	// key is made, a later tap changes nothing (a stray second tap must not stop the whole team).
	if (state.stopped || state.key || state.confirmed.includes(seat)) return state;
	const claim = claimOf(docs, seat);
	if (!claim) throw new Error(`seat ${seat} has not joined`);
	if (picked !== null && picked === seatCode(state.walletId, seat, claim)) {
		return { ...state, confirmed: [...new Set([...state.confirmed, seat])] };
	}
	return { ...state, tellStop: true, stopped: `The code for ${claim.name} (seat ${seat}) did not match. Someone else may have your invite link. Make a new wallet and share the new link privately.` };
}

// ---- reading documents ------------------------------------------------------

const docAt = (docs: Doc[], path: string) => docs.find((d) => d.path === path);

function claimOf(docs: Doc[], seat: number): SeatClaim | undefined {
	const d = docAt(docs, `seat/${seat}`);
	return d && d.by === seat ? (d.body as SeatClaim) : undefined;
}

function paramsOf(docs: Doc[]): WalletParams | undefined {
	const d = docAt(docs, "params");
	if (d?.by !== 1) return undefined;
	const p = d.body as WalletParams;
	checkParams(p);
	return p;
}

/** Identifier each seat must use in the key generation, so seats cannot pose as each other. */
export const idHex = (seat: number): string => babyjubjub_FROST.Identifier.derive(`conclave/v1/seat/${seat}`);

function round1Of(docs: Doc[], seat: number): DKG_Round1 | undefined {
	const d = docAt(docs, `dkg/${seat}/r1`);
	if (!d || d.by !== seat) return undefined;
	const pub = d.body as SerializedDKGRound1["public"];
	if (pub.identifier !== idHex(seat)) throw new Error(`seat ${seat} used another seat's identifier`);
	return deserializeDkgRound1({ public: pub, secret: { identifier: "0", commitment: [], signers: { min: 0, max: 0 } } }).public;
}

// ---- the state machine ------------------------------------------------------

/**
 * Given this device's state and every document read so far (opened and
 * signature-checked), returns the next state, documents to write, and what
 * to show. Call again whenever new documents arrive.
 */
export function advance(state: SetupState, docs: Doc[]): { state: SetupState; writes: Write[]; status: SetupStatus } {
	let s = { ...state };
	const writes: Write[] = [];
	const done = (status: SetupStatus) => ({ state: s, writes, status });
	if (s.stopped) {
		// Sent until it lands: SetupSession clears tellStop only once the relay holds this seat's note.
		if (s.tellStop && s.seat !== undefined) writes.push({ path: `stop/${s.seat}`, body: { reason: "code" } });
		return done({ step: "stopped", reason: s.stopped });
	}

	try {
		const myClaim: SeatClaim = { name: s.myName, sign: bytesToHex(mySignPublic(s)), box: s.boxPublic };

		// 1. A seat. The creator takes seat 1 and writes the params; a joiner takes the lowest free seat.
		if (s.seat === undefined) {
			if (s.claiming !== undefined) {
				const winner = claimOf(docs, s.claiming);
				if (winner?.sign === myClaim.sign) s.seat = s.claiming;
				else if (winner) s.claiming = undefined; // someone else got it: try again below
				else return done({ step: "claiming" }); // our write is not visible yet
			}
			if (s.seat === undefined) {
				if (s.role === "creator") {
					if (claimOf(docs, 1)) return done({ step: "stopped", reason: "This wallet already has a creator." });
					s.claiming = 1;
					writes.push({ path: "seat/1", body: myClaim }, { path: "params", body: s.params });
					return done({ step: "claiming" });
				}
				const params = paramsOf(docs);
				if (!params) return done({ step: "waiting-for-members", joined: 0, total: 0 });
				let free = 0;
				for (let i = 2; i <= params.total; i++) if (!claimOf(docs, i)) { free = i; break; }
				if (!free) return done({ step: "stopped", reason: "This wallet is already full." });
				s.claiming = free;
				writes.push({ path: `seat/${free}`, body: myClaim });
				return done({ step: "claiming" });
			}
		}
		const me = s.seat!;
		// A seated teammate saw a code that did not match: nobody goes on (their share will never come).
		// A device that already has its key is past this point; a late note does not undo it.
		for (const d of s.key ? [] : docs) {
			const m = /^stop\/(\d+)$/.exec(d.path);
			const who = m && d.by === Number(m[1]) && d.by !== me ? claimOf(docs, d.by) : undefined;
			if (who) {
				s.stopped = `${who.name.slice(0, 40)} saw a code that did not match on their screen, so setup stopped for everyone. Someone else may have your invite link. Make a new wallet and share the new link privately.`;
				return done({ step: "stopped", reason: s.stopped });
			}
		}

		// 2. Everyone joins.
		const params = paramsOf(docs);
		if (!params) return done({ step: "waiting-for-members", joined: 0, total: 0 });
		// A repaired device has everything already (checked when it was rebuilt).
		if (s.repaired && s.key && s.viewKey && s.groupKey) {
			return done({ step: "ready", groupKey: [BigInt(`0x${s.groupKey[0]}`), BigInt(`0x${s.groupKey[1]}`)], viewKey: BigInt(s.viewKey), seat: me, params });
		}
		if (s.role === "joiner") s.params = params;
		const seats = Array.from({ length: params.total }, (_, k) => k + 1);
		const joined = seats.filter((i) => claimOf(docs, i));
		if (joined.length < params.total) return done({ step: "waiting-for-members", joined: joined.length, total: params.total });

		// 3. Confirm every teammate's code.
		const others = seats.filter((i) => i !== me);
		const pending = others.filter((i) => !s.confirmed.includes(i));
		if (pending.length) {
			const choices = { ...s.choices };
			for (const i of pending) choices[i] ??= decoys(seatCode(s.walletId, i, claimOf(docs, i)!));
			s.choices = choices;
			return done({
				step: "check-codes",
				myCode: seatCode(s.walletId, me, myClaim),
				pending: pending.map((i) => ({ seat: i, name: claimOf(docs, i)!.name, choices: choices[i]! })),
			});
		}

		// 4. Round 1: publish commitments.
		if (!s.round1) {
			const r1 = dkgRound1({ address: `conclave/v1/seat/${me}`, threshold: params.threshold, total: params.total });
			s.round1 = serializeDkgRound1(r1);
			writes.push({ path: `dkg/${me}/r1`, body: s.round1.public });
		}

		// 5. Round 2: once every round 1 is in, send each seat its share in a box.
		const r1s = new Map(others.map((i) => [i, round1Of(docs, i)]));
		if ([...r1s.values()].some((r) => !r)) return done({ step: "generating" });
		const mine = deserializeDkgRound1(s.round1);
		if (!s.sharesSent) {
			const packages = dkgRound2({ myRound1Secret: mine.secret, othersRound1Public: [...r1s.values()] as DKG_Round1[] });
			for (const i of others) {
				const pkg = packages[idHex(i)];
				if (!pkg) throw new Error(`no share computed for seat ${i}`);
				const box = sealTo(hexToBytes(claimOf(docs, i)!.box), utf8ToBytes(JSON.stringify({ identifier: pkg.identifier, signingShare: bytesToHex(pkg.signingShare) })), `${s.walletId}/dkg/${me}/r2/${i}`);
				writes.push({ path: `dkg/${me}/r2/${i}`, body: bytesToHex(box) });
			}
			s.sharesSent = true;
		}

		// 6. The creator sends the view key to every confirmed teammate.
		if (s.role === "creator" && !s.viewSent) {
			for (const i of others) {
				const box = sealTo(hexToBytes(claimOf(docs, i)!.box), utf8ToBytes(s.viewKey!), `${s.walletId}/view/${i}`);
				writes.push({ path: `view/${i}`, body: bytesToHex(box) });
			}
			s.viewSent = true;
		}

		// 7. Round 3: compute this seat's key from everyone's shares.
		const myBox = { secret: hexToBytes(s.boxSecret), publicKey: hexToBytes(s.boxPublic) };
		if (!s.viewKey) {
			const v = docAt(docs, `view/${me}`);
			if (v?.by !== 1) return done({ step: "generating" });
			s.viewKey = new TextDecoder().decode(openBox(myBox, hexToBytes(v.body as string), `${s.walletId}/view/${me}`));
		}
		if (!s.key) {
			const shares = [];
			for (const i of others) {
				const d = docAt(docs, `dkg/${i}/r2/${me}`);
				if (!d || d.by !== i) return done({ step: "generating" });
				let pkg: { identifier: string; signingShare: string };
				try {
					pkg = JSON.parse(new TextDecoder().decode(openBox(myBox, hexToBytes(d.body as string), `${s.walletId}/dkg/${i}/r2/${me}`)));
				} catch {
					throw new Error(`The share from seat ${i} could not be opened.`);
				}
				if (pkg.identifier !== idHex(i)) throw new Error(`Seat ${i} sent a share under another seat's name.`);
				shares.push({ identifier: pkg.identifier, signingShare: hexToBytes(pkg.signingShare) });
			}
			let key: ReturnType<typeof dkgRound3>;
			try {
				// Round 3 checks caches that round 2 leaves on the in-memory secret
				// (the round-1 transcript). Our secret was reloaded from saved state,
				// so rebuild them: round 2 is deterministic for a given secret.
				const fresh = deserializeDkgRound1(s.round1!);
				const othersR1 = [...r1s.values()] as DKG_Round1[];
				dkgRound2({ myRound1Secret: fresh.secret, othersRound1Public: othersR1 });
				key = dkgRound3({ myRound1Secret: fresh.secret, othersRound1Public: othersR1, othersRound2Public: shares });
			} catch (e) {
				throw new Error(`A teammate's share does not match their published commitment (${(e as Error).message}).`);
			}
			s.key = serializeDkgRound3(key);
			// The round-1 secret is no longer needed; drop it.
			s.round1 = { ...s.round1, secret: { ...s.round1.secret, coefficients: undefined } };
			const pt = babyjubjub.Point.fromBytes(key.public.commitments[0] as Uint8Array).toAffine();
			s.groupKey = [pt.x.toString(16), pt.y.toString(16)];
			writes.push({ path: `done/${me}`, body: { groupKey: s.groupKey } });
		}

		// 8. Everyone must have computed the same group key.
		for (const i of others) {
			const d = docAt(docs, `done/${i}`);
			if (!d || d.by !== i) return done({ step: "generating" });
			const theirs = (d.body as { groupKey: [string, string] }).groupKey;
			if (theirs[0] !== s.groupKey![0] || theirs[1] !== s.groupKey![1]) {
				throw new Error(`Seat ${i} computed a different team key.`);
			}
		}
		return done({
			step: "ready",
			groupKey: [BigInt(`0x${s.groupKey![0]}`), BigInt(`0x${s.groupKey![1]}`)],
			viewKey: BigInt(s.viewKey!),
			seat: me,
			params,
		});
	} catch (e) {
		s = { ...s, stopped: (e as Error).message };
		return { state: s, writes: [], status: { step: "stopped", reason: s.stopped! } };
	}
}

/** This seat's signing key, once setup is ready. */
export function signingKey(state: SetupState) {
	if (!state.key) throw new Error("setup is not finished");
	return deserializeDkgRound3(state.key);
}

function randomField(): bigint {
	// Below the BN254 field: 31 random bytes.
	const b = crypto.getRandomValues(new Uint8Array(31));
	return BigInt(`0x${bytesToHex(b)}`);
}

