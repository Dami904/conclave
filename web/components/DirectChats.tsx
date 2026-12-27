"use client";
// Direct chats by contact link: start one and send the link, open someone's link,
// and talk. Each chat is a private mailbox for two; it is kept sealed on this device.
import { hexToBytes } from "@noble/hashes/utils.js";
import { useEffect, useMemo, useState } from "react";
import { DirectChat, SeatTakenError, formatChatLink, parseChatLink } from "../../src/core/directChat";
import { forgetChat, loadChats, saveChat } from "../lib/directChats";
import { relayUrl } from "../lib/wallets";
import { ChatPanel } from "./Chat";
import { SetUpLock, useBusy, useVault } from "./Lock";
import { PageHead } from "./Pages";

const appUrl = () => `${location.origin}${location.pathname}${location.search}`;

function NameForm({ id, button, busy, onSubmit }: { id: string; button: string; busy: boolean; onSubmit: (name: string) => void }) {
	const [name, setName] = useState("");
	return (
		<form
			id={id}
			onSubmit={(e) => {
				e.preventDefault();
				onSubmit(name);
			}}
		>
			<label htmlFor={`${id}-name`}>Your name, as the other person will see it</label>
			<input id={`${id}-name`} maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
			<div className="actions">
				<button type="submit" disabled={busy || !name.trim()}>
					{button}
				</button>
			</div>
		</form>
	);
}

export function ChatsPage() {
	const vault = useVault();
	const { busy, error, run } = useBusy();
	const [, bump] = useState(0);
	if (!vault.exists) {
		return (
			<>
				<PageHead title="Direct chats" />
				<SetUpLock why="Chats are kept sealed on this device." />
			</>
		);
	}
	const chats = loadChats();
	return (
		<>
			<PageHead title="Direct chats" />
			<div className="grid wide-narrow">
				<section className="card">
					<h2>Your chats</h2>
					{chats.length ? (
						<ul className="list" id="chat-list">
							{chats.map((c) => (
								<li key={c.id}>
									<a href={`#dm=${c.id}`}>Chat {c.id.slice(0, 6)}</a> <span className="muted">as {c.myName}</span>
								</li>
							))}
						</ul>
					) : (
						<p className="muted">None yet.</p>
					)}
				</section>
				<section className="card">
					<h2>Start a chat</h2>
					<p className="muted">You get a link for one other person. Whoever opens it first takes the other seat, so send it privately.</p>
					{error ? (
						<p className="notice error" role="alert">
							{error}
						</p>
					) : null}
					<NameForm
						id="start-chat"
						button="Make the link"
						busy={busy}
						onSubmit={(name) =>
							void run(async () => {
								const chat = await DirectChat.start(relayUrl(), name, undefined, saveChat);
								bump((n) => n + 1);
								location.hash = `dm=${chat.saved.id}`;
							})
						}
					/>
				</section>
			</div>
		</>
	);
}

