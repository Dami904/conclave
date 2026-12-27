// The try-alone guide ticks each step from what the wallet has really sent, never from clicks.
import { describe, expect, it } from "vitest";
import { demoSteps } from "../web/lib/demoGuide";

const p = (kind: "deposit" | "pay" | "withdraw", sent?: string, extra = {}) => ({ id: kind + (sent ?? ""), kind, sent, ...extra });

describe("demo guide", () => {
	it("starts with nothing done, and the first step next", () => {
		const s = demoSteps([]);
		expect(s.map((x) => [x.key, x.done])).toEqual([["deposit", false], ["withdraw", false], ["pay", false], ["outsiders", false]]);
		expect(s.find((x) => x.next)?.key).toBe("deposit");
	});

	it("ticks a step only when that kind of payment was sent, and links its transaction", () => {
		const s = demoSteps([p("deposit"), p("withdraw", "tx2")]);
		expect(s.find((x) => x.key === "deposit")?.done).toBe(false); // proposed, not sent
		expect(s.find((x) => x.key === "withdraw")).toMatchObject({ done: true, tx: "tx2" });
		expect(s.find((x) => x.next)?.key).toBe("deposit");
	});

	it("ignores called-off and refused payments, and is finished once all three kinds were sent", () => {
		expect(demoSteps([p("deposit", "a", { cancelled: true }), p("deposit", "b", { refused: "no" })])[0]!.done).toBe(false);
		const all = demoSteps([p("deposit", "t1"), p("withdraw", "t2"), p("pay", "t3")]);
		expect(all.every((x) => x.done)).toBe(true);
		expect(all.find((x) => x.key === "outsiders")?.txs).toEqual(["t1", "t2", "t3"]);
		expect(all.some((x) => x.next)).toBe(false);
	});
});

describe("demo wallet names", () => {
	it("numbers a second demo, so a payment between two demos is easy to follow", async () => {
		const { demoName } = await import("../web/lib/demoGuide");
		expect(demoName([], "XLM")).toBe("Demo wallet");
		expect(demoName(["Demo wallet"], "XLM")).toBe("Demo wallet 2");
		expect(demoName(["Demo wallet", "Demo wallet 2", "Studio"], "USDC")).toBe("USDC demo 3");
		expect(demoName(["Studio"], "USDC")).toBe("USDC demo");
	});
});
