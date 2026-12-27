// live:first-payment — the Dec 23 milestone on Stellar testnet (ASSET=USDC: the same in the USDC pool,
// paid from the relayer's own test USDC):
//   1. a 2-of-3 team deposits 10 test XLM into its private wallet;
//   2. two of the three members approve a private payment of 4 XLM to a
//      second wallet, keeping 6 XLM as change.
// Each step is proved with the development keys, submitted by the relayer
// account through the Stellar CLI, and checked against the pool's root.
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error snarkjs ships no types
import * as snarkjs from "snarkjs";
import { rpc } from "@stellar/stellar-sdk";
import { hashExtData } from "../src/core/extData";
import { emptyHistory, syncHistory } from "../src/core/history";
import { openNote, sealNote, viewEncryptionKey } from "../src/core/noteBox";
import { PoolTree } from "../src/core/merkle";
import { toSorobanProof } from "../src/core/proof";
import { owner, placeholderInput, prepareSpend, withSignature, type PreparedSpend } from "../src/core/spend";
import { field, makeTeam, teamSign } from "../test/support";
import { address, deployment, invokePool, latestLedger, livePool, nodeHasher, sendToPool } from "./node";

const WASM = "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm";
const ZKEY = "build/keys/group_tx_2_2.zkey";
const XLM = 10_000_000n; // stroops
const hex32 = (x: bigint) => x.toString(16).padStart(64, "0");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

async function prove(spend: PreparedSpend, sig: { s: bigint; e: bigint }) {
	const t = performance.now();
	const { proof, publicSignals } = await snarkjs.groth16.fullProve(withSignature(spend, sig), WASM, ZKEY);
	console.log(`  proof made in ${((performance.now() - t) / 1000).toFixed(1)} s`);
	return { proof: toSorobanProof(proof), publicSignals: publicSignals as string[] };
}

function proofArg(spend: PreparedSpend, proof: { a: string; b: string; c: string }) {
	const p = spend.public;
	return {
		proof,
		root: p.root.toString(),
		input_nullifiers: p.inputNullifier.map(String),
		output_commitment0: p.outputCommitment[0]!.toString(),
		output_commitment1: p.outputCommitment[1]!.toString(),
		public_amount: p.publicAmount.toString(),
		ext_data_hash: hex32(p.extDataHash),
		expiry: Number(p.expiry),
		asp_membership_root: "0",
		asp_non_membership_root: "0",
	};
}

const poolRoot = () => BigInt(JSON.parse(invokePool("conclave-relayer", "get_root", {}, false).out));

