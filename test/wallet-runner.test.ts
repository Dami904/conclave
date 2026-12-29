// The wallet runner on three devices: setup through the relay, then a
// deposit and a private payment proposed, checked, approved and sent, with a
// fake pool that only applies a spend the real circuit accepts.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { TransactResult } from "../src/relayer/transact";
import { seatPublicKey } from "../src/core/seal";
import { describe, expect, it } from "vitest";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { parseReceiveAddress } from "../src/core/noteBox";
import { STROOPS_PER_XLM } from "../src/core/proposal";
import { checkCode } from "../web/lib/paymentWords";
import { RelayClient } from "../src/core/relayClient";
import type { deriveWalletKeys, } from "../src/core/seal";
import { startJoiner } from "../src/core/setup";
import { SetupSession } from "../src/core/setupSession";
import { STAND_IN_MS, WalletRunner } from "../src/core/walletRunner";
import { makeWallet, setupTeams } from "./teams";

const XLM = STROOPS_PER_XLM;
const quiet = { info() {}, error() {} };

const G_DEST = "GB4QU55YW3WUOXKCTC4QJAIPPJKCYIOA762P64CAJ5KURBK4QFILEAW5";

describe("wallet runner", () => {
	it("three devices add money, pay another team privately, and cash out", async () => {
		const { pool, runners, otherRunner, carry } = await setupTeams();

		// Seat 2 proposes a deposit; seats 1 and 3 approve after their own check.
		const dep = await runners[1]!.propose({ kind: "deposit", amount: 10n * XLM });
		await expect(runners[1]!.propose({ kind: "deposit", amount: XLM })).rejects.toThrow(/still open/);
		const seen = (await runners[0]!.tick()).proposals.find((p) => p.id === dep)!;
		expect(seen.words).toBe("Add 10 XLM from the testnet faucet to the wallet.");
		await runners[0]!.approve(dep);
		await runners[2]!.approve(dep);
		for (let r = 0; r < 4; r++) for (const x of runners) await x.tick();
		await new Promise((r) => setTimeout(r, 200));
		const afterDep = await runners[0]!.tick();
		expect(afterDep.balance).toBe(10n * XLM);
		expect(afterDep.proposals.find((p) => p.id === dep)!.sent).toBe("tx0");
		// Money the team added itself is not "received".
		expect(afterDep.received).toEqual([]);

		// Seat 1 pays the other team; seats 2 and 1 approve.
		const to = parseReceiveAddress((await otherRunner.tick()).address);
		await carry(1, { kind: "pay", amount: 4n * XLM, to }, [2, 1]);
		const payer = await runners[2]!.tick();
		expect(payer.balance).toBe(6n * XLM);
		expect(payer.received).toEqual([]); // the change is the team's own
		const payee = await otherRunner.tick();
		expect(payee.balance).toBe(4n * XLM);
		expect(payee.received.map((r) => r.amount)).toEqual([4n * XLM]);

		// Seat 3 cashes out 1.5 XLM to a Stellar account; seats 3 and 2 approve.
		const out = await runners[2]!.propose({ kind: "withdraw", amount: 15_000_000n, to: G_DEST });
		const words = (await runners[0]!.tick()).proposals.find((p) => p.id === out)!.words;
		expect(words).toBe("Cash out 1.5 XLM publicly to GB4QU5…EAW5. 4.5 XLM stays in the wallet.");
		await runners[2]!.approve(out);
		await runners[1]!.approve(out);
		for (let r = 0; r < 4; r++) for (const x of runners) await x.tick();
		await new Promise((r) => setTimeout(r, 200));
		const after = await runners[0]!.tick();
		expect(after.balance).toBe(45_000_000n);
		expect(pool.state.submitted.at(-1)).toEqual({ extAmount: -15_000_000n, recipient: G_DEST });
		expect(after.proposals.find((p) => p.id === out)!.words).toBe("Cashed out 1.5 XLM publicly to GB4QU5…EAW5.");
		// No device keeps nonces after signing.
		for (const r of runners) expect(Object.keys(r.signer.nonces)).toHaveLength(0);
	});

	it("a payment carries its whole receive address, so its check code matches the payee's own", async () => {
		const { runners, otherRunner } = await setupTeams();
		const dep = await runners[0]!.propose({ kind: "deposit", amount: 10n * XLM });
		await runners[0]!.approve(dep);
		await runners[1]!.approve(dep);
		for (let r = 0; r < 4; r++) for (const x of runners) await x.tick();
		const address = (await otherRunner.tick()).address;
		expect(address.length).toBeGreaterThan(1000); // a post-quantum key is in it
		const id = await runners[0]!.propose({ kind: "pay", amount: XLM, to: parseReceiveAddress(address) });
		const seen = (await runners[1]!.tick()).proposals.find((p) => p.id === id)!;
		expect(seen.to).toBe(address);
		expect(checkCode(seen.to!)).toBe(checkCode(address));
	});

	it("refuses to cash out more than the wallet holds, or to a bad account", async () => {
		const { runners, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 3n * XLM }, [1, 2]);
		await expect(runners[0]!.propose({ kind: "withdraw", amount: 4n * XLM, to: G_DEST })).rejects.toThrow(/not enough money/);
		await expect(runners[0]!.propose({ kind: "withdraw", amount: XLM, to: "GNOTANACCOUNT" })).rejects.toThrow(/Stellar account/);
	});
});

