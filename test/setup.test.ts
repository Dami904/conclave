// Wallet setup end to end: three devices, the real relay code, the real key
// generation. Done when the team key they produce signs a payment the
// spending circuit accepts.
import { beforeEach, describe, expect, it } from "vitest";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { RelayClient } from "../src/core/relayClient";
import { deriveWalletKeys, newWallet } from "../src/core/seal";
import { type SetupStatus, signingKey, startCreator, startJoiner } from "../src/core/setup";
import { SetupSession } from "../src/core/setupSession";
import { buildPayment, loadCalc, useHelpers } from "./support";

let relay: ReturnType<typeof createRelay>;
const quiet = { info() {}, error() {} };

function device(wallet: { walletId: string; secret: Uint8Array }, state: ReturnType<typeof startJoiner>) {
	const keys = deriveWalletKeys(wallet.walletId, wallet.secret);
	const client = new RelayClient("http://relay", keys, (input, init) => relay(new Request(input as string, init)));
	return new SetupSession(client, keys, state);
}

/** Every device reads its code aloud; each teammate picks it from their choices. */
async function checkCodes(sessions: SetupSession[], statuses: SetupStatus[]) {
	const codes = new Map<number, string>();
	statuses.forEach((st, k) => {
		if (st.step !== "check-codes") throw new Error(`device ${k} is at ${st.step}`);
		codes.set(sessions[k]!.state.seat!, st.myCode);
	});
	const out: SetupStatus[] = [];
	for (const [k, s] of sessions.entries()) {
		let st = statuses[k]!;
		while (st.step === "check-codes" && st.pending.length) {
			const p = st.pending[0]!;
			expect(p.choices).toContain(codes.get(p.seat));
			st = await s.confirm(p.seat, codes.get(p.seat)!);
		}
		out.push(st);
	}
	return out;
}

async function settle(sessions: SetupSession[], rounds = 6) {
	let st: SetupStatus[] = [];
	for (let r = 0; r < rounds; r++) {
		st = [];
		for (const s of sessions) st.push(await s.step());
		if (st.every((x) => x.step === "ready" || x.step === "stopped" || x.step === "check-codes")) break;
	}
	return st;
}