describe.skipIf(!existsSync("deployments/testnet.json"))("live: first private payment on testnet", () => {
	it("deposits into a 2-of-3 team wallet, then pays privately with two approvals", async () => {
		const hasher = await nodeHasher();
		const relayer = address("conclave-relayer");
		const team = makeTeam(["alice", "bob", "carol"]);
		const recipientTeam = makeTeam(["dave", "erin", "frank"]);
		const teamOwner = await owner(hasher, team);
		const recipientOwner = await owner(hasher, recipientTeam);
		const teamAddress = { owner: teamOwner, encKey: viewEncryptionKey(team.viewKey).publicKey };
		const recipientView = viewEncryptionKey(recipientTeam.viewKey);
		const recipientAddress = { owner: recipientOwner, encKey: recipientView.publicKey };

		// The app's copy of the tree, rebuilt from the pool's events.
		const server = new rpc.Server(deployment.rpcUrl);
		const history = await syncHistory(server, livePool.pool, emptyHistory(livePool.deployedLedger));
		const tree = await PoolTree.create(deployment.levels, hasher.compress);
		for (let i = 0; i < history.commitments.length; i += 2) {
			await tree.insertPair(history.commitments[i]!.commitment, history.commitments[i + 1]!.commitment);
		}
		const startRoot = poolRoot();
		expect(startRoot, "tree rebuilt from events matches the pool").toBe(tree.root());
		console.log(`  pool holds ${history.commitments.length} notes; tree rebuilt from events matches`);

		// ---- 1. deposit 10 XLM ------------------------------------------------
		const deposit = 10n * XLM;
		const note = { amount: deposit, pubkey: teamOwner, blinding: field() };
		const depZero = { amount: 0n, pubkey: teamOwner, blinding: field() };
		const depExt = {
			recipient: relayer, extAmount: deposit,
			encryptedOutput0: sealNote(teamAddress, note), encryptedOutput1: sealNote(teamAddress, depZero),
		};
		const depSpend = await prepareSpend(hasher, {
			team,
			inputs: [placeholderInput(20, field()), placeholderInput(20, field())],
			outputs: [note, depZero],
			publicAmount: deposit,
			extDataHash: hashExtData(depExt, livePool.pool, livePool.token),
			expiry: (await latestLedger()) + 2000,
			root: startRoot,
		});
		console.log("deposit: alice and bob approve");
		const depProof = await prove(depSpend, teamSign(team, [0, 1], depSpend.message));
		const dep = sendToPool("conclave-relayer", "transact", {
			proof: proofArg(depSpend, depProof.proof),
			ext_data: { recipient: depExt.recipient, ext_amount: deposit.toString(), encrypted_output0: hex(depExt.encryptedOutput0), encrypted_output1: hex(depExt.encryptedOutput1) },
			sender: relayer,
		});
		console.log(`  deposit tx: ${dep.hash}`);
		await tree.insertPair(...(depSpend.public.outputCommitment as [bigint, bigint]));
		expect(poolRoot(), "pool root after deposit").toBe(tree.root());

		// ---- 2. private payment of 4 XLM, approved by bob and carol -------------
		const pay = 4n * XLM;
		const index = tree.indexOf(depSpend.public.outputCommitment[0]!);
		const payment = { amount: pay, pubkey: recipientOwner, blinding: field() };
		const change = { amount: deposit - pay, pubkey: teamOwner, blinding: field() };
		const payExt = {
			recipient: relayer, extAmount: 0n,
			encryptedOutput0: sealNote(recipientAddress, payment), encryptedOutput1: sealNote(teamAddress, change),
		};
		const paySpend = await prepareSpend(hasher, {
			team,
			inputs: [
				{ amount: note.amount, blinding: note.blinding, pathIndex: index, pathElements: tree.path(index) },
				placeholderInput(20, field()),
			],
			outputs: [payment, change],
			publicAmount: 0n,
			extDataHash: hashExtData(payExt, livePool.pool, livePool.token),
			expiry: (await latestLedger()) + 2000,
			root: tree.root(),
		});
		console.log("private payment: bob and carol approve");
		const payProof = await prove(paySpend, teamSign(team, [1, 2], paySpend.message));
		const sent = sendToPool("conclave-relayer", "transact", {
			proof: proofArg(paySpend, payProof.proof),
			ext_data: { recipient: payExt.recipient, ext_amount: "0", encrypted_output0: hex(payExt.encryptedOutput0), encrypted_output1: hex(payExt.encryptedOutput1) },
			sender: relayer,
		});
		console.log(`  private payment tx: ${sent.hash}`);
		await tree.insertPair(...(paySpend.public.outputCommitment as [bigint, bigint]));
		expect(poolRoot(), "pool root after payment").toBe(tree.root());

		// ---- 3. the receiving team finds its payment by scanning the pool's events
		const after = await syncHistory(server, livePool.pool, history);
		const found = [];
		for (const c of after.commitments) {
			const opened = openNote(recipientView, recipientOwner, c.encryptedOutput);
			if (opened && (await hasher.output(opened.amount, recipientOwner, opened.blinding)) === c.commitment) found.push({ ...opened, index: c.index });
		}
		console.log(`  receiving team found ${found.length} note(s): ${found.map((f) => `${f.amount} stroops at leaf ${f.index}`).join(", ")}`);
		expect(found.map((f) => f.amount)).toContain(pay);

		mkdirSync("deployments", { recursive: true });
		appendFileSync(
			"deployments/testnet-runs.jsonl",
			`${JSON.stringify({ at: new Date().toISOString(), asset: livePool.asset, pool: livePool.pool, deposit: dep.hash, privatePayment: sent.hash })}\n`,
		);
	}, 900_000);
});
