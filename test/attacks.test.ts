// "Tests that try to cheat": the ten attacks Conclave must stop, one block per
// attack, numbered as in docs/THREAT_MODEL.md. Circuit-level attacks use the real spend circuit; app-level ones
// use real wallet setup through a relay. The same attacks against the real
// pool on testnet are in live/attacks.live.ts.
//
// Needs the compiled circuits: `pnpm circuits:build`.
import { bytesToHex } from "@noble/hashes/utils.js";
import { beforeAll, describe, expect, it } from "vitest";
import { approve, signIfChosen, spendViews } from "../src/core/approval";
import { emptyHistory } from "../src/core/history";
import { STROOPS_PER_XLM, buildProposal, checkProposal } from "../src/core/proposal";
import { RelayClient } from "../src/core/relayClient";
import { deriveWalletKeys, newWallet } from "../src/core/seal";
import { SetupSession } from "../src/core/setupSession";
import { WalletRunner } from "../src/core/walletRunner";
import { scanWallet } from "../src/core/wallet";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { checkRequest } from "../src/relayer/transact";
import { frostAggregate, frostCommit, frostSign } from "../packages/frost-bjj/src/index";
import { type Calc, type Team, buildPayment, circuitHasher, field, loadCalc, makeTeam, neg, useHelpers } from "./support";
import { setupTeams } from "./teams";

const XLM = STROOPS_PER_XLM;
const POOL = "CABZ6B6NGZUCV5QD42X6CAHAJNMN6DCPB65XTXZJRNI4XJZP4I2Q4J6X";
const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const RELAYER = "GAZGXJTOXD7TFVQTLP2BKXH5V2FBYWAPA2GMPZWD7KH4RR3NVU2NOXXV";

let spend: Calc;
let team: Team;
const accepts = (input: object) => expect(spend.calculateWitness(input, true)).resolves.toBeDefined();
const refuses = (input: object) => expect(spend.calculateWitness(input, true)).rejects.toThrow();

beforeAll(async () => {
	const [s, h] = await Promise.all([loadCalc("group_tx_test"), loadCalc("note_helpers")]);
	spend = s;
	useHelpers(h, 5);
	team = makeTeam(["conclave/v1/seat/1", "conclave/v1/seat/2", "conclave/v1/seat/3"]);
});

describe("1. one member alone, or pieces from two wallets: no valid payment", () => {
	it("one member cannot make a signature at all", async () => {
		await expect(buildPayment(team, { signers: [0] })).rejects.toThrow();
	});

	it("a share from this wallet plus a share from another wallet does not make this wallet's signature", async () => {
		// Same seat identifiers on purpose, so the shares combine without complaint.
		const other = makeTeam(["conclave/v1/seat/1", "conclave/v1/seat/2", "conclave/v1/seat/3"]);
		const mixed = (msg: bigint) => {
			const signers = [team.keys[0]!, other.keys[1]!];
			const round1 = signers.map((k) => frostCommit(k.secret));
			const list = round1.map((r) => r.commitments);
			const shares = signers.map((k, i) => frostSign(k.secret, k.public, round1[i]!.nonces, list, msg));
			return frostAggregate(team.keys[0]!.public, list, msg, shares);
		};
		let input: object | undefined;
		try {
			input = await buildPayment(team, { sign: mixed });
		} catch {
			return; // refused while combining: fine
		}
		await refuses(input);
	});
});

describe("2. someone with only the viewing key tries to spend: refused", () => {
	it("a made-up signature with the right view key is refused", async () => {
		await refuses(await buildPayment(team, { sign: () => ({ s: field(), e: field() }) }));
	});
});

describe("3. recipient or amount changed after approval: the proof fails", () => {
	it("changing the recipient or the amount breaks the signed message", async () => {
		const input = await buildPayment(team);
		await refuses({ ...input, outPubkey: [field(), input.outPubkey[1]!] });
		await refuses({ ...input, outAmount: [70n, 30n] });
		await refuses({ ...input, extDataHash: field() }); // public recipient and encrypted notes
	});
});

