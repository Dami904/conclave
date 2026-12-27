// Repairing a member's lost device over the relay (the maths is in repair.ts).
//
//   repair/<seat>/<rid>/request            the new device, signed with its NEW key: { name, sign, box }
//                                           (rid = first 16 hex of sha256(sign), so the slot is bound to the key)
//   repair/<seat>/<rid>/approve/<h>        member h, after comparing the code with the person: { rid }
//   repair/<seat>/<rid>/part/<i>/<j>       helper i to helper j, sealed to j's box key
//   repair/<seat>/<rid>/sum/<j>            helper j to the new device, sealed to its box key:
//                                           { sigma, wallet } (wallet = the public state it needs)
//   repair/<seat>/<rid>/withdraw           the new device gives up this request (signed with its key);
//                                           an unfinished request then stops counting
//   repair/<seat>/<rid>/reject/<h>         member h says this request is not the person's (code
//                                           mismatch, or an orphan); at total - threshold rejects it
//                                           could never be approved, so it stops counting too
//
// Once `threshold` members other than the seat approved, the first `threshold`
// of them (in relay order) are the helpers, and every device accepts the new
// signing key for that seat from then on (relayClient.ts); the old device's
// later documents are refused. Approvals written before their request are
// ignored, here and there alike. A request is approved by people, not by code:
// approving an impostor's request gives them that member's share, so two open
// requests for one seat are shown as a conflict and neither can be approved.
import { canonical } from "./canonical";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { openBox, sealTo } from "./box";
import { repairStep1, repairStep2, repairStep3 } from "./repair";
import { type Doc, type SetupState, type WalletParams, idHex } from "./setup";

export interface RepairRequest {
	name: string;
	sign: string;
	box: string;
}
/** What helpers give the new device besides its share; every helper must give the same. */
export interface RepairedWallet {
	params: WalletParams;
	groupKey: [string, string];
	viewKey: string;
	keyPublic: NonNullable<SetupState["key"]>["public"];
}
export interface RepairView {
	seat: number;
	rid: string;
	request: RepairRequest;
	approvers: number[];
	rejecters: number[];
	/** Set once enough members approved. */
	helpers?: number[];
	parts: Map<string, string>;
	sums: Map<number, string>;
	/** Position (in relay order) of the approval that completed it; the latest completed one holds the seat's keys. */
	completedAt?: number;
	/** Another request for the same seat is open at the same time: approve neither until one is dropped. */
	conflict?: boolean;
}


export const requestId = (signPublicHex: string) => bytesToHex(sha256(hexToBytes(signPublicHex))).slice(0, 16);

/**
 * Twelve digits both sides compare out loud (about 40 bits): they change with the wallet,
 * seat and new keys. Matching a code by trying keys would take about 2^40 attempts, and a
 * second request for the same seat is flagged as a conflict anyway.
 */
export function repairCode(walletId: string, seat: number, request: Pick<RepairRequest, "sign" | "box">): string {
	const h = sha256(utf8ToBytes(`conclave/v1/repair-code|${walletId}|${seat}|${request.sign}|${request.box}`));
	let n = 0n;
	for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(h[i]!);
	const d = String(n % 1_000_000_000_000n).padStart(12, "0");
	return `${d.slice(0, 4)} ${d.slice(4, 8)} ${d.slice(8)}`;
}

const label = (walletId: string, path: string) => `${walletId}/${path}`;

