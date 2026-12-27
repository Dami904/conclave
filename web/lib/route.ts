// Routes live after `#`, which never reaches a server (an invite's secret is
// there). Anything that does not parse is the landing page.

export type WalletPage = "overview" | "pay" | "activity" | "receive" | "members" | "messages" | "payment";

export type Route =
	| { page: "landing" }
	/** Something after # that is no page of ours: a mistyped or cut-off link. */
	| { page: "broken" }
	/** The docs: their home, or one article. */
	| { page: "docs"; slug?: string }
	| { page: "privacy" }
	| { page: "new" }
	| { page: "join"; hash: string }
	| { page: "repair"; hash: string }
	| { page: "request"; hash: string }
	| { page: "chats" }
	| { page: "chat-link"; hash: string }
	| { page: "chat"; id: string }
	| { page: "approvals" }
	| { page: "contacts" }
	| { page: "security" }
	| { page: "wallet"; id: string; sub: WalletPage; arg?: string };

const WALLET_PAGES: readonly WalletPage[] = ["overview", "pay", "activity", "receive", "members", "messages"];

/** The landing page, and the sections on it that its own links jump to. */
const LANDING_ANCHORS = new Set(["", "how", "tour", "locked-wallets", "features", "who", "compare", "safety", "faq"]);

export function parseRoute(hash: string): Route {
	const h = hash.replace(/^#/, "");
	if (LANDING_ANCHORS.has(h)) return { page: "landing" };
	if (h === "docs") return { page: "docs" };
	// The help page became the docs' questions article; old links still land there.
	if (h === "help") return { page: "docs", slug: "questions" };
	const doc = /^docs\/([a-z-]+)$/.exec(h);
	if (doc) return { page: "docs", slug: doc[1]! };
	if (h.startsWith("docs/")) return { page: "broken" };
	if (h.startsWith("join=")) return { page: "join", hash: h };
	if (h === "repair" || h.startsWith("repair=")) return { page: "repair", hash: h };
	if (h.startsWith("pay=")) return { page: "request", hash: h };
	if (h.startsWith("chat=")) return { page: "chat-link", hash: h };
	if (h === "chats") return { page: "chats" };
	const dm = /^dm=([0-9a-f]{32})$/.exec(h);
	if (dm) return { page: "chat", id: dm[1]! };
	if (h.startsWith("dm=")) return { page: "broken" };
	if (h === "privacy" || h === "new" || h === "approvals" || h === "contacts" || h === "security") return { page: h };
	const m = /^w=([0-9a-f]{32})(?:\/([a-z]+)(?:\/([0-9a-f]{12}))?)?$/.exec(h);
	if (!m) return { page: "broken" };
	const [, id, sub, arg] = m;
	if (sub === "p" && arg) return { page: "wallet", id: id!, sub: "payment", arg };
	const page = WALLET_PAGES.find((p) => p === sub);
	return { page: "wallet", id: id!, sub: page ?? "overview" };
}

/** The `#…` link for a wallet page. */
export function walletHref(id: string, sub: WalletPage = "overview", arg?: string): string {
	if (sub === "payment") return `#w=${id}/p/${arg}`;
	return sub === "overview" ? `#w=${id}` : `#w=${id}/${sub}`;
}
