import { describe, expect, it } from "vitest";
import { formatInvite, parseInvite } from "../src/core/invite";
import { newWallet } from "../src/core/seal";

describe("invite links", () => {
	it("round-trips, with everything after #", () => {
		const w = newWallet();
		const link = formatInvite("https://conclave.example/app?x=1#old", w);
		expect(link.startsWith("https://conclave.example/app?x=1#join=")).toBe(true);
		const back = parseInvite(link);
		expect(back.walletId).toBe(w.walletId);
		expect(back.secret).toEqual(w.secret);
		expect(parseInvite(link.slice(link.indexOf("#")))).toEqual(back);
	});

	it("puts nothing secret before the #", () => {
		const w = newWallet();
		const link = formatInvite("https://conclave.example/", w);
		expect(link.split("#")[0]).toBe("https://conclave.example/");
	});

	it("refuses malformed links", () => {
		const w = newWallet();
		const good = formatInvite("https://x/", w);
		for (const bad of ["https://x/", "https://x/#join=", good.slice(0, -1), `${good}A`, good.replace("join=", "joim="), good.replace(/#join=./, "#join=Z")]) {
			expect(() => parseInvite(bad), bad).toThrow("not a Conclave invite");
		}
	});
});
