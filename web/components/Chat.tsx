"use client";
// Team messages: the wallet's room, or one payment's thread. Text only, rendered by
// React (escaped); sealed on the relay like every wallet document.
import { useCallback, useEffect, useState } from "react";
import { type ChatMessage, MAX_MESSAGE } from "../../src/core/chat";

/** A team room or a direct chat. */
export interface ChatLike {
	readonly messages: readonly ChatMessage[];
	refresh(): Promise<void>;
	send(text: string, thread?: string): Promise<unknown>;
}

const READ_MS = 8_000;

/** Reads the room now and every few seconds while mounted. */
export function useChat(room: ChatLike | undefined): { messages: ChatMessage[]; error: string; reload: () => Promise<void> } {
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [error, setError] = useState("");
	const reload = useCallback(async () => {
		if (!room) return;
		try {
			await room.refresh();
			setMessages([...room.messages]);
			setError("");
		} catch (e) {
			console.error("reading messages failed", e);
			setError("Could not read messages; trying again.");
		}
	}, [room]);
	useEffect(() => {
		void reload();
		const t = setInterval(() => void reload(), READ_MS);
		return () => clearInterval(t);
	}, [reload]);
	return { messages, error, reload };
}

const when = (at: number) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "");

export function ChatPanel({
	room,
	thread,
	nameOf,
	mySeat,
	threadHref,
	title,
}: {
	room: ChatLike | undefined;
	/** Only this payment's messages, and new ones go to it. */
	thread?: string;
	nameOf: (seat: number) => string;
	mySeat: number;
	/** Where a payment's thread lives (for messages shown in the wallet room). */
	threadHref?: (id: string) => string;
	title: string;
}) {
	const { messages, error, reload } = useChat(room);
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [sendError, setSendError] = useState("");
	const shown = thread ? messages.filter((m) => m.thread === thread) : messages;
	const send = async () => {
		if (!room) return;
		setSending(true);
		setSendError("");
		try {
			await room.send(text, thread);
			setText("");
			await reload();
		} catch (e) {
			console.error("sending a message failed", e);
			setSendError((e as Error).message);
		} finally {
			setSending(false);
		}
	};
	return (
		<section className="card chat" id={thread ? "payment-thread" : "wallet-chat"}>
			<h2>{title}</h2>
			{error ? <p className="hint">{error}</p> : null}
			{shown.length ? (
				<ol className="messages">
					{shown.map((m) => (
						<li key={`${m.room}/${m.path}`} className={m.by === mySeat ? "mine" : undefined}>
							<div className="who">
								<b>{nameOf(m.by)}</b>
								{m.earlierDevice ? (
									<span className="notice error earlier-device">
										Signed with {nameOf(m.by)}'s old device key, from before a repair. If that device was lost or stolen, this may not be them.
									</span>
								) : null}
								<span className="muted"> · {when(m.at)}</span>
								{!thread && m.thread && threadHref ? (
									<a className="muted" href={threadHref(m.thread)}>
										{" "}
										· about a payment
									</a>
								) : null}
							</div>
							<p className="text">{m.text}</p>
						</li>
					))}
				</ol>
			) : (
				<p className="muted">No messages yet. Only members can read them; the relay sees sealed bytes.</p>
			)}
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void send();
				}}
			>
				<label htmlFor={thread ? "thread-text" : "chat-text"}>{thread ? "Say something about this payment" : "Message the team"}</label>
				<textarea id={thread ? "thread-text" : "chat-text"} rows={2} maxLength={MAX_MESSAGE} value={text} onChange={(e) => setText(e.target.value)} />
				{sendError ? (
					<p className="notice error" role="alert">
						{sendError}
					</p>
				) : null}
				<div className="actions">
					<button type="submit" disabled={sending || !text.trim() || !room}>
						{sending ? "Sending…" : "Send"}
					</button>
				</div>
			</form>
		</section>
	);
}
