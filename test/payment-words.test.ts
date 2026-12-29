// Plain-words helpers for the wallet screens: time left instead of ledger numbers, a short check
// code for long addresses, the proof's steps, what outsiders see, and a payment's page title.
import { describe, expect, it } from "vitest";
import { short } from "../src/core/proposal";
import { checkCode, outsidersSee, pageTitle, proofStep, splitWords, timeLeft } from "../web/lib/paymentWords";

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

describe("a payment page's title, kept to one line on a phone", () => {
	const to = `conclave2.${"05e589a1".repeat(8)}fbV1pw`;
	const words = `Pay 6 XLM privately to ${short(to)}. 14 XLM stays in the wallet.`;
	it("is the first sentence only, without 'privately'", () => {
		expect(pageTitle(words)).toBe(`Pay 6 XLM to ${short(to)}`);
		expect(pageTitle("Pay 6.5 XLM privately to Bo. 1 XLM stays in the wallet.")).toBe("Pay 6.5 XLM to Bo");
	});
	it("names the address-book entry instead of the address", () => {
		expect(pageTitle(words, { address: to, name: "Landlord" })).toBe("Pay 6 XLM to Landlord");
		expect(pageTitle(`Paid 6 XLM privately to ${short(to)}.`, { address: to, name: "Landlord" })).toBe("Paid 6 XLM to Landlord");
	});
	it("ignores a name for another address", () => {
		expect(pageTitle(words, { address: `${to}x`, name: "Someone else" })).toBe(`Pay 6 XLM to ${short(to)}`);
	});
});

describe("a payment's words, split for the card", () => {
	it("keeps every word: the payment first, the rest after", () => {
		const words = "Pay 6 XLM privately to conclave2.05e589…fbV1pw. 14 XLM stays in the wallet.";
		const [first, rest] = splitWords(words);
		expect(first).toBe("Pay 6 XLM privately to conclave2.05e589…fbV1pw.");
		expect(rest).toBe("14 XLM stays in the wallet.");
		expect(`${first} ${rest}`).toBe(words);
	});
	it("does not split inside an amount or an address", () => {
		expect(splitWords("Pay 6.5 XLM privately to conclave2.ab…cd.")).toEqual(["Pay 6.5 XLM privately to conclave2.ab…cd.", ""]);
		expect(splitWords(undefined)).toEqual(["", ""]);
	});
});
