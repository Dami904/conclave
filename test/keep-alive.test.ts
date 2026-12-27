// keep-alive.sh extends what scripts/keep-alive-targets.mjs lists: every pool in the record, then the verifier.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs script, no types
import { keepAliveTargets } from "../scripts/keep-alive-targets.mjs";

describe("keep-alive targets", () => {
	it("an older record: the one XLM pool and the verifier", () => {
		expect(keepAliveTargets({ pool: "CX", verifier: "CV" })).toEqual(["pool-xlm:CX", "verifier:CV"]);
	});
	it("a record with a USDC pool: both pools, then the verifier", () => {
		const d = { pool: "CX", verifier: "CV", pools: [{ asset: "XLM", pool: "CX" }, { asset: "USDC", pool: "CU" }] };
		expect(keepAliveTargets(d)).toEqual(["pool-xlm:CX", "pool-usdc:CU", "verifier:CV"]);
	});
	it("never drops the top-level pool, even if the list leaves it out", () => {
		expect(keepAliveTargets({ pool: "CX", verifier: "CV", pools: [{ asset: "USDC", pool: "CU" }] })).toEqual(["pool-xlm:CX", "pool-usdc:CU", "verifier:CV"]);
	});
});
