// The spending rule: a 2-of-3 team signature lets the team spend, and every
// way of cheating is refused by the circuit itself.
//
// Needs the compiled circuits: `pnpm circuits:build`.
import { beforeAll, describe, expect, it } from "vitest";
import { babyjubjub } from "@noble/curves/misc.js";
import { schnorrSign } from "../packages/frost-bjj/src/index";
import { type Calc, type Team, buildPayment, field, loadCalc, makeTeam, neg, outCommitment, teamSign, useHelpers } from "./support";

let spend: Calc;
let mutant: Calc;

const accepts = (input: object) => expect(spend.calculateWitness(input, true)).resolves.toBeDefined();
const refuses = (input: object) => expect(spend.calculateWitness(input, true)).rejects.toThrow();

describe("team spending rule (2-of-3)", () => {
	let team: Team;
	beforeAll(async () => {
		const [s, h, m] = await Promise.all([
			loadCalc("group_tx_test"),
			loadCalc("note_helpers"),
			loadCalc("group_tx_nosig"),
		]);
		spend = s;
		mutant = m;
		useHelpers(h, 5);
		team = makeTeam();
	});

	it("accepts a payment signed by any two members", async () => {
		await accepts(await buildPayment(team, { signers: [0, 1] }));
		await accepts(await buildPayment(team, { signers: [1, 2] }));
		await accepts(await buildPayment(team, { signers: [0, 2] }));
	});

	it("one member alone cannot produce a signature", async () => {
		await expect(buildPayment(team, { signers: [0] })).rejects.toThrow();
	});

	it("refuses a signature by a member's share used as if it were the whole key", async () => {
		const share = team.keys[0]!.secret.signingShare as unknown as Uint8Array;
		const secretKey = babyjubjub.Point.Fn.fromBytes(share);
		await refuses(await buildPayment(team, { sign: (message) => schnorrSign({ message, secretKey }) }));
	});

	it("refuses a signature by another team", async () => {
		const other = makeTeam(["dave", "erin", "frank"]);
		await refuses(await buildPayment(team, { sign: (msg) => teamSign(other, [0, 1], msg) }));
	});

	it("knowing only the view key cannot spend", async () => {
		await refuses(await buildPayment(team, { sign: () => ({ s: field(), e: field() }) }));
	});

	it("refuses if the recipient's amount is changed after approval", async () => {
		const input = await buildPayment(team);
		const changed = await outCommitment(70n, input.outPubkey[0]!, input.outBlinding[0]!);
		const changedChange = await outCommitment(30n, input.outPubkey[1]!, input.outBlinding[1]!);
		await refuses({ ...input, outAmount: [70n, 30n], outputCommitment: [changed, changedChange] });
	});

	it("refuses if the recipient is changed after approval", async () => {
		const input = await buildPayment(team);
		const thief = field();
		const stolen = await outCommitment(input.outAmount[0]!, thief, input.outBlinding[0]!);
		await refuses({ ...input, outPubkey: [thief, input.outPubkey[1]!], outputCommitment: [stolen, input.outputCommitment[1]!] });
	});

	it("refuses if the external data (public recipient, notes) is changed", async () => {
		await refuses({ ...(await buildPayment(team)), extDataHash: field() });
	});

	it("refuses if the expiry is changed", async () => {
		await refuses({ ...(await buildPayment(team)), expiry: 999999999n });
	});

	it("refuses a signature from a different payment", async () => {
		const first = await buildPayment(team);
		const second = await buildPayment(team);
		await refuses({ ...second, sigS: first.sigS, sigE: first.sigE });
	});

	it("refuses creating money, even with a valid signature", async () => {
		await refuses(await buildPayment(team, { pay: 60n, change: 50n }));
	});

	it("refuses withdrawing more than the note holds, even with a valid signature", async () => {
		await refuses(await buildPayment(team, { pay: 0n, change: 0n, publicAmount: neg(200n) }));
	});

	it("accepts a correctly signed withdrawal of the whole note", async () => {
		await accepts(await buildPayment(team, { pay: 0n, change: 0n, publicAmount: neg(100n) }));
	});

	it("refuses the wrong view key", async () => {
		await refuses({ ...(await buildPayment(team)), viewKey: field() });
	});

	it("refuses spending the same note twice in one transaction", async () => {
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

	it("refuses a note that is not in the tree", async () => {
		await refuses({ ...(await buildPayment(team)), root: field() });
	});

	it("guard check: with the signature check removed, a forged spend gets through", async () => {
		// Proves the refusals above come from the signature check, not by accident.
		const forged = await buildPayment(team, { sign: () => ({ s: field(), e: field() }) });
		await refuses(forged);
		await expect(mutant.calculateWitness(forged, true)).resolves.toBeDefined();
	});
});