describe("wallet setup", () => {
	beforeEach(() => {
		relay = createRelay(memoryStore(), quiet);
	});

	it("three devices make one 2-of-3 wallet whose key signs a payment the circuit accepts", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 3 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		const carol = device(w, startJoiner(w.walletId, "Carol"));
		const all = [alice, bob, carol];

		expect((await alice.step()).step).toBe("waiting-for-members");
		const before = await settle(all);
		const afterCodes = await checkCodes(all, before);
		expect(afterCodes.every((s) => s.step === "generating" || s.step === "ready")).toBe(true);
		const final = await settle(all);

		for (const st of final) expect(st, JSON.stringify(st, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toMatchObject({ step: "ready" });
		const ready = final as Extract<SetupStatus, { step: "ready" }>[];
		expect(ready.map((r) => r.seat).sort()).toEqual([1, 2, 3]);
		expect(new Set(ready.map((r) => r.groupKey.join()))).toHaveLength(1);
		expect(new Set(ready.map((r) => r.viewKey))).toHaveLength(1);
		expect(ready[0]!.params).toEqual({ v: 1, name: "Studio", threshold: 2, total: 3 });

		// The key made through the relay spends: Bob and Carol approve a payment.
		const [spend, helpers] = await Promise.all([loadCalc("group_tx_test"), loadCalc("note_helpers")]);
		useHelpers(helpers, 5);
		const team = { keys: all.map((s) => signingKey(s.state)), groupKey: ready[0]!.groupKey, viewKey: ready[0]!.viewKey };
		const input = await buildPayment(team, { signers: [1, 2] });
		await expect(spend.calculateWitness(input, true)).resolves.toBeDefined();
	});

	it("a wrong code stops setup before that device sends any secret share", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const mallory = device(w, startJoiner(w.walletId, "Bob"));
		await settle([alice, mallory]);
		const st = await alice.confirm(2, null); // Alice hears a code that is not on her screen
		expect(st.step).toBe("stopped");
		const st2 = await alice.step();
		expect(st2.step).toBe("stopped");
		expect(alice.state.sharesSent).toBeUndefined();
		expect(alice.state.round1).toBeUndefined();
	});

	it("a wrong code stops setup for the whole team, and says who saw it", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 3 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		const cara = device(w, startJoiner(w.walletId, "Cara"));
		await settle([alice, bob, cara]);
		expect((await bob.confirm(1, null)).step).toBe("stopped"); // Bob hears a code that is not on his screen
		const [a, , c] = await settle([alice, bob, cara]);
		for (const st of [a, c]) {
			expect(st?.step).toBe("stopped");
			if (st?.step === "stopped") expect(st.reason).toMatch(/Bob saw a code that did not match/);
		}
		expect(alice.state.sharesSent).toBeUndefined();
		expect(cara.state.sharesSent).toBeUndefined();
	});

	/** Makes this device's relay fail the next write to `path`: before it lands, or after (a lost reply). */
	function failNextWrite(session: SetupSession, path: string, when: "before" | "after") {
		const relayOf = session as unknown as { relay: { put(p: string, b: Uint8Array): Promise<string> } };
		const put = relayOf.relay.put.bind(relayOf.relay);
		let armed = true;
		relayOf.relay.put = async (p, b) => {
			if (!armed || p !== path) return put(p, b);
			armed = false;
			if (when === "after") await put(p, b);
			throw new Error("relay timed out");
		};
	}

	for (const when of ["before", "after"] as const) {
		it(`a stop note whose write fails ${when} it lands is sent again, and the team still stops`, async () => {
			const w = newWallet();
			const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 3 }));
			const bob = device(w, startJoiner(w.walletId, "Bob"));
			const cara = device(w, startJoiner(w.walletId, "Cara"));
			await settle([alice, bob, cara]);
			failNextWrite(bob, `stop/${bob.state.seat}`, when);
			const st = await bob.confirm(1, null); // no throw: Bob still sees why setup stopped
			expect(st.step).toBe("stopped");
			expect(bob.state.tellStop).toBe(true); // not told yet, as far as Bob knows
			await settle([alice, bob, cara]); // Bob sends the note again here
			const [a, b, c] = await settle([alice, bob, cara]); // and the others read it
			expect(b?.step).toBe("stopped");
			expect(bob.state.tellStop).toBeUndefined();
			for (const x of [a, c]) expect(x?.step === "stopped" && x.reason).toMatch(/Bob saw a code that did not match/);
		});
	}

	it("a device that already has its key is not stopped by a late stop note", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		await checkCodes([alice, bob], await settle([alice, bob]));
		const [a] = await settle([alice, bob]);
		expect(a?.step).toBe("ready");
		await bob.write("stop/2", { reason: "code" });
		expect((await alice.step()).step).toBe("ready");
	});

	it("a stop note from someone who holds no seat is ignored", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		await settle([alice, bob]);
		// Seat 2's slot written by seat 1 is not seat 2 speaking.
		await alice.write("stop/2", { reason: "code" });
		const [a, b] = await settle([alice, bob]);
		expect(a?.step).toBe("check-codes");
		expect(b?.step).toBe("check-codes"); // Bob does not take Alice's note as his own seat's

	});

	it("a picked decoy also stops setup", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		const [a, b] = await settle([alice, bob]);
		if (a?.step !== "check-codes" || b?.step !== "check-codes") throw new Error("not at the code check");
		const decoy = a.pending[0]!.choices.find((c) => c !== b.myCode)!;
		expect((await alice.confirm(2, decoy)).step).toBe("stopped");
	});

	it("a second, stray tap on a seat already answered does not stop setup", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		const [a, b] = await settle([alice, bob]);
		if (a?.step !== "check-codes" || b?.step !== "check-codes") throw new Error("not at the code check");
		await alice.confirm(2, b.myCode);
		// a quick second tap on the same seat, queued behind the first: "None of these", then a decoy
		expect((await alice.confirm(2, null)).step).not.toBe("stopped");
		const decoy = a.pending[0]!.choices.find((c) => c !== b.myCode)!;
		expect((await alice.confirm(2, decoy)).step).not.toBe("stopped");
		expect(alice.state.tellStop).toBeFalsy();
	});

	it("a tap after setup stopped, or after the key is made, changes nothing", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		const [a, b] = await settle([alice, bob]);
		if (a?.step !== "check-codes" || b?.step !== "check-codes") throw new Error("not at the code check");
		await bob.confirm(1, null);
		const why = bob.state.stopped;
		await bob.confirm(1, a.myCode); // a late right answer does not un-stop it
		expect(bob.state.stopped).toBe(why);
		expect(bob.state.confirmed).not.toContain(1);

		const w2 = newWallet();
		const cy = device(w2, startCreator(w2.walletId, "Cy", { name: "Studio", threshold: 2, total: 2 }));
		const dan = device(w2, startJoiner(w2.walletId, "Dan"));
		await checkCodes([cy, dan], await settle([cy, dan]));
		await settle([cy, dan]);
		expect(cy.state.key).toBeTruthy();
		expect((await cy.confirm(2, null)).step).toBe("ready"); // a tap queued behind the last step
		expect(cy.state.stopped).toBeFalsy();
	});

	it("a stranger with the link cannot join a full wallet", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 2 }));
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		await settle([alice, bob]);
		const late = device(w, startJoiner(w.walletId, "Eve"));
		expect(await late.step()).toEqual({ step: "stopped", reason: "This wallet is already full." });
	});

	it("two joiners racing for the same seat both end up seated", async () => {
		const w = newWallet();
		const alice = device(w, startCreator(w.walletId, "Alice", { name: "Studio", threshold: 2, total: 3 }));
		await alice.step();
		const bob = device(w, startJoiner(w.walletId, "Bob"));
		const carol = device(w, startJoiner(w.walletId, "Carol"));
		await Promise.all([bob.step(), carol.step()]);
		await settle([alice, bob, carol]);
		expect([bob.state.seat, carol.state.seat].sort()).toEqual([2, 3]);
	});

	it("refuses wallets that need fewer than 2 approvals or more than the members", () => {
		const w = newWallet();
		expect(() => startCreator(w.walletId, "A", { name: "x", threshold: 1, total: 3 })).toThrow();
		expect(() => startCreator(w.walletId, "A", { name: "x", threshold: 4, total: 3 })).toThrow();
		expect(() => startCreator(w.walletId, "A", { name: "x", threshold: 2, total: 10 })).toThrow();
	});
});
