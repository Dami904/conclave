"use client";
// Routes on the part of the URL after `#`, which never reaches a server: an
// invite's secret lives there. Everything renders in the browser only (the
// wallet lives in this device's storage), so the static export holds a shell.
import { useEffect, useState } from "react";
import { parseRoute } from "../lib/route";
import { Docs } from "./Docs";
import { Home } from "./Home";
import { Join } from "./Join";
import { ChatLinkPage, ChatView, ChatsPage } from "./DirectChats";
import { PayRequestPage } from "./PayRequest";
import { RepairDevice } from "./Repair";
import { UnlockPage, useVault } from "./Lock";
import { AddressBook } from "./AddressBook";
import { Approvals, Create, Privacy, BrokenLink } from "./Pages";
import { Security } from "./Security";
import { Shell } from "./Shell";
import { WalletScreen } from "./WalletScreen";

function useHash(): string | undefined {
	const [hash, setHash] = useState<string>();
	useEffect(() => {
		const read = () => setHash(location.hash.slice(1));
		read();
		window.addEventListener("hashchange", read);
		return () => window.removeEventListener("hashchange", read);
	}, []);
	return hash;
}

export function App() {
	const hash = useHash();
	const vault = useVault();
	if (hash === undefined) return <p className="muted">Loading…</p>;
	const route = parseRoute(hash);
	if (route.page === "landing") return <Home />;
	// The docs are public pages with their own frame, readable on a locked device too.
	if (route.page === "docs") return <Docs slug={route.slug} />;
	// A locked device shows only the unlock page (and the public explainer).
	if (vault.locked && route.page !== "privacy" && route.page !== "broken") return <UnlockPage />;
	return (
		<Shell route={route}>
			{route.page === "join" ? <Join hash={route.hash} /> : null}
			{route.page === "repair" ? <RepairDevice hash={route.hash} /> : null}
			{route.page === "request" ? <PayRequestPage hash={route.hash} /> : null}
			{route.page === "chats" ? <ChatsPage /> : null}
			{route.page === "chat-link" ? <ChatLinkPage hash={route.hash} /> : null}
			{route.page === "chat" ? <ChatView id={route.id} /> : null}
			{route.page === "new" ? <Create /> : null}
			{route.page === "privacy" ? <Privacy /> : null}
			{route.page === "approvals" ? <Approvals /> : null}
			{route.page === "contacts" ? <AddressBook /> : null}
			{route.page === "security" ? <Security /> : null}
			{route.page === "broken" ? <BrokenLink /> : null}
			{/* One wallet stays mounted across its pages, so its runners keep running. */}
			{route.page === "wallet" ? <WalletScreen key={route.id} walletId={route.id} sub={route.sub} arg={route.arg} /> : null}
		</Shell>
	);
}
