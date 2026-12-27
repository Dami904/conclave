// live:attacks — cheating attempts against the real pool on testnet.
// Every attack is only simulated (`--send=no`): nothing is sent, no fee is
// paid. Each starts from a real, valid proof; a control simulation of the
// untouched spend must pass first, so a refusal is the pool's, not ours.
// One real transaction is sent (the valid deposit), so the replay attack has
// something to replay.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
// @ts-expect-error snarkjs ships no types
import * as snarkjs from "snarkjs";
import { emptyHistory, syncHistory } from "../src/core/history";
import { toSorobanProof } from "../src/core/proof";
import { type CheckedProposal, EXPIRY_LEDGERS, STROOPS_PER_XLM, buildProposal, checkProposal } from "../src/core/proposal";
import { withSignature } from "../src/core/spend";
import { scanWallet } from "../src/core/wallet";
import { transact } from "../src/relayer/transact";
import { makeTeam, teamSign } from "../test/support";
import { address, deployment, latestLedger, nodeHasher } from "./node";
import { Networks, rpc } from "@stellar/stellar-sdk";
import { sdkGateway } from "../src/relayer/sdkGateway";
import { cliSigner } from "../src/relayer/cliSigner";

const hex32 = (x: bigint) => x.toString(16).padStart(64, "0");

interface Args { proof: { a: string; b: string; c: string }; checked: CheckedProposal; publicAmount?: bigint; encryptedOutput0?: Uint8Array }