describe("4. the server swaps the recipient: devices refuse", () => {
	it("a relay that changes a stored proposal: every device rejects the document", async () => {
		const store = memoryStore();
		const { runners, team: sessions } = await setupTeams(store);
		const id = await runners[0]!.propose({ kind: "deposit", amount: 2n * XLM });
		const walletId = sessions[0]!.state.walletId;
		const record = (await store.get(walletId))!;
		const doc = record.docs.find((d) => d.path === `spend/${id}/proposal`)!;
		doc.body[doc.body.length - 20]! ^= 1; // the relay flips one byte
		const keys = (sessions[1] as unknown as { keys: ReturnType<typeof deriveWalletKeys> }).keys;
		const relay = (sessions[1] as unknown as { relay: RelayClient }).relay;
		const fresh = new SetupSession(relay, keys, sessions[1]!.state);
		await fresh.refresh();
		expect(fresh.rejected.map((r) => r.path)).toContain(`spend/${id}/proposal`);
		expect(spendViews([...fresh.docs]).map((v) => v.id)).not.toContain(id);
	});

	it("a relay that moves a sealed document to another path: rejected", async () => {
		const store = memoryStore();
		const { runners, team: sessions } = await setupTeams(store);
		const id = await runners[0]!.propose({ kind: "deposit", amount: 2n * XLM });
		const walletId = sessions[0]!.state.walletId;
		const original = (await store.get(walletId))!.docs.find((d) => d.path === `spend/${id}/proposal`)!;
		await store.putIfAbsent(walletId, "spend/ffffffffffff/proposal", original.body);
		const keys = (sessions[2] as unknown as { keys: ReturnType<typeof deriveWalletKeys> }).keys;
		const fresh = new SetupSession((sessions[2] as unknown as { relay: RelayClient }).relay, keys, sessions[2]!.state);
		await fresh.refresh();
		expect(fresh.rejected.map((r) => r.path)).toContain("spend/ffffffffffff/proposal");
	});

	it("a relayer that swaps a payment's encrypted note (to steal it) is refused before sending", async () => {
		const hasher = await circuitHasher();
		const t = { groupKey: team.groupKey, viewKey: team.viewKey };
		const ctx = { hasher, team: t, wallet: await scanWallet(hasher, t, emptyHistory(0)), pool: POOL, token: TOKEN, relayer: RELAYER };
		const checked = await checkProposal(ctx, buildProposal(ctx, { kind: "deposit", amount: XLM }, 100), 100);
		const pub = checked.spend.public;
		const request = (encryptedOutput0: Uint8Array) => ({
			proof: { a: "00".repeat(64), b: "00".repeat(128), c: "00".repeat(64) }, // the sizes a real proof has
			pub: { root: pub.root.toString(), publicAmount: pub.publicAmount.toString(), extDataHash: pub.extDataHash.toString(), expiry: Number(pub.expiry), inputNullifier: pub.inputNullifier.map(String) as [string, string], outputCommitment: pub.outputCommitment.map(String) as [string, string] },
			ext: { recipient: checked.ext.recipient, extAmount: checked.ext.extAmount.toString(), encryptedOutput0: bytesToHex(encryptedOutput0), encryptedOutput1: bytesToHex(checked.ext.encryptedOutput1) },
		});
		const cfg = { pool: POOL, token: TOKEN, network: "testnet", identity: "x", relayerAddress: RELAYER };
		expect(checkRequest(cfg, request(checked.ext.encryptedOutput0))).toBeUndefined();
		const swapped = checked.ext.encryptedOutput0.slice();
		swapped[0]! ^= 1;
		expect(checkRequest(cfg, request(swapped))).toBe("external data does not match the proof");
		// A box of any other size (an old 112-byte box, or extra bytes) is refused outright.
		expect(checkRequest(cfg, request(checked.ext.encryptedOutput0.subarray(0, 112)))).toBe("encrypted output is not a note box");
		expect(checkRequest(cfg, request(new Uint8Array([...checked.ext.encryptedOutput0, 0])))).toBe("encrypted output is not a note box");
	});
});

