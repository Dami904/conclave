// Repairing a lost device end to end through the relay: a new device asks, two
// members compare the code and approve, their devices rebuild the seat's exact
// share, the new device spends with it, and the old device's key is retired.
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { formatRepairLink, parseRepairLink } from "../src/core/invite";
import { finishRepair, helperWrites, repairCode, repairViews, requestId } from "../src/core/repairFlow";
import { newBoxKey } from "../src/core/box";
import { newSeatKey } from "../src/core/seal";
import { seal } from "../src/core/seal";
import { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { fakePool } from "./fakePool";
import { circuitHasher, loadCalc } from "./support";
import { makeWallet } from "./teams";

const quiet = { info() {}, error() {} };

async function lostSeat3() {
	const relay = createRelay(memoryStore(), quiet);
	const team = await makeWallet(relay, 3, 2);
	const sign = newSeatKey();
	const box = newBoxKey();
	const pending = {
		walletId: team.keys.walletId,
		seat: 3,
		signSecret: bytesToHex(sign.secret),
		signPublic: bytesToHex(sign.publicKey),
		boxSecret: bytesToHex(box.secret),
		boxPublic: bytesToHex(box.publicKey),
	};
	const rid = requestId(pending.signPublic);
	const ask = () =>
		team.client.put(`repair/3/${rid}/request`, seal(team.keys, `repair/3/${rid}/request`, 3, sign.secret, { name: "M3", sign: pending.signPublic, box: pending.boxPublic }));
	const approve = (seat: number) => team[seat - 1]!.write(`repair/3/${rid}/approve/${seat}`, { rid });
	const help = async () => {
		for (const s of team.slice(0, 2)) {
			await s.refresh();
			const { writes, failed } = helperWrites(s.state, s.docs, 2);
			expect(failed).toEqual([]);
			for (const w of writes) await s.writeChecked(w.path, w.body);
		}
	};
	return { team, pending, rid, ask, approve, help };
}

describe("repairing a lost device", () => {
	it("a repair link carries the wallet and the seat, and nothing else parses as one", () => {
		const secret = new Uint8Array(32).fill(5);
		const link = formatRepairLink("https://app.example/", { walletId: "0123456789abcdef0123456789abcdef", secret }, 3);
		expect(link).toMatch(/#repair=0123456789abcdef0123456789abcdef\.[A-Za-z0-9_-]{43}\.3$/);
		expect(parseRepairLink(link)).toEqual({ walletId: "0123456789abcdef0123456789abcdef", secret, seat: 3 });
		for (const bad of ["#repair=x", "#join=0123456789abcdef0123456789abcdef.AAAA", `${link}9`.replace(/\.3/, ".0")]) expect(() => parseRepairLink(bad)).toThrow();
	});

	it("two members approve, and the new device gets seat 3's exact share and wallet", async () => {
		const { team, pending, rid, ask, approve, help } = await lostSeat3();
		await ask();
		await team[0]!.refresh();
		const view = repairViews(team[0]!.docs, 2).find((v) => v.rid === rid)!;
		// Both sides compute the same code from what the relay shows.
		expect(repairCode(team.keys.walletId, 3, view.request)).toBe(repairCode(team.keys.walletId, 3, { sign: pending.signPublic, box: pending.boxPublic }));
		await approve(1);
		await help(); // one approval is not enough: nothing is written
		await team[0]!.refresh();
		expect(team[0]!.docs.some((d) => d.path.includes("/part/"))).toBe(false);
		await approve(2);
		await help();
		await help(); // retried: the same parts, no conflict
		const fresh = new SetupSession(team.client, team.keys, { ...team[2]!.state, seat: undefined, key: undefined, seatKeys: undefined });
		await fresh.refresh();
		const state = finishRepair(pending, fresh.docs, 2)!;
		expect(state.key!.secret.signingShare).toBe(team[2]!.state.key!.secret.signingShare);
		expect(state.groupKey).toEqual(team[2]!.state.groupKey);
		expect(state.viewKey).toBe(team[2]!.state.viewKey);
		const session = new SetupSession(team.client, team.keys, state);
		expect((await session.step()).step).toBe("ready");
	});

	it("the repaired device spends with a teammate; the old device's later documents are refused", async () => {
		const { team, pending, ask, approve, help } = await lostSeat3();
		await ask();
		await approve(1);
		await approve(2);
		await help();
		await help(); // the second pass sends the sums, once every part is in
		const repaired = new SetupSession(team.client, team.keys, { ...team[2]!.state, seat: undefined, key: undefined, seatKeys: undefined });
		await repaired.refresh();
		const session = new SetupSession(team.client, team.keys, finishRepair(pending, repaired.docs, 2)!);
		await session.step();

		// The old device writes after the key changed: everyone refuses it.
		await team[2]!.write("spend/aaaaaaaaaaaa/refused/3", { reason: "old device" });
		await team[0]!.refresh();
		expect(team[0]!.docs.some((d) => d.path === "spend/aaaaaaaaaaaa/refused/3")).toBe(false);
		expect(team[0]!.rejected.some((r) => r.path === "spend/aaaaaaaaaaaa/refused/3")).toBe(true);

		const [hasher, circuit] = await Promise.all([circuitHasher(), loadCalc("group_tx_2_2")]);
		const pool = fakePool(hasher, circuit);
		const one = new WalletRunner(team[0]!, { nonces: {} }, () => {}, pool.deps, true);
		const three = new WalletRunner(session, { nonces: {} }, () => {}, pool.deps, true);
		const id = await one.propose({ kind: "deposit", amount: STROOPS_PER_XLM });
		await one.approve(id);
		await three.approve(id);
		for (let r = 0; r < 4; r++) for (const x of [one, three]) await x.tick();
		await new Promise((r) => setTimeout(r, 200));
		await one.tick();
		expect(pool.state.submitted).toHaveLength(1);
	});

	it("a request with too few approvals changes nothing", async () => {
		const { team, rid, ask, approve, help } = await lostSeat3();
		await ask();
		await approve(1);
		await help();
		await team[2]!.write("spend/bbbbbbbbbbbb/refused/3", { reason: "still the real seat 3" });
		await team[0]!.refresh();
		expect(repairViews(team[0]!.docs, 2).find((v) => v.rid === rid)!.helpers).toBeUndefined();
		expect(team[0]!.docs.some((d) => d.path === "spend/bbbbbbbbbbbb/refused/3")).toBe(true);
	});
});

describe("after a repair, devices that load the wallet again", () => {
	it("still accept the original seat claim and keep refusing the old device", async () => {
		const { team, pending, ask, approve, help } = await lostSeat3();
		await ask();
		await approve(1);
		await approve(2);
		await help();
		await help();
		const loader = new SetupSession(team.client, team.keys, { ...team[2]!.state, seat: undefined, key: undefined, seatKeys: undefined });
		await loader.refresh();
		const state = finishRepair(pending, loader.docs, 2)!;
		const first = new SetupSession(team.client, team.keys, state);
		await first.step();
		await first.write("spend/cccccccccccc/refused/3", { reason: "new device" });
		await team[2]!.write("spend/dddddddddddd/refused/3", { reason: "old device" });
		// Reload both a teammate and the repaired device from their saved state.
		for (const saved of [team[0]!.state, first.state]) {
			const again = new SetupSession(team.client, team.keys, saved);
			await again.refresh();
			expect(again.docs.some((d) => d.path === "seat/3")).toBe(true);
			expect(again.docs.some((d) => d.path === "spend/cccccccccccc/refused/3")).toBe(true);
			expect(again.docs.some((d) => d.path === "spend/dddddddddddd/refused/3")).toBe(false);
		}
	});
});
