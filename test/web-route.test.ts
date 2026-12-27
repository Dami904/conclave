// The app's hash routes: the landing page and its anchors, the app's pages, and a "broken link" page for anything else.
import { describe, expect, it } from "vitest";
import { parseRoute, walletHref } from "../web/lib/route";

const ID = "0123456789abcdef0123456789abcdef";

describe("web routes", () => {
	it("reads wallet pages and payment links, and writes them back", () => {
		expect(parseRoute(`#w=${ID}`)).toEqual({ page: "wallet", id: ID, sub: "overview" });
		expect(parseRoute(`w=${ID}/activity`)).toEqual({ page: "wallet", id: ID, sub: "activity" });
		expect(parseRoute(`w=${ID}/p/aabbccddeeff`)).toEqual({ page: "wallet", id: ID, sub: "payment", arg: "aabbccddeeff" });
		for (const sub of ["overview", "pay", "activity", "receive", "members"] as const) expect(parseRoute(walletHref(ID, sub))).toMatchObject({ sub });
		expect(parseRoute(walletHref(ID, "payment", "aabbccddeeff"))).toMatchObject({ sub: "payment", arg: "aabbccddeeff" });
	});

	it("keeps an invite whole, and names a broken link instead of quietly showing the landing page", () => {
		expect(parseRoute("join=abc.def")).toEqual({ page: "join", hash: "join=abc.def" });
		expect(parseRoute("approvals")).toEqual({ page: "approvals" });
		expect(parseRoute("contacts")).toEqual({ page: "contacts" });
		expect(parseRoute("security")).toEqual({ page: "security" });
		expect(parseRoute("pay=conclave2.ab.cd&amount=5")).toEqual({ page: "request", hash: "pay=conclave2.ab.cd&amount=5" });
		expect(parseRoute("chats")).toEqual({ page: "chats" });
		// The docs, and their articles; the old help address opens the questions article.
		expect(parseRoute("docs")).toEqual({ page: "docs" });
		expect(parseRoute("docs/security")).toEqual({ page: "docs", slug: "security" });
		expect(parseRoute("docs/Bad_Slug")).toEqual({ page: "broken" });
		expect(parseRoute("help")).toEqual({ page: "docs", slug: "questions" });
		expect(parseRoute("chat=abc.def")).toEqual({ page: "chat-link", hash: "chat=abc.def" });
		expect(parseRoute(`dm=${"a".repeat(32)}`)).toEqual({ page: "chat", id: "a".repeat(32) });
		expect(parseRoute("dm=zz")).toEqual({ page: "broken" });
		expect(parseRoute("repair")).toEqual({ page: "repair", hash: "repair" });
		expect(parseRoute("repair=abc.def.3")).toEqual({ page: "repair", hash: "repair=abc.def.3" });
		for (const bad of ["w=XYZ", `w=${ID}x`, `w=${ID}/p/zz`, `w=${ID}/../x`, "javascript:alert(1)", "somethingodd", `w=${ID}0000`]) {
			expect(parseRoute(bad).page, bad).toBe("broken");
		}
		// The landing page and its own section anchors.
		for (const home of ["", "#", "how", "tour", "locked-wallets", "features", "who", "compare", "safety", "faq"]) expect(parseRoute(home)).toEqual({ page: "landing" });
		expect(parseRoute(`w=${ID}/unknown`)).toEqual({ page: "wallet", id: ID, sub: "overview" });
		expect(parseRoute("w=XYZ")).toEqual({ page: "broken" });
	});
});
