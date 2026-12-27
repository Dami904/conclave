// Notifications: only payments that newly need this device, nothing on the first pass,
// and no amounts or recipients in the text.
import { describe, expect, it } from "vitest";
import type { WalletInbox } from "../web/lib/inbox";
import { toNotify } from "../web/lib/notify";

const item = (id: string, needsMe: boolean) =>
	({ id, by: 2, byName: "Bo", kind: "pay", amount: 123n, to: "conclave2.secret", approvals: [2], threshold: 2, expiry: 9, needsMe }) as WalletInbox["items"][number];
const inbox = (...items: WalletInbox["items"]): WalletInbox[] => [{ walletId: "w1", name: "Rent", asset: "XLM", items }];

describe("notifications", () => {
	it("says nothing on the first pass, then only new payments that need this device", () => {
		const first = toNotify(undefined, inbox(item("a", true)));
		expect(first.say).toEqual([]);
		const next = toNotify(first.seen, inbox(item("a", true), item("b", true), item("c", false)));
		expect(next.say).toEqual([{ tag: "w1/b", text: "A payment is waiting for your approval." }]);
		expect(JSON.stringify(next.say)).not.toMatch(/123|secret|Bo|Rent/);
		expect(toNotify(next.seen, inbox(item("a", true), item("b", true))).say).toEqual([]);
	});
});
