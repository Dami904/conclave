// The guards around repairing a device, each with a test that fails without it.
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { newBoxKey } from "../src/core/box";
import { repairStep1 } from "../src/core/repair";
import { boxKeyOf, finishRepair, helperWrites, repairViews, requestId, splitFor } from "../src/core/repairFlow";
import { newSeatKey, seal } from "../src/core/seal";
import { idHex } from "../src/core/setup";
import { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { makeWallet } from "./teams";

const quiet = { info() {}, error() {} };

async function team3of2() {
	const team = await makeWallet(createRelay(memoryStore(), quiet), 3, 2);
	/** A new device's request for `seat` (signed with its new key). */
	const request = async (seat: number) => {
		const sign = newSeatKey();
		const box = newBoxKey();
		const pending = { walletId: team.keys.walletId, seat, signSecret: bytesToHex(sign.secret), signPublic: bytesToHex(sign.publicKey), boxSecret: bytesToHex(box.secret), boxPublic: bytesToHex(box.publicKey) };
		const rid = requestId(pending.signPublic);
		const path = `repair/${seat}/${rid}/request`;
		const put = () => team.client.put(path, seal(team.keys, path, seat, sign.secret, { name: "new", sign: pending.signPublic, box: pending.boxPublic }));
		return { pending, rid, put, sign };
	};
	const approve = (by: number, seat: number, rid: string) => team[by - 1]!.write(`repair/${seat}/${rid}/approve/${by}`, { rid });
	/** Does every member still accept documents from seat 3's original device? */
	const oldSeat3Works = async (tag: string) => {
		await team[2]!.write(`spend/${tag}/refused/3`, { reason: "old device" });
		await team[0]!.refresh();
		return team[0]!.docs.some((d) => d.path === `spend/${tag}/refused/3`);
	};
	const runner = (k: number) => new WalletRunner(team[k]!, { nonces: {} }, () => {}, {} as never, true);
	return { team, request, approve, oldSeat3Works, runner };
}

describe("repair guards", () => {
	it("the lost seat cannot approve its own repair (old device + one member is not enough)", async () => {
		const { team, request, approve, oldSeat3Works } = await team3of2();
		const r = await request(3);
		await r.put();
		await approve(3, 3, r.rid);
		await approve(1, 3, r.rid);
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2)[0]!.helpers).toBeUndefined();
		expect(await oldSeat3Works("aaaaaaaaaaaa")).toBe(true);
	});

	it("approvals written before their request count for nothing", async () => {
		const { team, request, approve, oldSeat3Works } = await team3of2();
		const r = await request(3);
		await approve(1, 3, r.rid); // too early
		await r.put();
		await approve(2, 3, r.rid);
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2)[0]!.approvers).toEqual([2]);
		expect(await oldSeat3Works("bbbbbbbbbbbb")).toBe(true);
	});

	it("refuses requests that are not bound to their key and seat", async () => {
		const { team, request } = await team3of2();
		const a = await request(3);
		const other = newSeatKey();
		// Signed by a different key than the one it asks for.
		const p1 = `repair/3/${a.rid}/request`;
		await team.client.put(p1, seal(team.keys, p1, 3, other.secret, { name: "x", sign: a.pending.signPublic, box: a.pending.boxPublic }));
		// A request id that is not the hash of its key.
		const b = await request(3);
		const p2 = `repair/3/${"0".repeat(16)}/request`;
		await team.client.put(p2, seal(team.keys, p2, 3, b.sign.secret, { name: "x", sign: b.pending.signPublic, box: b.pending.boxPublic }));
		// Seat 2's request placed at seat 3's path.
		const c = await request(2);
		const p3 = `repair/3/${c.rid}/request`;
		await team.client.put(p3, seal(team.keys, p3, 2, c.sign.secret, { name: "x", sign: c.pending.signPublic, box: c.pending.boxPublic }));
		await team[0]!.refresh();
		for (const p of [p1, p2, p3]) {
			expect(team[0]!.docs.some((d) => d.path === p)).toBe(false);
			expect(team[0]!.rejected.some((x) => x.path === p)).toBe(true);
		}
		expect(repairViews(team[0]!.docs, 2)).toEqual([]);
	});

	it("approveRepair refuses the member's own seat, unknown and conflicting requests", async () => {
		const { team, request, runner } = await team3of2();
		const one = runner(0);
		const a = await request(3);
		await expect(one.approveRepair(3, a.rid)).rejects.toThrow(/no such repair request/);
		await a.put();
		await expect(one.approveRepair(1, a.rid)).rejects.toThrow(/own seat/);
		const b = await request(3);
		await b.put();
		await expect(one.approveRepair(3, a.rid)).rejects.toThrow(/more than one request/);
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2).every((v) => v.conflict)).toBe(true);
	});

	it("a helper that crashes between its writes sends the same parts on retry, and the share still comes out exact", async () => {
		const { team, request, approve } = await team3of2();
		const r = await request(3);
		await r.put();
		await approve(1, 3, r.rid);
		await approve(2, 3, r.rid);
		await team[0]!.refresh();
		const first = helperWrites(team[0]!.state, team[0]!.docs, 2).writes;
		expect(first.length).toBe(2);
		await team[0]!.writeChecked(first[0]!.path, first[0]!.body); // then "crashes"
		for (let pass = 0; pass < 3; pass++) {
			for (const s of team.slice(0, 2)) {
				await s.refresh();
				for (const w of helperWrites(s.state, s.docs, 2).writes) await s.writeChecked(w.path, w.body);
			}
		}
		const reader = new SetupSession(team.client, team.keys, { ...team[2]!.state, seat: undefined, key: undefined, seatKeys: undefined });
		await reader.refresh();
		expect(finishRepair(r.pending, reader.docs, 2)!.key!.secret.signingShare).toBe(team[2]!.state.key!.secret.signingShare);
	});

	it("derives split parts from the repair and helper set, never reusing them across different splits", () => {
		const share = new Uint8Array(32);
		share[0] = 7; // little-endian 7, a valid scalar
		expect(splitFor([1, 2], 1, share, 3, "ab".repeat(8))).toEqual(splitFor([1, 2], 1, share, 3, "ab".repeat(8)));
		const a = splitFor([1, 2], 1, share, 3, "ab".repeat(8));
		const b = splitFor([2, 1], 1, share, 3, "ab".repeat(8));
		expect(a[idHex(2)]).not.toBe(b[idHex(2)]);
		const fixed = () => 5n;
		expect(repairStep1([idHex(1), idHex(2)], idHex(1), share, idHex(3), fixed)).toEqual(repairStep1([idHex(1), idHex(2)], idHex(1), share, idHex(3), fixed));
	});

	it("a bad part for one repair is reported, not thrown, and another repair still goes ahead", async () => {
		const { team, request, approve } = await team3of2();
		const r = await request(3);
		await r.put();
		await approve(1, 3, r.rid);
		await approve(2, 3, r.rid);
		// Seat 2 writes garbage into its part for seat 1.
		await team[1]!.write(`repair/3/${r.rid}/part/2/1`, "00".repeat(80));
		await team[0]!.refresh();
		await team[0]!.refresh();
		for (const w of helperWrites(team[0]!.state, team[0]!.docs, 2).writes) await team[0]!.writeChecked(w.path, w.body);
		await team[0]!.refresh();
		const out = helperWrites(team[0]!.state, team[0]!.docs, 2);
		expect(out.failed).toEqual([{ seat: 3, rid: r.rid, error: "the part from seat 2 could not be opened" }]);
	});

	it("tells the new device when helpers sent different copies of the wallet", async () => {
		const { team, request, approve } = await team3of2();
		const r = await request(3);
		await r.put();
		await approve(1, 3, r.rid);
		await approve(2, 3, r.rid);
		const liar = { ...team[1]!.state, viewKey: "123" };
		for (let pass = 0; pass < 2; pass++) {
			for (const [k, s] of team.slice(0, 2).entries()) {
				await s.refresh();
				for (const w of helperWrites(k === 1 ? liar : s.state, s.docs, 2).writes) await s.writeChecked(w.path, w.body);
			}
		}
		const reader = new SetupSession(team.client, team.keys, { ...team[2]!.state, seat: undefined, key: undefined, seatKeys: undefined });
		await reader.refresh();
		expect(() => finishRepair(r.pending, reader.docs, 2)).toThrow(/different copies/);
	});

	it("a withdrawn request stops counting, so a fresh one is not a conflict and can complete", async () => {
		const { team, request, approve, oldSeat3Works } = await team3of2();
		const a = await request(3);
		await a.put();
		await approve(1, 3, a.rid);
		// The new device starts over: it withdraws its first request, signed with that request's key.
		const wp = `repair/3/${a.rid}/withdraw`;
		await team.client.put(wp, seal(team.keys, wp, 3, a.sign.secret, { rid: a.rid }));
		// Someone else cannot withdraw it: seat 3's old device signs with the old key.
		const b = await request(3);
		await b.put();
		const forged = `repair/3/${b.rid}/withdraw`;
		await team[2]!.write(forged, { rid: b.rid });
		await approve(2, 3, a.rid); // would have completed the withdrawn request
		await team[0]!.refresh();
		expect(team[0]!.rejected.some((x) => x.path === forged)).toBe(true);
		const views = repairViews(team[0]!.docs, 2);
		expect(views.map((v) => v.rid)).toEqual([b.rid]);
		expect(views[0]!.conflict).toBe(false);
		expect(await oldSeat3Works("dddddddddddd")).toBe(true);
		await approve(1, 3, b.rid);
		await approve(2, 3, b.rid);
		expect(await oldSeat3Works("eeeeeeeeeeee")).toBe(false);
	});

	it("members can reject an orphaned or hostile request, which clears the conflict so the real one completes", async () => {
		const { team, request, approve, oldSeat3Works } = await team3of2();
		const orphan = await request(3); // its key is lost (or it was posted by a thief)
		await orphan.put();
		const real = await request(3);
		await real.put();
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2).every((v) => v.conflict)).toBe(true);
		// The lost seat itself cannot reject, and a reject before its request counts for nothing.
		const early = await request(3);
		await team[1]!.write(`repair/3/${early.rid}/reject/2`, { rid: early.rid });
		await early.put();
		await team[2]!.write(`repair/3/${orphan.rid}/reject/3`, { rid: orphan.rid });
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2).map((v) => v.rid).sort()).toEqual([orphan.rid, real.rid, early.rid].sort());
		// n - t = 1 other member rejecting is enough: the orphan can never reach two approvals.
		await team[0]!.write(`repair/3/${orphan.rid}/reject/1`, { rid: orphan.rid });
		await team[0]!.write(`repair/3/${early.rid}/reject/1`, { rid: early.rid });
		await team[0]!.refresh();
		const views = repairViews(team[0]!.docs, 2);
		expect(views.map((v) => [v.rid, v.conflict])).toEqual([[real.rid, false]]);
		// A rejected request cannot complete even if enough approvals arrive later.
		await approve(1, 3, orphan.rid);
		await approve(2, 3, orphan.rid);
		expect(await oldSeat3Works("ffffffffffff")).toBe(true);
		await approve(1, 3, real.rid);
		await approve(2, 3, real.rid);
		expect(await oldSeat3Works("aaaaaaaabbbb")).toBe(false);
	});

	it("rejectRepair refuses the member's own seat and a finished repair, and clears a conflict", async () => {
		const { request, approve, runner } = await team3of2();
		const one = runner(0);
		const a = await request(3);
		await a.put();
		const b = await request(3);
		await b.put();
		await expect(one.rejectRepair(1, a.rid)).rejects.toThrow(/own seat/);
		await one.rejectRepair(3, a.rid);
		await one.approveRepair(3, b.rid); // no longer a conflict
		await approve(2, 3, b.rid);
		await expect(one.rejectRepair(3, b.rid)).rejects.toThrow(/enough approvals/);
	});

	it("a withdraw after the request completed changes nothing", async () => {
		const { team, request, approve, oldSeat3Works } = await team3of2();
		const a = await request(3);
		await a.put();
		await approve(1, 3, a.rid);
		await approve(2, 3, a.rid);
		const wp = `repair/3/${a.rid}/withdraw`;
		await team.client.put(wp, seal(team.keys, wp, 3, a.sign.secret, { rid: a.rid }));
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2).map((v) => v.rid)).toEqual([a.rid]);
		expect(await oldSeat3Works("ccccccccdddd")).toBe(false);
		expect(bytesToHex(team[0]!.seatKeysOf(3).current!)).toBe(a.pending.signPublic);
	});

	it("a rejection after the request completed changes nothing", async () => {
		const { team, request, approve, oldSeat3Works } = await team3of2();
		const a = await request(3);
		await a.put();
		await approve(1, 3, a.rid);
		await approve(2, 3, a.rid);
		await team[0]!.write(`repair/3/${a.rid}/reject/1`, { rid: a.rid });
		await team[1]!.write(`repair/3/${a.rid}/reject/2`, { rid: a.rid });
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2).map((v) => [v.rid, v.helpers])).toEqual([[a.rid, [1, 2]]]);
		expect(await oldSeat3Works("eeeeeeeeffff")).toBe(false);
		expect(bytesToHex(team[0]!.seatKeysOf(3).current!)).toBe(a.pending.signPublic);
	});

	it("with two finished repairs of one seat, the later one holds both its signing and box keys", async () => {
		const { team, request, approve } = await team3of2();
		const a = await request(3);
		await a.put();
		await approve(1, 3, a.rid);
		await approve(2, 3, a.rid);
		const b = await request(3);
		await b.put();
		await approve(1, 3, b.rid);
		await approve(2, 3, b.rid);
		await team[0]!.refresh();
		expect(boxKeyOf(team[0]!.docs, 2, 3)).toBe(b.pending.boxPublic);
		expect(bytesToHex(team[0]!.seatKeysOf(3).current!)).toBe(b.pending.signPublic);
	});

	it("a checked write refuses a slot someone else holds, and accepts its own retry", async () => {
		const { team } = await team3of2();
		await team[1]!.write("repair/3/0123456789abcdef/approve/1", { squat: true });
		await expect(team[0]!.writeChecked("repair/3/0123456789abcdef/approve/1", { rid: "x" })).rejects.toThrow(/someone else's/);
		await team[0]!.writeChecked("spend/cccccccccccc/refused/1", { reason: "a" });
		expect(await team[0]!.writeChecked("spend/cccccccccccc/refused/1", { reason: "a" })).toBe("same");
		// A different document of ours in that slot is not "the same" (a lost change otherwise)…
		await expect(team[0]!.writeChecked("spend/cccccccccccc/refused/1", { reason: "b" })).rejects.toThrow(/someone else's/);
		// …unless the caller says any of its own documents there means the same thing.
		expect(await team[0]!.writeChecked("spend/cccccccccccc/refused/1", { reason: "b" }, { anyOfMine: true })).toBe("same");
	});
});