/** Opening someone's chat link: take the second seat. */
export function ChatLinkPage({ hash }: { hash: string }) {
	const vault = useVault();
	const { busy, error, run } = useBusy();
	const link = useMemo(() => {
		try {
			return parseChatLink(hash);
		} catch (e) {
			return (e as Error).message;
		}
	}, [hash]);
	useEffect(() => {
		// Already in this chat (for example, its own starter opened the link): go there.
		if (typeof link !== "string" && vault.unlocked && loadChats().some((c) => c.id === link.id)) location.replace(`#dm=${link.id}`);
	}, [link, vault.unlocked]);
	if (typeof link === "string") {
		return (
			<>
				<PageHead title="This chat link does not work" />
				<div className="card">
					<p>{link}</p>
				</div>
			</>
		);
	}
	if (!vault.exists) {
		return (
			<>
				<PageHead title="Open a direct chat" />
				<SetUpLock why="The chat is kept sealed on this device." />
			</>
		);
	}
	return (
		<>
			<PageHead title="Open a direct chat" />
			<section className="card">
				<p className="muted">This takes the chat's second seat. Only you and the person who sent the link can read it.</p>
				{error ? (
					<p className="notice error" role="alert">
						{error}
					</p>
				) : null}
				<NameForm
					id="join-chat"
					button="Join the chat"
					busy={busy}
					onSubmit={(name) =>
						void run(async () => {
							let saved: string | undefined;
							try {
								const chat = await DirectChat.join(relayUrl(), `#${hash}`, name, undefined, (c) => {
									saveChat(c);
									saved = c.id;
								});
								location.replace(`#dm=${chat.saved.id}`);
							} catch (e) {
								// Someone else got the seat: the kept keys are of no use. Any other failure
								// (a lost answer, offline) keeps them, and opening the chat finishes the claim.
								if (saved && e instanceof SeatTakenError) forgetChat(saved);
								else if (saved) {
									location.replace(`#dm=${saved}`);
									return;
								}
								throw e;
							}
						})
					}
				/>
			</section>
		</>
	);
}

export function ChatView({ id }: { id: string }) {
	const { unlocked } = useVault();
	const chat = useMemo(() => {
		const found = unlocked ? loadChats().find((c) => c.id === id) : undefined;
		return found ? DirectChat.fromSaved(relayUrl(), found) : undefined;
	}, [id, unlocked]);
	const saved = chat?.saved;
	const [peer, setPeer] = useState<string>();
	const [seatError, setSeatError] = useState("");
	const [forgetting, setForgetting] = useState(false);
	useEffect(() => {
		if (!chat) return;
		let seated = false;
		const read = () =>
			void (
				seated
					? chat.refresh()
					: chat.ensureSeat().then(() => {
							seated = true;
						})
			)
				.then(() => {
					setPeer(chat.peerName());
					setSeatError("");
				})
				.catch((e) => {
					console.error("reading the chat failed", { id, error: e });
					setSeatError((e as Error).message);
				});
		read();
		const t = setInterval(read, 8000);
		return () => clearInterval(t);
	}, [chat, id]);
	if (!saved || !chat) {
		return (
			<>
				<PageHead title="No such chat on this device" />
				<div className="card">
					<a href="#chats">Your chats</a>
				</div>
			</>
		);
	}
	const link = formatChatLink(appUrl(), { id: saved.id, secret: hexToBytes(saved.secret) });
	return (
		<>
			<PageHead title={peer ? `With ${peer}` : "Waiting for them to join"} />
			{!peer && saved.seat === 1 ? (
				<section className="card">
					<h2>Send this link</h2>
					<p className="muted">Send it privately to one person. Whoever opens it first joins.</p>
					<div className="link-box" id="chat-link">
						{link}
					</div>
					<div className="actions">
						<button type="button" className="secondary" onClick={() => void navigator.clipboard?.writeText(link)}>
							Copy link
						</button>
					</div>
				</section>
			) : null}
			{seatError ? (
				<p className="notice error" role="alert">
					{seatError}
				</p>
			) : null}
			<ChatPanel room={chat} nameOf={(s) => chat.nameOf(s)} mySeat={saved.seat} title="Messages" />
			<div className="actions">
				{forgetting ? (
					<>
						<span className="notice error">This deletes the chat's keys from this device. You cannot rejoin it, even with the link.</span>
						<button
							type="button"
							className="danger"
							id="forget-chat-confirm"
							onClick={() => {
								try {
									forgetChat(id);
									location.hash = "chats";
								} catch (e) {
									setSeatError((e as Error).message);
								}
							}}
						>
							Forget it
						</button>
						<button type="button" className="secondary" onClick={() => setForgetting(false)}>
							Keep it
						</button>
					</>
				) : (
					<button type="button" className="secondary" id="forget-chat" onClick={() => setForgetting(true)}>
						Forget this chat on this device
					</button>
				)}
			</div>
		</>
	);
}