/** Simulates `transact` only. Returns null if the pool accepts it, else the pool's error code. */
function simulate(relayer: string, { proof, checked, publicAmount, encryptedOutput0 }: Args): string | null {
	const pub = checked.spend.public;
	const proofArg = {
		proof, root: pub.root.toString(), input_nullifiers: pub.inputNullifier.map(String),
		output_commitment0: pub.outputCommitment[0]!.toString(), output_commitment1: pub.outputCommitment[1]!.toString(),
		public_amount: (publicAmount ?? pub.publicAmount).toString(), ext_data_hash: hex32(pub.extDataHash), expiry: Number(pub.expiry),
		asp_membership_root: "0", asp_non_membership_root: "0",
	};
	const ext = {
		recipient: checked.ext.recipient, ext_amount: checked.ext.extAmount.toString(),
		encrypted_output0: bytesToHex(encryptedOutput0 ?? checked.ext.encryptedOutput0), encrypted_output1: bytesToHex(checked.ext.encryptedOutput1),
	};
	const r = spawnSync("stellar", ["contract", "invoke", "--id", deployment.pool, "--source", "conclave-relayer", "--network", "testnet", "--send=no", "--",
		"transact", "--proof", JSON.stringify(proofArg), "--ext_data", JSON.stringify(ext), "--sender", relayer], { encoding: "utf8", timeout: 120_000 });
	if (r.status === 0) return null;
	return /Error\(Contract, #(\d+)\)/.exec(r.stderr)?.[1] ?? `other: ${r.stderr.trim().split("\n").at(-1)}`;
}

describe.skipIf(!existsSync("deployments/testnet.json"))("live: the real pool refuses cheating", () => {
	it("refuses tampered, forged, expired and replayed spends", async () => {
		const hasher = await nodeHasher();
		const server = new rpc.Server(deployment.rpcUrl);
		const relayer = address("conclave-relayer");
		const team = makeTeam(["conclave/v1/seat/1", "conclave/v1/seat/2", "conclave/v1/seat/3"]);
		const history = await syncHistory(server, deployment.pool, emptyHistory(deployment.deployedLedger));
		const ctx = { hasher, team, wallet: await scanWallet(hasher, team, history), pool: deployment.pool, token: deployment.token, relayer };
		const prove = async (checked: CheckedProposal) => {
			const sig = teamSign(team, [0, 2], checked.spend.message);
			const { proof } = await snarkjs.groth16.fullProve(withSignature(checked.spend, sig), "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm", "build/keys/group_tx_2_2.zkey");
			return toSorobanProof(proof);
		};
		const now = await latestLedger();
		const checked = await checkProposal(ctx, buildProposal(ctx, { kind: "deposit", amount: STROOPS_PER_XLM }, now), now);
		const proof = await prove(checked);
		const results: Record<string, string | null> = {};

		results["control: the untouched spend"] = simulate(relayer, { proof, checked });
		expect(results["control: the untouched spend"]).toBeNull();

		// 3/4. The public data changed after proving (a swapped note box: what a relayer would do to steal it).
		const swapped = checked.ext.encryptedOutput0.slice();
		swapped[0]! ^= 1;
		results["3/4. encrypted note swapped after proving"] = simulate(relayer, { proof, checked, encryptedOutput0: swapped });
		// 7. More money in the public amount than was proven.
		results["7. public amount raised after proving"] = simulate(relayer, { proof, checked, publicAmount: checked.spend.public.publicAmount + STROOPS_PER_XLM });
		// 1/2/5. A proof nobody could make without the team signature: random bytes.
		const forged = { a: bytesToHex(crypto.getRandomValues(new Uint8Array(64))), b: bytesToHex(crypto.getRandomValues(new Uint8Array(128))), c: bytesToHex(crypto.getRandomValues(new Uint8Array(64))) };
		results["1/2/5. forged proof"] = simulate(relayer, { proof: forged, checked });
		// Expiry: a correctly signed and proven spend whose approval window has passed.
		const old = now - EXPIRY_LEDGERS - 100;
		const stale = await checkProposal(ctx, buildProposal(ctx, { kind: "deposit", amount: STROOPS_PER_XLM }, old), old);
		results["expired approval"] = simulate(relayer, { proof: await prove(stale), checked: stale });

		// The hosted relayer's SDK gateway, simulation only (no key here): it must
		// encode the call exactly as the pool expects, and see the same refusals.
		const sdk = sdkGateway({ rpcUrl: deployment.rpcUrl, pool: deployment.pool, networkPassphrase: Networks.TESTNET, relayerAddress: relayer });
		const asRequest = (c: CheckedProposal, p: typeof proof, e0 = c.ext.encryptedOutput0) => ({
			proof: p,
			pub: { root: c.spend.public.root.toString(), publicAmount: c.spend.public.publicAmount.toString(), extDataHash: c.spend.public.extDataHash.toString(), expiry: Number(c.spend.public.expiry), inputNullifier: c.spend.public.inputNullifier.map(String) as [string, string], outputCommitment: c.spend.public.outputCommitment.map(String) as [string, string] },
			ext: { recipient: c.ext.recipient, extAmount: c.ext.extAmount.toString(), encryptedOutput0: bytesToHex(e0), encryptedOutput1: bytesToHex(c.ext.encryptedOutput1) },
		});
		const sdkValid = await sdk.simulate(asRequest(checked, proof));
		const sdkSwapped = await sdk.simulate(asRequest(checked, proof, swapped));
		console.log(`  sdk gateway, untouched: ${JSON.stringify(sdkValid)}; swapped note: ${JSON.stringify(sdkSwapped)}`);
		expect(sdkValid.status).toBe("confirmed");
		expect(sdkSwapped).toEqual({ status: "failed", reason: "pool refused it (error 10)" });
		expect(await sdk.isSpent(checked.spend.public.inputNullifier[0]!.toString())).toBe(false);

		// 6. Send the valid spend for real, then try it again.
		const pub = checked.spend.public;
		// Sent through the hosted relayer's path (transact checks + SDK gateway: build,
		// simulate, sign, send, wait), signed by the CLI so the key stays in its store.
		const signing = sdkGateway({ rpcUrl: deployment.rpcUrl, pool: deployment.pool, networkPassphrase: Networks.TESTNET, relayerAddress: relayer, sign: cliSigner("conclave-relayer") });
		const sent = await transact({ pool: deployment.pool, token: deployment.token, network: "testnet", identity: "conclave-relayer", relayerAddress: relayer }, {
			proof,
			pub: { root: pub.root.toString(), publicAmount: pub.publicAmount.toString(), extDataHash: pub.extDataHash.toString(), expiry: Number(pub.expiry), inputNullifier: pub.inputNullifier.map(String) as [string, string], outputCommitment: pub.outputCommitment.map(String) as [string, string] },
			ext: { recipient: checked.ext.recipient, extAmount: checked.ext.extAmount.toString(), encryptedOutput0: bytesToHex(checked.ext.encryptedOutput0), encryptedOutput1: bytesToHex(checked.ext.encryptedOutput1) },
		}, signing);
		expect(sent.status).toBe("confirmed");
		expect("tx" in sent && sent.tx).toMatch(/^[0-9a-f]{64}$/);
		// Sending the same request again through the relayer: settled by the nullifier, not resent.
		const again = await transact({ pool: deployment.pool, token: deployment.token, network: "testnet", identity: "conclave-relayer", relayerAddress: relayer }, asRequest(checked, proof), signing);
		console.log(`  relayer, same request again: ${JSON.stringify(again)}`);
		expect(again.status).toBe("confirmed");
		expect(again).toEqual({ status: "confirmed", note: "already applied" });
		results["6. the same spend sent again"] = simulate(relayer, { proof, checked });
		expect(await sdk.isSpent(checked.spend.public.inputNullifier[0]!.toString())).toBe(true);
		const sdkReplay = await sdk.simulate(asRequest(checked, proof));
		console.log(`  sdk gateway, replay: ${JSON.stringify(sdkReplay)}`);
		expect(sdkReplay).toEqual({ status: "failed", reason: "pool refused it (error 9)" });

		console.log(`valid deposit sent: ${JSON.stringify(sent)}`);
		for (const [name, code] of Object.entries(results)) console.log(`  ${name}: ${code === null ? "accepted" : `refused (pool error ${code})`}`);
		for (const [name, code] of Object.entries(results)) if (!name.startsWith("control")) expect(code, name).toMatch(/^\d+$/);
	}, 900_000);
});
