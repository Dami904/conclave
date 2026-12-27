// Play alone: the real setup, run for every member in one place, and a
// spend that still needs two different members' approvals.
import { describe, expect, it } from "vitest";
import { setupAlone } from "../src/core/playAlone";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { RelayClient } from "../src/core/relayClient";
import { deriveWalletKeys, newWallet } from "../src/core/seal";
import { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { fakePool } from "./fakePool";
import { circuitHasher, loadCalc } from "./support";

const quiet = { info() {}, error() {} };

describe("play alone", () => {
	it("sets up three members on one device; a deposit still needs two of them", async () => {
		const relay = createRelay(memoryStore(), quiet);
		const w = newWallet();
		const keys = deriveWalletKeys(w.walletId, w.secret);
		const client = new RelayClient("http://relay", keys, (i, init) => relay(new Request(i as string, init)));
		const steps: string[] = [];
		const states = await setupAlone(client, keys, { name: "Demo", threshold: 2, total: 3 }, (s) => steps.push(s));
		expect(states.map((s) => s.seat).sort()).toEqual([1, 2, 3]);
		expect(new Set(states.map((s) => s.groupKey!.join())).size).toBe(1);
		expect(states.map((s) => s.myName)).toEqual(["Alice", "Bob", "Carol"]);
		expect(steps).toContain("Checking each member's code");

		const [hasher, circuit] = await Promise.all([circuitHasher(), loadCalc("group_tx_2_2")]);
		const pool = fakePool(hasher, circuit);
		const runners = states.map((s) => new WalletRunner(new SetupSession(client, keys, s), { nonces: {} }, () => {}, pool.deps, true));
		const id = await runners[0]!.propose({ kind: "deposit", amount: 3n * STROOPS_PER_XLM });
		// One approval is not enough, even with every share in one place.
		await runners[0]!.approve(id);
		for (const r of runners) await r.tick();
		await new Promise((r) => setTimeout(r, 100));
		expect((await runners[0]!.tick()).balance).toBe(0n);
		await runners[2]!.approve(id);
		for (let k = 0; k < 3; k++) for (const r of runners) await r.tick();
		await new Promise((r) => setTimeout(r, 200));
		expect((await runners[1]!.tick()).balance).toBe(3n * STROOPS_PER_XLM);
	});

	it("refuses more members than it has names for", async () => {
		const w = newWallet();
		const keys = deriveWalletKeys(w.walletId, w.secret);
		const client = new RelayClient("http://relay", keys, (i, init) => createRelay(memoryStore(), quiet)(new Request(i as string, init)));
		await expect(setupAlone(client, keys, { name: "Demo", threshold: 2, total: 6 })).rejects.toThrow(/up to 5/);
	});
});