describe("history copies are checked against the pool", () => {
	it("refuses a copy with a changed commitment and asks to read it again", async () => {
		const { pool, runners, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 2n * XLM }, [1, 2]);
		pool.serve((h) => ({ ...h, commitments: h.commitments.map((c, i) => (i === 1 ? { ...c, commitment: c.commitment + 1n } : c)) }));
		const fresh = new WalletRunner((runners[2] as unknown as { session: SetupSession }).session, { nonces: {} }, () => {}, pool.deps, true);
		await expect(fresh.tick()).rejects.toThrow(/does not match the chain/);
		expect(pool.state.resets).toBe(1);
	});

	it("trusts the pool over a copy that hides a spend", async () => {
		const { pool, runners, otherRunner, carry } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 5n * XLM }, [1, 2]);
		const to = parseReceiveAddress((await otherRunner.tick()).address);
		await carry(2, { kind: "pay", amount: 2n * XLM, to }, [2, 3]);
		// The copy leaves out the payment's nullifiers: the 5 XLM note looks unspent.
		const hidden = new Set(pool.state.history.nullifiers);
		pool.serve((h) => ({ ...h, nullifiers: [] }));
		const fresh = new WalletRunner((runners[0] as unknown as { session: SetupSession }).session, { nonces: {} }, () => {}, pool.deps, true);
		expect(hidden.size).toBeGreaterThan(0);
		expect((await fresh.tick()).balance).toBe(3n * XLM);
	});
});

describe("session reads", () => {
	it("overlapping refreshes never hold a document twice", async () => {
		const relay = createRelay(memoryStore(), quiet);
		const [s1] = await makeWallet(relay, 2, 2);
		await s1!.write("spend/aaaaaaaaaaaa/proposal", { hello: 1 });
		const fresh = new SetupSession((s1 as unknown as { relay: RelayClient }).relay, (s1 as unknown as { keys: ReturnType<typeof deriveWalletKeys> }).keys, s1!.state);
		await Promise.all([fresh.refresh(), fresh.refresh(), fresh.refresh()]);
		const paths = fresh.docs.map((d) => d.path);
		expect(new Set(paths).size).toBe(paths.length);
		expect(paths).toContain("spend/aaaaaaaaaaaa/proposal");
	});
});

