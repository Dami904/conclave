// Plain-words helpers for the wallet screens: time left instead of ledger numbers, a short check
// code for long addresses, the proof's steps, what outsiders see, and a payment's page title.
import { describe, expect, it } from "vitest";
import { checkCode, outsidersSee, pageTitle, proofStep, timeLeft } from "../web/lib/paymentWords";

describe("time left, in words", () => {
	it("counts down from the expiry ledger at 5 s a ledger", () => {
		expect(timeLeft(1000, 1000 + 4296)).toBe("5 h 58 min left");
		expect(timeLeft(1000, 1000 + 60)).toBe("5 min left");
		expect(timeLeft(1000, 1005)).toBe("under a minute left");
		// 21,595 s is 5 h 59.9 min: never "5 h 60 min".
		expect(timeLeft(1000, 1000 + 4319)).toBe("6 h left");
		expect(timeLeft(1000, 1000 + 707)).toBe("59 min left");
		expect(timeLeft(1000, 1000 + 719)).toBe("1 h left");
	});
	it("says when it ran out", () => {
		expect(timeLeft(1000 + 1440, 1000)).toBe("ran out 2 h ago");
		expect(timeLeft(1000, 1000)).toBe("ran out just now");
	});
	it("says nothing it cannot know", () => {
		expect(timeLeft(1000, undefined)).toBe("unknown");
	});
});

describe("check codes for long addresses", () => {
	const a = `conclave2.${"ab".repeat(1100)}`;
	it("is short, readable and the same every time", () => {
		const c = checkCode(a);
		expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
		expect(checkCode(a)).toBe(c);
	});
	it("changes when one character of the address changes", () => {
		expect(checkCode(`${a.slice(0, -1)}c`)).not.toBe(checkCode(a));
	});
	it("ignores spaces and line breaks picked up while copying", () => {
		expect(checkCode(` ${a.slice(0, 50)}\n${a.slice(50)} `)).toBe(checkCode(a));
	});
});

describe("the proof's steps", () => {
	it("follows the runner's notes", () => {
		expect(proofStep(undefined, false)).toBe(0);
		expect(proofStep("Waiting for Bob to sign.", false)).toBe(0);
		expect(proofStep("Making the proof on this device…", false)).toBe(1);
		expect(proofStep("Proof made in 21.4 s. Sending…", false)).toBe(2);
		expect(proofStep("Sending again…", false)).toBe(2);
		expect(proofStep(undefined, true)).toBe(3);
	});
});

describe("what outsiders see", () => {
	it("names the public parts of each kind of payment, and only those", () => {
		expect(outsidersSee("deposit").join(" ")).toMatch(/amount/);
		expect(outsidersSee("withdraw").join(" ")).toMatch(/receiving account/);
		const pay = outsidersSee("pay").join(" ");
		expect(pay).toMatch(/proof/);
		expect(pay).not.toMatch(/amount:|receiving account/);
	});
});

describe("a payment page's title", () => {
	it("is the payment in words, shortened at a word", () => {
		expect(pageTitle("Cash out 2 XLM publicly to GAZGXJ…OXXV.")).toBe("Cash out 2 XLM publicly to GAZGXJ…OXXV");
		const long = pageTitle("Pay 1,000 USDC privately to a Conclave address that the team saved for the studio rent in December.");
		expect(long.length).toBeLessThanOrEqual(61);
		expect(long.endsWith("…")).toBe(true);
		expect(pageTitle(undefined)).toBe("A payment");
	});
});
