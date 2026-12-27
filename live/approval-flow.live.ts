// live:approval-flow — the app's own flow on testnet, without a screen:
// propose -> each approver checks -> approve -> sign -> combine -> prove ->
// relayer submits. A deposit, then a private payment to another team.
import { existsSync } from "node:fs";
import { rpc } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
// @ts-expect-error snarkjs ships no types
import * as snarkjs from "snarkjs";
import { type SignerState, aggregate, approve, signIfChosen, spendViews } from "../src/core/approval";
import { emptyHistory, syncHistory } from "../src/core/history";
import { toSorobanProof } from "../src/core/proof";
import { type Proposal, STROOPS_PER_XLM, buildProposal, checkProposal } from "../src/core/proposal";
import type { Doc } from "../src/core/setup";
import { withSignature } from "../src/core/spend";
import { scanWallet, teamAddress } from "../src/core/wallet";
import { transact } from "../src/relayer/transact";
import { makeTeam } from "../test/support";
import { address, deployment, latestLedger, nodeHasher } from "./node";

/** An account's XLM balance in stroops, from Horizon. */
async function nativeBalance(account: string): Promise<bigint> {
	const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${account}`);
	const j = (await r.json()) as { balances: { asset_type: string; balance: string }[] };
	const [whole, frac = ""] = j.balances.find((b) => b.asset_type === "native")!.balance.split(".");
	return BigInt(whole!) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0"));
}

const team = makeTeam(["conclave/v1/seat/1", "conclave/v1/seat/2", "conclave/v1/seat/3"]);
const other = makeTeam(["conclave/v1/seat/1", "conclave/v1/seat/2", "conclave/v1/seat/3"]);

describe.skipIf(!existsSync("deployments/testnet.json"))("live: the app's approval flow", () => {
	it("deposits and pays privately through proposals, approvals and the relayer", async () => {
		const hasher = await nodeHasher();
		const server = new rpc.Server(deployment.rpcUrl);
		const relayer = address("conclave-relayer");
		const cfg = { pool: deployment.pool, token: deployment.token, network: "testnet", identity: "conclave-relayer", relayerAddress: relayer };
		let history = await syncHistory(server, deployment.pool, emptyHistory(deployment.deployedLedger));
		const ctx = async () => ({ hasher, team, wallet: await scanWallet(hasher, team, history), pool: deployment.pool, token: deployment.token, relayer });

		const run = async (p: Proposal, seats: number[]) => {
			const ledger = await latestLedger();
			const docs: Doc[] = [{ path: `spend/${p.id}/proposal`, by: 1, body: p }];
			const states: Record<number, SignerState> = {};
			const checked = await checkProposal(await ctx(), p, ledger);
			console.log(`  devices show: ${checked.words}`);
			for (const s of seats) {
				const mine = await checkProposal(await ctx(), p, ledger);
				expect(mine.spend.message).toBe(checked.spend.message);
				const r = approve({ nonces: {} }, team.keys[s - 1]!, spendViews(docs)[0]!, s);
				states[s] = r.state;
				docs.push({ ...r.write, by: s });
			}
			for (const s of seats) {
				const r = signIfChosen(states[s]!, team.keys[s - 1]!, spendViews(docs)[0]!, s, 2, checked.spend.message);
				if (r.write) docs.push({ ...r.write, by: s });
			}
			const sig = aggregate(team.keys[0]!, spendViews(docs)[0]!, 2, checked.spend.message)!;
			const t = performance.now();
			const { proof } = await snarkjs.groth16.fullProve(withSignature(checked.spend, sig), "build/circuits/group_tx_2_2_js/group_tx_2_2.wasm", "build/keys/group_tx_2_2.zkey");
			console.log(`  proof in ${((performance.now() - t) / 1000).toFixed(1)} s`);
			const pub = checked.spend.public;
			const send = () => transact(cfg, {
				proof: toSorobanProof(proof),
				pub: {
					root: pub.root.toString(), publicAmount: pub.publicAmount.toString(), extDataHash: pub.extDataHash.toString(), expiry: Number(pub.expiry),
					inputNullifier: pub.inputNullifier.map(String) as [string, string], outputCommitment: pub.outputCommitment.map(String) as [string, string],
				},
				ext: {
					recipient: checked.ext.recipient, extAmount: checked.ext.extAmount.toString(),
					encryptedOutput0: Buffer.from(checked.ext.encryptedOutput0).toString("hex"), encryptedOutput1: Buffer.from(checked.ext.encryptedOutput1).toString("hex"),
				},
			});
			// Unknown means "maybe": resending is safe, the pool applies a spend once.
			let result = await send();
			for (let attempt = 1; result.status === "unknown" && attempt <= 3; attempt++) {
				console.log(`  relayer: unknown (${result.reason}); trying again`);
				await new Promise((r) => setTimeout(r, 10_000));
				result = await send();
			}
			console.log(`  relayer: ${JSON.stringify(result)}`);
			expect(result.status).toBe("confirmed");
			history = await syncHistory(server, deployment.pool, history);
			return result;
		};

		const dep = await run(buildProposal(await ctx(), { kind: "deposit", amount: 5n * STROOPS_PER_XLM }, await latestLedger()), [1, 3]);
		expect((await scanWallet(hasher, team, history)).balance).toBe(5n * STROOPS_PER_XLM);

		const to = await teamAddress(hasher, other);
		const pay = await run(buildProposal(await ctx(), { kind: "pay", amount: 2n * STROOPS_PER_XLM, to }, await latestLedger()), [2, 3]);
		expect((await scanWallet(hasher, team, history)).balance).toBe(3n * STROOPS_PER_XLM);
		expect((await scanWallet(hasher, other, history)).balance).toBe(2n * STROOPS_PER_XLM);
		// The receiving team sees it as received, and the payer's change is not.
		const payee = await scanWallet(hasher, other, history);
		expect(payee.notes.filter((n) => !n.spent).map((n) => n.amount)).toEqual([2n * STROOPS_PER_XLM]);

		// Cash out 1 XLM publicly to conclave-admin; its balance must rise by exactly 1 XLM.
		const dest = address("conclave-admin");
		const before = await nativeBalance(dest);
		const out = await run(buildProposal(await ctx(), { kind: "withdraw", amount: STROOPS_PER_XLM, to: dest }, await latestLedger()), [1, 2]);
		expect((await scanWallet(hasher, team, history)).balance).toBe(2n * STROOPS_PER_XLM);
		expect((await nativeBalance(dest)) - before).toBe(STROOPS_PER_XLM);
		console.log(`deposit tx ${dep.status === "confirmed" ? dep.tx : "?"}; private payment tx ${pay.status === "confirmed" ? pay.tx : "?"}; cash out tx ${out.status === "confirmed" ? out.tx : "?"}`);
	}, 900_000);
});
