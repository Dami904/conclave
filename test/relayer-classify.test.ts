// The relayer must never report "failed" (nothing was spent) unless it is
// sure the transaction was never sent. Samples are real Stellar CLI output.
import { describe, expect, it } from "vitest";
import { classifyCli } from "../src/relayer/transact";

const HASH = "e7bb5f144a76aa0503156e5dd987405915b2dd7df06087b21f1b297b6431e030";

describe("relayer outcome from the CLI", () => {
	it("refused in simulation: failed, with the pool's error code", () => {
		expect(classifyCli({ status: 1, err: "❌ error: transaction simulation failed: HostError: Error(Contract, #8)", timedOut: false })).toEqual({ status: "failed", reason: "pool refused it (error 8)" });
	});

	it("simulated, then the submission timed out: unknown, never failed", () => {
		const err = "ℹ️ Simulating transaction…\n🌎 Sending transaction…\n❌ error: transaction submission failed: No status yet:  RequestTimeout";
		expect(classifyCli({ status: 1, err, timedOut: false }).status).toBe("unknown");
	});

	it("killed by our own timeout, or no CLI at all: unknown", () => {
		expect(classifyCli({ status: null, err: "ℹ️ Simulating transaction…", timedOut: true }).status).toBe("unknown");
		expect(classifyCli({ status: null, err: "spawn stellar ENOENT", timedOut: false }).status).toBe("unknown");
	});

	it("success: confirmed with the transaction hash", () => {
		const err = `ℹ️ Simulating transaction…\n🌎 Sending transaction…\n🔗 https://stellar.expert/explorer/testnet/tx/${HASH}\n✅ Transaction submitted successfully!`;
		expect(classifyCli({ status: 0, err, timedOut: false })).toEqual({ status: "confirmed", tx: HASH });
	});
});
