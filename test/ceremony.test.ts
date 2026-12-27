// The ceremony's checks: phase 1 must be the published file, and the beacon a ledger
// closed after the last contribution.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error: plain ESM script without types
import { beaconFromLedger, checkPhase1, contributionHash, fileBlake2b, transcriptLine } from "../scripts/ceremony-lib.mjs";

describe("ceremony checks", () => {
	it("refuses a phase-1 file that is not the published one", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ceremony-"));
		const f = join(dir, "fake.ptau");
		writeFileSync(f, "ptau but not really");
		await expect(checkPhase1(f)).rejects.toThrow(/not the pinned phase-1 file/);
		const real = await fileBlake2b(f);
		await expect(checkPhase1(f, real)).resolves.toBe(real);
	});

	it("takes a beacon only from a ledger closed after the last contribution", () => {
		const ledger = { hash: "ab".repeat(32), closed_at: "2026-12-24T10:00:00Z" };
		expect(beaconFromLedger(ledger, Date.parse("2026-12-24T09:00:00Z"))).toBe("ab".repeat(32));
		expect(() => beaconFromLedger(ledger, Date.parse("2026-12-24T11:00:00Z"))).toThrow(/closed before/);
		expect(() => beaconFromLedger({ hash: "xyz", closed_at: ledger.closed_at })).toThrow(/usable hash/);
	});

	it("keeps transcript lines to one table row", () => {
		expect(transcriptLine({ n: 1, kind: "contribution", name: "Ada | x\nnew", at: "t", hash: "ab12" })).toBe("| 1 | contribution | Ada   x new | t | `ab12` |");
	});

	it("keeps the whole 512-bit contribution hash snarkjs prints, colours and all", () => {
		const full = "ba9935cc43996f22bea59585d0cc4353a2ae8e92153c919131a32008fcd66dff7c2c2dfc83f154c94357e1f069659c1bb75abf6d091499abd3b5c4f1929bd595";
		const rows = full.match(/.{32}/g)!.map((r) => `\t\t${r.match(/.{8}/g)!.join(" ")}`);
		const out = `\x1b[32;22m[INFO]  \x1b[39;1msnarkJS\x1b[0m: Circuit Hash: \n\t\t11111111 22222222\nContribution Hash: \n${rows.join("\n")}\nmore text deadbeef\n`;
		expect(contributionHash(out)).toBe(full);
		expect(() => contributionHash("Contribution Hash:\n\t\tabcdef01\n")).toThrow(/whole contribution hash/);
	});

	it("writes a whole 512-bit hash into the record, and only a hash", () => {
		const h = "ab".repeat(64);
		expect(transcriptLine({ n: 1, kind: "contribution", name: "x", at: "t", hash: h })).toContain(`\`${h}\``);
		expect(() => transcriptLine({ n: 1, kind: "contribution", name: "x", at: "t", hash: "| injected" })).toThrow(/not a hash/);
	});
});