describe("finished wallets do not depend on setup documents", () => {
	it("pins teammates' keys, so a wiped relay still accepts their signed documents", async () => {
		const relay = createRelay(memoryStore(), quiet);
		const [s1, s2] = await makeWallet(relay, 2, 2);
		expect(Object.keys(s1!.state.seatKeys ?? {}).sort()).toEqual(["1", "2"]);
		// A fresh relay (all setup documents gone), same wallet secret.
		const empty = createRelay(memoryStore(), quiet);
		const keysOf = (s: SetupSession) => (s as unknown as { keys: ReturnType<typeof deriveWalletKeys> }).keys;
		const client = new RelayClient("http://relay", keysOf(s1!), (i, init) => empty(new Request(i as string, init)));
		const a = new SetupSession(client, keysOf(s1!), s1!.state);
		const b = new SetupSession(client, keysOf(s2!), s2!.state);
		await b.write("spend/bbbbbbbbbbbb/proposal", { from: 2 });
		await a.refresh();
		expect(a.docs.map((d) => [d.path, d.by])).toEqual([["spend/bbbbbbbbbbbb/proposal", 2]]);
		expect(a.rejected).toEqual([]);
	});

	it("refuses a later seat claim with a different key", async () => {
		const relay = createRelay(memoryStore(), quiet);
		const [s1] = await makeWallet(relay, 2, 2);
		const keys = (s1 as unknown as { keys: ReturnType<typeof deriveWalletKeys> }).keys;
		const empty = createRelay(memoryStore(), quiet);
		const client = new RelayClient("http://relay", keys, (i, init) => empty(new Request(i as string, init)));
		// Someone with the link claims seat 2 again on a wiped relay, with a new key.
		const m = startJoiner(s1!.state.walletId, "Mallory");
		const mallory = new SetupSession(client, keys, { ...m, seat: 2 });
		await mallory.write("seat/2", { name: "Mallory", sign: bytesToHex(seatPublicKey(hexToBytes(m.signSecret))), box: m.boxPublic });
		const a = new SetupSession(client, keys, s1!.state);
		await a.refresh();
		expect(a.rejected.some((r) => r.reason === "seat already belongs to another key")).toBe(true);
	});
});

describe("runner passes", () => {
	it("overlapping passes share one run, and a proposal made during a pass still goes out", async () => {
		const { runners, pool } = await setupTeams();
		let calls = 0;
		const history = pool.deps.history;
		pool.deps.history = async () => {
			calls++;
			return history();
		};
		const [a, b] = await Promise.all([runners[0]!.tick(), runners[0]!.tick()]);
		expect(a).toBe(b);
		expect(calls).toBe(1);
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		expect((await runners[1]!.tick()).proposals.map((p) => p.id)).toContain(id);
	});
});

describe("what counts as sent", () => {
	it("a relayer's 'confirmed' is recorded only once the spend's own outputs are on chain", async () => {
		const { pool, runners } = await setupTeams();
		const honest = pool.deps.submit;
		let lies = 0;
		// A relayer (or a different payment that spent the same note) says "confirmed", but this spend never landed.
		pool.deps.submit = async () => {
			lies++;
			return { status: "confirmed", tx: "not-this-spend" };
		};
		let ledger = 1000;
		pool.deps.latestLedger = async () => ledger;
		const pass = async () => {
			for (const r of runners) await r.tick();
			await new Promise((r) => setTimeout(r, 200));
			for (const r of runners) await r.tick();
		};

		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await pass();
		await pass();
		let p = (await runners[0]!.tick()).proposals.find((x) => x.id === id)!;
		expect(p.sent).toBeUndefined(); // not recorded
		expect(lies).toBe(1); // and not resent while waiting
		expect(p.note).toContain("Waiting to see it on the pool");

		// After the wait, the device stops trusting that answer and sends again, now to an honest relayer.
		ledger += 61;
		pool.deps.submit = honest;
		await pass();
		await pass();
		p = (await runners[0]!.tick()).proposals.find((x) => x.id === id)!;
		expect(p.sent).toBe("tx0");
		expect(pool.state.submitted).toHaveLength(1);
	});
});