describe("5. a signature from one payment reused on another: refused", () => {
	it("the signature only fits the payment it was made for", async () => {
		const first = await buildPayment(team);
		const second = await buildPayment(team);
		await accepts(first);
		await refuses({ ...second, sigS: first.sigS, sigE: first.sigE });
	});
});

describe("6. the same money spent twice: refused", () => {
	it("the same note twice in one payment is refused by the circuit", async () => {
		const input = await buildPayment(team);
		await refuses({
			...input,
			inAmount: [input.inAmount[0]!, input.inAmount[0]!],
			inBlinding: [input.inBlinding[0]!, input.inBlinding[0]!],
			inPathIndices: [input.inPathIndices[0]!, input.inPathIndices[0]!],
			inPathElements: [input.inPathElements[0]!, input.inPathElements[0]!],
			inputNullifier: [input.inputNullifier[0]!, input.inputNullifier[0]!],
		});
	});

	it("a spent note cannot be proposed again: approvers refuse it", async () => {
		const { runners, carry, otherRunner } = await setupTeams();
		await carry(1, { kind: "deposit", amount: 3n * XLM }, [1, 2]);
		const to = (await import("../src/core/noteBox")).parseReceiveAddress((await otherRunner.tick()).address);
		await carry(1, { kind: "pay", amount: XLM, to }, [1, 2]);
		// Seat 3 still sees the 2 XLM change; a proposal reusing the spent 3 XLM note is refused.
		const snap = await runners[2]!.tick();
		expect(snap.balance).toBe(2n * XLM);
		await expect(runners[2]!.propose({ kind: "pay", amount: 3n * XLM, to })).rejects.toThrow(/not enough money/);
	});
	// The pool's own nullifier check (an applied spend sent again) is tested on testnet: live/attacks.live.ts.
});

describe("7. more money coming out than went in: refused", () => {
	it("creating money or withdrawing more than the note holds is refused, even with a valid signature", async () => {
		await refuses(await buildPayment(team, { pay: 60n, change: 50n }));
		await refuses(await buildPayment(team, { pay: 0n, change: 0n, publicAmount: neg(200n) }));
	});
});

describe("8. two tabs sign at once: only one can", () => {
	it("one seat approving from two places: one commit wins, the other's nonces are dropped and never sign", async () => {
		const { runners, team: sessions, pool, carry } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: 2n * XLM });
		// A second "tab" for seat 2: same saved state, its own signing state, no lock between them.
		const s2 = sessions[1]!;
		const twin = new WalletRunner(new SetupSession((s2 as unknown as { relay: RelayClient }).relay, (s2 as unknown as { keys: ReturnType<typeof deriveWalletKeys> }).keys, s2.state), { nonces: {} }, () => {}, pool.deps, true);
		const results = await Promise.allSettled([runners[1]!.approve(id), twin.approve(id)]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const loser = results[0]!.status === "rejected" ? runners[1]! : twin;
		// Refused either before writing (it already sees the winner's commit) or after losing the
		// write race; both are refusals. The race itself is pinned by the next test.
		expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/already approved from another device or tab|you already approved this/);
		expect(loser.signer.nonces[id]).toBeUndefined();
		// The spend still goes through with seat 1, and seat 2's share is the winner's.
		await runners[0]!.approve(id);
		for (let r = 0; r < 3; r++) for (const x of [...runners, twin]) await x.tick();
		await new Promise((r) => setTimeout(r, 200));
		expect((await runners[2]!.tick()).balance).toBe(2n * XLM);
		void carry;
	});

	it("nonces whose commitment is not the one on the relay never sign", () => {
		const id = "abcabcabcabc";
		const msg = 12345n;
		const tabA = approve({ nonces: {} }, team.keys[1]!, { id, commits: [], shares: new Map() }, 2);
		const tabB = approve({ nonces: {} }, team.keys[1]!, { id, commits: [], shares: new Map() }, 2);
		const seat1 = approve({ nonces: {} }, team.keys[0]!, { id, commits: [], shares: new Map() }, 1);
		// The relay holds tab A's commit for seat 2; tab B kept its own nonces anyway (say it crashed mid-write).
		const view = { id, commits: [{ seat: 1, commitment: seat1.write.body }, { seat: 2, commitment: tabA.write.body }], shares: new Map() };
		const b = signIfChosen(tabB.state, team.keys[1]!, view, 2, 2, msg);
		expect(b.write).toBeUndefined();
		expect(b.state.nonces[id]).toBeUndefined();
		expect(signIfChosen(tabA.state, team.keys[1]!, view, 2, 2, msg).write).toBeDefined();
	});
	// In the browser, a Web Lock per wallet keeps a second tab read-only (app/walletView.ts holdSigningLock).
});

