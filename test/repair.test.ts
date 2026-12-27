// Repairing a lost member's share: any t other members rebuild exactly the same
// share, checked against the member's public verifying share.
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { repairStep1, repairStep2, repairStep3 } from "../src/core/repair";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { idHex } from "../src/core/setup";
import { makeWallet } from "./teams";

const quiet = { info() {}, warn() {}, error() {} } as never;

async function team(total: number, threshold: number) {
	const sessions = await makeWallet(createRelay(memoryStore(), quiet), total, threshold);
	const keys = sessions.map((s) => s.state.key!);
	return { keys, verifying: keys[0]!.public.verifyingShares };
}

function repair(keys: { secret: { identifier: string; signingShare: string } }[], helperSeats: number[], lostSeat: number) {
	const helpers = helperSeats.map(idHex);
	const lost = idHex(lostSeat);
	const step1 = helperSeats.map((s) => repairStep1(helpers, idHex(s), Uint8Array.from(Buffer.from(keys[s - 1]!.secret.signingShare, "hex")), lost));
	return helpers.map((h) => repairStep2(step1.map((parts) => parts[h]!)));
}

describe("share repair", () => {
	it.each([
		[3, 2, [1, 2], 3],
		[3, 2, [3, 1], 2],
		[5, 3, [2, 4, 5], 1],
	])("%i members, %i to spend: helpers %j rebuild seat %i's exact share", async (total, threshold, helperSeats, lost) => {
		const { keys, verifying } = await team(total, threshold);
		const sigmas = repair(keys, helperSeats, lost);
		expect(bytesToHex(repairStep3(sigmas, idHex(lost), verifying))).toBe(keys[lost - 1]!.secret.signingShare);
	});

	it("too few helpers, or a changed part, gives a share that fails the check", async () => {
		const { keys, verifying } = await team(3, 2);
		expect(() => repairStep3(repair(keys, [1], 3), idHex(3), verifying)).toThrow(/does not match/);
		const sigmas = repair(keys, [1, 2], 3);
		sigmas[0] = sigmas[1]!;
		expect(() => repairStep3(sigmas, idHex(3), verifying)).toThrow(/does not match/);
	});

	it("no single part or sum reveals the lost share, and parts differ every time", async () => {
		const { keys } = await team(3, 2);
		const a = repair(keys, [1, 2], 3);
		const b = repair(keys, [1, 2], 3);
		expect(a).not.toEqual(b);
		for (const x of [...a, ...b]) expect(x).not.toBe(keys[2]!.secret.signingShare);
	});

	it("refuses a helper list with the lost member in it, or twice the same helper", () => {
		const share = new Uint8Array(32).fill(1);
		expect(() => repairStep1([idHex(1), idHex(3)], idHex(1), share, idHex(3))).toThrow(/own share/);
		expect(() => repairStep1([idHex(1), idHex(1)], idHex(1), share, idHex(3))).toThrow(/twice/);
	});
});