describe("unclear answers", () => {
	it("waits longer after each unclear answer, and reuses the proof it already made", async () => {
		const { pool, runners } = await setupTeams();
		const honest = pool.deps.submit;
		const realProve = pool.deps.prove;
		let proofs = 0;
		let sends = 0;
		let clock = 1_000_000;
		pool.deps.now = () => clock;
		pool.deps.prove = async (c, s) => {
			proofs++;
			return realProve(c, s);
		};
		pool.deps.submit = async () => {
			sends++;
			return { status: "unknown", reason: "busy", retryAfterSec: 60 };
		};
		const pass = async () => {
			for (const r of runners) await r.tick();
			await new Promise((r) => setTimeout(r, 200));
		};
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await pass();
		await pass();
		expect(sends).toBe(1);
		await pass(); // within the wait: no new send
		expect(sends).toBe(1);
		clock += 61_000;
		await pass();
		expect(sends).toBe(2);
		clock += 61_000; // the wait has doubled to 120 s
		await pass();
		expect(sends).toBe(2);
		clock += 61_000;
		pool.deps.submit = honest;
		await pass();
		await pass();
		expect(sends).toBe(2);
		expect(proofs).toBe(1); // one proof, sent three times
		expect((await runners[0]!.tick()).proposals.find((p) => p.id === id)!.sent).toBe("tx0");
	});
});

describe("refused by the pool", () => {
	it("a refused reused proof is remade once; a refused fresh proof stops sending", async () => {
		const { pool, runners } = await setupTeams();
		const realProve = pool.deps.prove;
		const answers: TransactResult[] = [
			{ status: "unknown", reason: "busy" },
			{ status: "failed", reason: "pool refused it (error 8)" }, // the reused proof's root aged out
			{ status: "failed", reason: "pool refused it (error 7)" }, // the fresh proof is refused too
		];
		let proofs = 0;
		let sends = 0;
		let clock = 1_000_000;
		pool.deps.now = () => clock;
		pool.deps.prove = async (c, s) => {
			proofs++;
			return realProve(c, s);
		};
		pool.deps.submit = async () => answers[Math.min(sends++, answers.length - 1)]!;
		const pass = async () => {
			for (const r of runners) await r.tick();
			await new Promise((r) => setTimeout(r, 200));
		};
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await pass();
		await pass();
		expect([sends, proofs]).toEqual([1, 1]);
		clock += 31_000;
		await pass(); // resend of the same proof: refused
		await pass(); // a fresh proof: refused again
		expect([sends, proofs]).toEqual([3, 2]);
		clock += 3_600_000;
		await pass();
		await pass();
		expect(sends).toBe(3); // stopped: a definite no is not retried
		const card = (await runners[0]!.tick()).proposals.find((p) => p.id === id)!;
		expect(card.sent).toBeUndefined();
		// Every member sees the definite no, so none sends it again as a stand-in, and a new proposal may start.
		for (const r of runners) expect((await r.tick()).proposals.find((p) => p.id === id)!.refused).toMatch(/error 7/);
		expect((await runners[1]!.tick()).open).toBe(false);
	});
});