/** Every repair the relay shows, in relay order. */
export function repairViews(docs: readonly Doc[], threshold: number): RepairView[] {
	const views = new Map<string, RepairView>();
	const params = docs.find((d) => d.path === "params" && d.by === 1)?.body as { total?: unknown } | undefined;
	const rejectsNeeded = Math.max(1, (Number(params?.total) || threshold + 1) - threshold);
	for (const [index, d] of docs.entries()) {
		const m = /^repair\/([1-9]\d?)\/([0-9a-f]{16})\/(request|withdraw|reject\/[1-9]\d?|approve\/([1-9]\d?)|part\/([1-9]\d?)\/([1-9]\d?)|sum\/([1-9]\d?))$/.exec(d.path);
		if (!m) continue;
		const seat = Number(m[1]);
		const rid = m[2]!;
		const k = `${seat}/${rid}`;
		if (m[3] === "request") {
			const b = d.body as RepairRequest;
			if (d.by !== seat || typeof b?.sign !== "string" || requestId(b.sign) !== rid || views.has(k)) continue;
			views.set(k, { seat, rid, request: { name: String(b.name ?? "").slice(0, 24), sign: b.sign, box: String(b.box) }, approvers: [], rejecters: [], parts: new Map(), sums: new Map() });
			continue;
		}
		const v = views.get(k);
		if (!v) continue;
		if (m[3]!.startsWith("reject/")) {
			const h = Number(m[3]!.slice(7));
			if (d.by !== h || h === seat || v.rejecters.includes(h)) continue;
			v.rejecters.push(h);
			if (!v.helpers && v.rejecters.length >= rejectsNeeded) views.delete(k);
			continue;
		}
		if (m[3] === "withdraw") {
			// Checked against the request's key on reading (relayClient.ts); a finished repair stays.
			if (d.by === seat && !v.helpers) views.delete(k);
			continue;
		}
		if (m[4]) {
			const h = Number(m[4]);
			if (d.by !== h || h === seat || v.approvers.includes(h)) continue;
			v.approvers.push(h);
			if (!v.helpers && v.approvers.length >= threshold) {
				v.helpers = v.approvers.slice(0, threshold);
				v.completedAt = index;
			}
		} else if (m[5]) {
			if (d.by !== Number(m[5])) continue;
			v.parts.set(`${m[5]}/${m[6]}`, String(d.body));
		} else if (m[7]) {
			if (d.by !== Number(m[7])) continue;
			v.sums.set(Number(m[7]), String(d.body));
		}
	}
	const all = [...views.values()];
	for (const v of all) v.conflict = !v.helpers && all.some((o) => o !== v && o.seat === v.seat && !o.helpers);
	return all;
}

/** The box key a seat uses now: its newest finished repair's, or its seat claim's. */
export function boxKeyOf(docs: readonly Doc[], threshold: number, seat: number): string | undefined {
	// The same order relayClient.ts uses for the signing key: the request whose approvals completed last.
	const repaired = repairViews(docs, threshold)
		.filter((v) => v.seat === seat && v.completedAt !== undefined)
		.sort((a, b) => a.completedAt! - b.completedAt!);
	if (repaired.length) return repaired.at(-1)!.request.box;
	const claim = docs.find((d) => d.path === `seat/${seat}` && d.by === seat)?.body as { box?: string } | undefined;
	return claim?.box;
}

/**
 * This helper's split. Its random parts are derived from its share and the repair (seat,
 * request and the exact helper set), so a retry after a crash writes the same parts, and
 * no two different splits ever share random parts (which would reveal the share).
 */
export const splitFor = (helpers: number[], me: number, share: Uint8Array, lost: number, rid: string) =>
	repairStep1(helpers.map(idHex), idHex(me), share, idHex(lost), (h) =>
		BigInt(`0x${bytesToHex(hkdf(sha256, share, utf8ToBytes(`${lost}/${rid}/${helpers.join(",")}/${h}`), utf8ToBytes("conclave/v1/repair-split"), 48))}`),
	);

export interface RepairFailure {
	seat: number;
	rid: string;
	error: string;
}

/**
 * What this member's device writes for repairs it helps with (approvals are the member's
 * own act). A repair whose documents cannot be used is reported in `failed` and skipped;
 * it never stops the others or the wallet.
 */
export function helperWrites(state: SetupState, docs: readonly Doc[], threshold: number): { writes: { path: string; body: unknown }[]; failed: RepairFailure[] } {
	const me = state.seat;
	const writes: { path: string; body: unknown }[] = [];
	const failed: RepairFailure[] = [];
	if (me === undefined || !state.key || !state.viewKey || !state.groupKey || !state.params) return { writes, failed };
	const myBox = { secret: hexToBytes(state.boxSecret), publicKey: hexToBytes(state.boxPublic) };
	const share = hexToBytes(state.key.secret.signingShare);
	for (const v of repairViews(docs, threshold)) {
		if (!v.helpers?.includes(me)) continue;
		try {
			writes.push(...writesFor(v, state, me, docs, threshold, myBox, share));
		} catch (e) {
			failed.push({ seat: v.seat, rid: v.rid, error: (e as Error).message });
		}
	}
	return { writes, failed };
}