describe("9. a broken signature piece: the sender is named and nothing is sent", () => {
	it("a share that does not verify names its seat, and no transaction is submitted", async () => {
		const { runners, pool, team: sessions } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: 2n * XLM });
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		// Seat 2 writes a broken share before its device would write the real one.
		await sessions[1]!.write(`spend/${id}/share/2`, { identifier: (await import("../src/core/setup")).idHex(2), z: "1" });
		for (let r = 0; r < 3; r++) for (const x of runners) await x.tick();
		const card = (await runners[0]!.tick()).proposals.find((p) => p.id === id)!;
		expect(card.refused).toMatch(/seat 2 is broken/);
		expect(pool.state.submitted).toHaveLength(0);
	});
});

describe("10. a swapped member code during setup: 'none of these' stops it", () => {
	it("choosing none of the codes stops setup before any secret share is sent", async () => {
		const relay = createRelay(memoryStore(), { info() {}, error() {} });
		const w = newWallet();
		const keys = deriveWalletKeys(w.walletId, w.secret);
		const client = new RelayClient("http://relay", keys, (i, init) => relay(new Request(i as string, init)));
		const { startCreator, startJoiner } = await import("../src/core/setup");
		const a = new SetupSession(client, keys, startCreator(w.walletId, "A", { name: "W", threshold: 2, total: 2 }));
		const b = new SetupSession(client, keys, startJoiner(w.walletId, "B"));
		await a.step();
		await b.step();
		const st = await a.step();
		expect(st.step).toBe("check-codes");
		const stopped = await a.confirm(st.step === "check-codes" ? st.pending[0]!.seat : 0, null);
		expect(stopped.step).toBe("stopped");
		await b.step();
		await a.step();
		expect(a.docs.some((d) => /^dkg\/\d+\/r2\//.test(d.path) && d.by === a.state.seat)).toBe(false);
	});
});

describe("11. a member squats other members' relay slots: they still approve", () => {
	it("pre-writing every slot name a member can predict does not block the others", async () => {
		const { runners, team, pool, settle } = await setupTeams();
		const id = await runners[0]!.propose({ kind: "deposit", amount: XLM });
		// Seat 3 (hostile) grabs the slots seats 1 and 2 would have used without tags, plus guesses with tags.
		for (const seat of [1, 2]) {
			for (const kind of ["commit", "share"]) {
				await team[2]!.write(`spend/${id}/${kind}/${seat}`, { squat: true });
				await team[2]!.write(`spend/${id}/${kind}/${seat}/0000000000000000`, { squat: true });
			}
		}
		await team[2]!.write(`spend/${id}/sent`, { tx: "fake" }); // an old-style "sent" from a non-approver
		await runners[0]!.approve(id);
		await runners[1]!.approve(id);
		await settle();
		expect(pool.state.submitted).toHaveLength(1);
		expect((await runners[0]!.tick()).proposals.find((p) => p.id === id)!.sent).not.toBe("fake");
	});
});
