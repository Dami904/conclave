// A device believes a definite answer only when the relayer gave one.
import { describe, expect, it } from "vitest";
import { readRelayerAnswer } from "../src/core/relayerAnswer";

describe("reading the relayer's answer", () => {
	it("believes confirmed and failed only from a proper answer", () => {
		expect(readRelayerAnswer(200, JSON.stringify({ status: "confirmed", tx: "ab" }))).toEqual({ status: "confirmed", tx: "ab" });
		expect(readRelayerAnswer(200, JSON.stringify({ status: "failed", reason: "pool refused it (error 7)" })).status).toBe("failed");
		expect(readRelayerAnswer(400, JSON.stringify({ status: "failed", reason: "bad request" })).status).toBe("failed");
	});

	it("treats limits, server errors and odd bodies as try-later", () => {
		expect(readRelayerAnswer(429, JSON.stringify({ status: "unknown", reason: "busy", retryAfterSec: 300 }))).toEqual({ status: "unknown", reason: "busy", retryAfterSec: 300 });
		expect(readRelayerAnswer(429, JSON.stringify({ status: "failed", reason: "old server" })).status).toBe("unknown");
		expect(readRelayerAnswer(502, "<html>Bad gateway</html>").status).toBe("unknown");
		expect(readRelayerAnswer(503, JSON.stringify({ status: "confirmed" })).status).toBe("unknown");
		expect(readRelayerAnswer(200, "null").status).toBe("unknown");
	});
});