function writesFor(
	v: RepairView,
	state: SetupState,
	me: number,
	docs: readonly Doc[],
	threshold: number,
	myBox: { secret: Uint8Array; publicKey: Uint8Array },
	share: Uint8Array,
): { path: string; body: unknown }[] {
	const writes: { path: string; body: unknown }[] = [];
	const helpers = v.helpers!;
	const base = `repair/${v.seat}/${v.rid}`;
	// Step 1: one part for each helper, sealed to it.
	if (helpers.some((j) => !v.parts.has(`${me}/${j}`))) {
		const parts = splitFor(helpers, me, share, v.seat, v.rid);
		for (const j of helpers) {
			if (v.parts.has(`${me}/${j}`)) continue;
			const to = boxKeyOf(docs, threshold, j);
			if (!to) throw new Error(`no box key for helper seat ${j}`);
			const path = `${base}/part/${me}/${j}`;
			writes.push({ path, body: bytesToHex(sealTo(hexToBytes(to), utf8ToBytes(parts[idHex(j)]!), label(state.walletId, path))) });
		}
	}
	// Step 2: once every helper's part for me is in, give the sum to the new device.
	if (!v.sums.has(me) && helpers.every((i) => v.parts.has(`${i}/${me}`))) {
		const mine = helpers.map((i) => {
			const path = `${base}/part/${i}/${me}`;
			try {
				return new TextDecoder().decode(openBox(myBox, hexToBytes(v.parts.get(`${i}/${me}`)!), label(state.walletId, path)));
			} catch {
				throw new Error(`the part from seat ${i} could not be opened`);
			}
		});
		const wallet: RepairedWallet = { params: state.params!, groupKey: state.groupKey!, viewKey: state.viewKey!, keyPublic: state.key!.public };
		const path = `${base}/sum/${me}`;
		const body = utf8ToBytes(JSON.stringify({ sigma: repairStep2(mine), wallet }));
		writes.push({ path, body: bytesToHex(sealTo(hexToBytes(v.request.box), body, label(state.walletId, path))) });
	}
	return writes;
}

/** The new device's side: once every helper's sum is in, its rebuilt state (checked), else undefined. */
export function finishRepair(
	pending: { walletId: string; seat: number; signSecret: string; signPublic: string; boxSecret: string; boxPublic: string },
	docs: readonly Doc[],
	threshold: number,
): SetupState | undefined {
	const rid = requestId(pending.signPublic);
	const v = repairViews(docs, threshold).find((x) => x.seat === pending.seat && x.rid === rid);
	if (!v?.helpers || v.helpers.some((j) => !v.sums.has(j))) return undefined;
	const myBox = { secret: hexToBytes(pending.boxSecret), publicKey: hexToBytes(pending.boxPublic) };
	const got = v.helpers.map((j) => {
		const path = `repair/${v.seat}/${rid}/sum/${j}`;
		return JSON.parse(new TextDecoder().decode(openBox(myBox, hexToBytes(v.sums.get(j)!), label(pending.walletId, path)))) as { sigma: string; wallet: RepairedWallet };
	});
	const wallet = got[0]!.wallet;
	if (got.some((g) => canonical(g.wallet) !== canonical(wallet))) throw new Error("the helpers sent different copies of the wallet");
	const share = repairStep3(
		got.map((g) => g.sigma),
		idHex(pending.seat),
		wallet.keyPublic.verifyingShares,
	);
	const claim = docs.find((d) => d.path === `seat/${pending.seat}` && d.by === pending.seat)?.body as { name?: string } | undefined;
	const others = Array.from({ length: wallet.params.total }, (_, k) => k + 1).filter((s) => s !== pending.seat);
	return {
		walletId: pending.walletId,
		myName: String(claim?.name ?? v.request.name),
		role: "joiner",
		params: wallet.params,
		signSecret: pending.signSecret,
		boxSecret: pending.boxSecret,
		boxPublic: pending.boxPublic,
		seat: pending.seat,
		choices: {},
		confirmed: others,
		sharesSent: true,
		viewKey: wallet.viewKey,
		viewSent: true,
		key: { public: wallet.keyPublic, secret: { identifier: idHex(pending.seat), signingShare: bytesToHex(share) } },
		groupKey: wallet.groupKey,
		repaired: true,
	};
}