describe("a member goes quiet: another steps in", () => {
	const passOf = (runners: WalletRunner[]) => async () => {
		for (const r of runners) await r.tick();
		await new Promise((r) => setTimeout(r, 200));
	};

	it("a chosen signer who never signs is replaced by the third member, with fresh nonces", async () => {
		const { pool, runners } = await setupTeams();
		let clock = 1_000_000;
		pool.deps.now = () => clock;
		const [alice, bob, carol] = runners as [WalletRunner, WalletRunner, WalletRunner];
		const id = await alice.propose({ kind: "deposit", amount: XLM });
		await alice.approve(id);
		await bob.approve(id); // Bob is chosen to sign... and then closes his laptop.
		const pass = passOf([alice, carol]); // Bob's device never runs again (until later).
		await pass();
		await pass();
		let card = (await alice.tick()).proposals.find((p) => p.id === id)!;
		expect(card.signingSet).toEqual([1, 2]);
		expect(card.sent).toBeUndefined();
		expect(card.note).toMatch(/Waiting for seat 2/);

		// Carol was not chosen, so she cannot help yet; she approves so she can stand in.
		await carol.approve(id);
		clock += STAND_IN_MS - 1000;
		await pass();
		expect(pool.state.submitted).toHaveLength(0); // still within the wait: no new round
		clock += 2000;
		await pass(); // a new round opens
		await pass(); // Alice and Carol approve again with fresh nonces
		await pass(); // they sign; Alice combines and sends
		await pass();
		card = (await alice.tick()).proposals.find((p) => p.id === id)!;
		expect(pool.state.submitted).toHaveLength(1);
		expect([...card.signingSet!].sort()).toEqual([1, 3]); // Bob is out; order is relay order
		expect(card.sent).toBeDefined();

		// Bob comes back: his old round's nonces are deleted unused, and nothing is sent twice.
		expect(Object.keys(bob.signer.nonces)).toEqual([id]);
		await bob.tick();
		expect(Object.keys(bob.signer.nonces)).toEqual([]);
		expect(pool.state.submitted).toHaveLength(1);
	});

	it("a quiet member who returns mid-way deletes his old round's nonces before doing anything else", async () => {
		const { pool, runners } = await setupTeams();
		let clock = 1_000_000;
		pool.deps.now = () => clock;
		const [alice, bob, carol] = runners as [WalletRunner, WalletRunner, WalletRunner];
		const id = await alice.propose({ kind: "deposit", amount: XLM });
		await alice.approve(id);
		await bob.approve(id);
		await carol.approve(id);
		await alice.tick(); // Alice signs round 0; Bob never does
		clock += STAND_IN_MS + 1000;
		await alice.tick();
		await alice.tick(); // the second pass sees the round it opened
		expect(Object.keys(bob.signer.nonces)).toEqual([id]);
		await bob.tick(); // back, in round 1
		expect(bob.signer.nonces[id]).toBeUndefined(); // round 0's nonces: gone, never used
		expect(pool.state.submitted).toHaveLength(0);
	});

	it("a fully signed payment whose proposer disappeared is sent by another member", async () => {
		const { pool, runners } = await setupTeams();
		let clock = 1_000_000;
		pool.deps.now = () => clock;
		const [alice, bob, carol] = runners as [WalletRunner, WalletRunner, WalletRunner];
		const id = await alice.propose({ kind: "deposit", amount: XLM });
		await bob.approve(id);
		await carol.approve(id);
		const pass = passOf([bob, carol]); // Alice (the proposer) never comes back.
		await pass();
		await pass();
		expect(pool.state.submitted).toHaveLength(0);
		clock += STAND_IN_MS + 1000;
		await pass();
		await pass();
		await pass();
		expect(pool.state.submitted).toHaveLength(1);
		expect((await bob.tick()).proposals.find((p) => p.id === id)!.sent).toBeDefined();
	});
});

describe("signature shares", () => {
	it("a share whose publish fails is kept and published on the next pass", async () => {
		const { runners, settle } = await setupTeams();
		const approver = runners[1]!;
		const session = (approver as unknown as { session: { write(path: string, body: unknown): Promise<void> } }).session;
		const write = session.write.bind(session);
		let dropped = 0;
		session.write = async (path, body) => {
			if (path.includes("/share/") && dropped === 0) {
				dropped++;
				throw new Error("relay unreachable");
			}
			return write(path, body);
		};
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		await runners[0]!.approve(id);
		await approver.approve(id);
		await approver.tick().catch(() => {}); // the share is made; publishing it fails
		expect(dropped).toBe(1);
		expect(approver.signer.pendingShares?.[id]).toBeDefined();
		await settle(); // published on a later pass, so the payment goes through
		expect((await runners[0]!.tick()).proposals.find((p) => p.id === id)!.sent).toBe("tx0");
		expect(approver.signer.pendingShares?.[id]).toBeUndefined();
	});
});
