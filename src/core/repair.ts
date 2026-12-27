// Repairing a lost member's key share (repairable threshold sharing, Laing and
// Stinson; the same steps as the ZF FROST "repairable" module). Any `t` other
// members ("helpers") rebuild the lost member's exact share for their new device:
//   1. helper i computes delta_i = zeta_i * s_i, where zeta_i is i's Lagrange
//      coefficient over the helpers, evaluated at the lost member's identifier,
//      splits delta_i into t random parts, and gives one part to each helper;
//   2. helper j adds the parts it received (sigma_j) and gives sigma_j to the new device;
//   3. the new device adds the sigmas: that is the lost share. It checks it against
//      the member's public verifying share, which every member already holds.
// No helper learns the lost share or another helper's share. The group key, the
// receive address and every other member's share stay the same.
import { BASE, Fn } from "../../packages/frost-bjj/src/babyjubjub";
import { randomScalar } from "../../packages/frost-bjj/src/utils";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

type Scalar = bigint;
const id = (hex: string): Scalar => Fn.fromBytes(hexToBytes(hex));
const scalarHex = (s: Scalar) => bytesToHex(Fn.toBytes(s));
/** zeta_i: i's Lagrange coefficient over `helpers`, evaluated at `at`. */
function zeta(helpers: readonly Scalar[], i: Scalar, at: Scalar): Scalar {
	let num = Fn.ONE;
	let den = Fn.ONE;
	for (const x of helpers) {
		if (Fn.eql(x, i)) continue;
		num = Fn.mul(num, Fn.sub(at, x));
		den = Fn.mul(den, Fn.sub(i, x));
	}
	return Fn.div(num, den);
}

function checkSet(helpers: readonly string[], lost: string) {
	if (new Set(helpers).size !== helpers.length) throw new Error("a helper is listed twice");
	if (helpers.includes(lost)) throw new Error("the lost member cannot help repair their own share");
}

/**
 * Step 1, at helper `me`: one part for each helper (its own included), keyed by
 * identifier. `partFor` picks the random parts (all but the last); by default fresh
 * randomness, or something derived so a retry gives the same parts.
 */
export function repairStep1(helpers: readonly string[], me: string, myShare: Uint8Array, lost: string, partFor: (helper: string) => Scalar = () => randomScalar()): Record<string, string> {
	checkSet(helpers, lost);
	if (!helpers.includes(me)) throw new Error("this device is not one of the helpers");
	const delta = Fn.mul(zeta(helpers.map(id), id(me), id(lost)), Fn.fromBytes(myShare));
	const parts: Record<string, string> = {};
	let rest = delta;
	helpers.forEach((h, k) => {
		if (k === helpers.length - 1) {
			parts[h] = scalarHex(rest);
			return;
		}
		const part = Fn.create(partFor(h));
		rest = Fn.sub(rest, part);
		parts[h] = scalarHex(part);
	});
	return parts;
}

/** Step 2, at a helper: the sum of the parts it received (one from every helper). */
export function repairStep2(parts: readonly string[]): string {
	return scalarHex(parts.reduce((s, p) => Fn.add(s, Fn.fromBytes(hexToBytes(p))), Fn.ZERO));
}

/** Step 3, at the new device: the repaired share, checked against the member's verifying share. */
export function repairStep3(sigmas: readonly string[], lost: string, verifyingShares: Record<string, string>): Uint8Array {
	const s = sigmas.reduce((acc, p) => Fn.add(acc, Fn.fromBytes(hexToBytes(p))), Fn.ZERO);
	const expected = verifyingShares[lost];
	if (!expected || Fn.is0(s) || bytesToHex(BASE.multiply(s).toBytes()) !== expected) throw new Error("the repaired share does not match this member's public key share");
	return Fn.toBytes(s);
}
