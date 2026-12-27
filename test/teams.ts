// Teams for runner tests: real wallet setup through a memory relay, and
// devices running against the fake pool.
import { expect } from "vitest";
import type { Intent } from "../src/core/proposal";
import { RelayClient } from "../src/core/relayClient";
import { deriveWalletKeys, newWallet } from "../src/core/seal";
import { type SetupStatus, startCreator, startJoiner } from "../src/core/setup";
import { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { fakePool } from "./fakePool";
import { circuitHasher, loadCalc } from "./support";

const quiet = { info() {}, error() {} };

export async function makeWallet(relay: ReturnType<typeof createRelay>, total: number, threshold: number) {
	const w = newWallet();
	const keys = deriveWalletKeys(w.walletId, w.secret);
	const client = new RelayClient("http://relay", keys, (i, init) => relay(new Request(i as string, init)));
	const sessions = [new SetupSession(client, keys, startCreator(w.walletId, "M1", { name: "W", threshold, total }))];
	for (let k = 2; k <= total; k++) sessions.push(new SetupSession(client, keys, startJoiner(w.walletId, `M${k}`)));
	const run = async () => { const out: SetupStatus[] = []; for (const s of sessions) out.push(await s.step()); return out; };
	let st = await run(); st = await run();
	const codes = new Map(st.map((x, k) => [sessions[k]!.state.seat!, x.step === "check-codes" ? x.myCode : ""]));
	for (const [k, s] of sessions.entries()) {
		let x = st[k]!;
		while (x.step === "check-codes" && x.pending.length) x = await s.confirm(x.pending[0]!.seat, codes.get(x.pending[0]!.seat)!);
	}
	for (let r = 0; r < 4; r++) st = await run();
	expect(st.every((x) => x.step === "ready")).toBe(true);
	return Object.assign(sessions, { keys, client, secret: w.secret });
}

export async function setupTeams(store = memoryStore()) {
	const relay = createRelay(store, quiet);
	const [hasher, circuit] = await Promise.all([circuitHasher(), loadCalc("group_tx_2_2")]);
	const pool = fakePool(hasher, circuit);
	const team = await makeWallet(relay, 3, 2);
	const other = await makeWallet(relay, 2, 2);
	const runners = team.map((s) => new WalletRunner(s, { nonces: {} }, () => {}, pool.deps, true));
	const otherRunner = new WalletRunner(other[0]!, { nonces: {} }, () => {}, pool.deps, true);
	const settle = async () => {
		for (let r = 0; r < 4; r++) for (const x of runners) await x.tick();
		await new Promise((r) => setTimeout(r, 200)); // let the proposer's send finish
		for (const x of runners) await x.tick();
	};
	/** Proposes from seat `by`, approves from `approvers`, and waits until it is sent. */
	const carry = async (by: number, intent: Intent, approvers: number[]) => {
		const id = await runners[by - 1]!.propose(intent);
		for (const a of approvers) await runners[a - 1]!.approve(id);
		await settle();
		return id;
	};
	return { pool, runners, otherRunner, settle, carry, hasher, team, relay };
}


