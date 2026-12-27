"use client";
// The app frame: a side menu with this device's wallets (each with its badge),
// the open wallet's pages, and the approvals inbox with a live count.
import { type ReactNode, useEffect, useState } from "react";
import { type WalletInbox, readInbox } from "../lib/inbox";
import { show, toNotify } from "../lib/notify";
import { type Route, type WalletPage, walletHref } from "../lib/route";
import { type Saved, savedWallets } from "../lib/wallets";
import { WalletBadge, Wordmark } from "./Art";

const INBOX_MS = 20_000;

const WALLET_PAGES: { sub: WalletPage; label: string }[] = [
	{ sub: "overview", label: "Overview" },
	{ sub: "pay", label: "New payment" },
	{ sub: "activity", label: "Activity" },
	{ sub: "receive", label: "Receive" },
	{ sub: "messages", label: "Messages" },
	{ sub: "members", label: "Members & device" },
];

/** Open payments across every wallet, read every 20 s. */
export function useInbox(): WalletInbox[] | undefined {
	const [inbox, setInbox] = useState<WalletInbox[]>();
	useEffect(() => {
		let stop = false;
		let seen: Set<string> | undefined;
		const read = () =>
			readInbox()
				.then((x) => {
					if (stop) return;
					setInbox(x);
					const n = toNotify(seen, x);
					seen = n.seen;
					show(n.say);
				})
				.catch((e) => console.error("reading the inbox failed", e));
		void read();
		const t = setInterval(read, INBOX_MS);
		return () => {
			stop = true;
			clearInterval(t);
		};
	}, []);
	return inbox;
}

export function walletLabel(saved: Saved): string {
	if (saved.alone) return "demo · every member here";
	if (!saved.state.key) return "setting up";
	return `${saved.state.params?.threshold} of ${saved.state.params?.total} · ${saved.state.myName}`;
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	const [wallets, setWallets] = useState<{ id: string; saved: Saved }[]>([]);
	const inbox = useInbox();
	useEffect(() => setWallets(savedWallets()), []);
	// Close the phone menu after moving to another page.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on every route change by design.
	useEffect(() => setOpen(false), [route]);

	const waiting = inbox?.reduce((n, w) => n + w.items.filter((x) => x.needsMe).length, 0) ?? 0;
	const current = route.page === "wallet" ? route : undefined;

	return (
		<div className="shell">
			{/* Focus moves to the page; the address stays as it is (the hash is the app's route). */}
			<button type="button" className="sr-only skip" onClick={() => document.getElementById("main")?.focus()}>
				Skip to the page
			</button>
			<nav className={open ? "side open" : "side"} aria-label="Conclave">
				<div className="menu-top">
					<Wordmark />
					<button type="button" className="secondary menu-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
						Menu
					</button>
				</div>
				<div className="menu-body">
					<div>
						<h2>Wallets</h2>
						<ul>
							{wallets.map(({ id, saved }) => (
								<li key={id}>
									<a className="wallet-link" href={walletHref(id)} aria-current={current?.id === id && current.sub === "overview" ? "page" : undefined}>
										<WalletBadge id={id} />
										<span>
											{saved.state.params?.name || "Joining…"}
											<small>{walletLabel(saved)}</small>
										</span>
									</a>
									{current?.id === id && saved.state.key ? (
										<ul className="sub">
											{WALLET_PAGES.slice(1).map((p) => (
												<li key={p.sub}>
													<a href={walletHref(id, p.sub)} aria-current={current.sub === p.sub ? "page" : undefined}>
														{p.label}
													</a>
												</li>
											))}
										</ul>
									) : null}
								</li>
							))}
							<li>
								<a className="new" href="#new" aria-current={route.page === "new" ? "page" : undefined}>
									+ New wallet
								</a>
							</li>
						</ul>
					</div>
					<div>
						<h2>Everywhere</h2>
						<ul>
							<li>
								<a href="#approvals" aria-current={route.page === "approvals" ? "page" : undefined}>
									Waiting for you
									{waiting ? (
										<span className="count" id="inbox-count">
											{waiting}
										</span>
									) : null}
								</a>
							</li>
							<li>
								<a href="#contacts" aria-current={route.page === "contacts" ? "page" : undefined}>
									Address book
								</a>
							</li>
							<li>
								<a href="#chats" aria-current={route.page === "chats" || route.page === "chat" ? "page" : undefined}>
									Direct chats
								</a>
							</li>
							<li>
								<a href="#security" aria-current={route.page === "security" ? "page" : undefined}>
									Security &amp; recovery
								</a>
							</li>
							<li>
								<a href="#docs">Docs</a>
							</li>
							<li>
								<a href="#privacy" aria-current={route.page === "privacy" ? "page" : undefined}>
									What outsiders see
								</a>
							</li>
						</ul>
					</div>
					<p className="foot">
						Testnet only · not audited · <a href="/licenses/NOTICES.txt">Licences</a>
					</p>
				</div>
			</nav>
			<main className="page-main" id="main" tabIndex={-1}>
				{children}
			</main>
		</div>
	);
}
