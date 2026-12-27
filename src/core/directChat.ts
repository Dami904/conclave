// Direct chat by contact link: one person makes a link, another opens it, and the two
// share a private mailbox on the blind relay, not tied to any wallet.
//
//   https://<app>/#chat=<id>.<secret>    (after `#`, never sent to a server)
//
//   seat/1, seat/2   each person's claim: { name, sign } (first claim of a seat wins, as in setup)
//   m/<seat>/<n>     messages in chat rooms derived from the same id and secret (chat.ts)
//
// Anyone holding the link before the second person joins can take that seat; after both
// seats are taken, the link only lets a holder read the sealed bytes' sizes and timing.
// Names are what each person typed; check them some other way if it matters.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { ChatRoom } from "./chat";
import { RelayClient, openDocs } from "./relayClient";
import { deriveWalletKeys, newSeatKey, newWallet, seal, seatPublicKey } from "./seal";

const b64url = {
	encode: (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
	decode: (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)),
};

/** This chat's seat is held by someone else's key: the saved keys for it are of no use. */
export class SeatTakenError extends Error {}

export interface ChatLink {
	id: string;
	secret: Uint8Array;
}
/** What this device keeps for one direct chat (sealed by the device lock). */
export interface SavedChat {
	id: string;
	secret: string;
	seat: 1 | 2;
	signSecret: string;
	myName: string;
}

const MAX_NAME = 24;

export function formatChatLink(appUrl: string, l: ChatLink): string {
	if (!/^[0-9a-f]{32}$/.test(l.id) || l.secret.length !== 32) throw new Error("bad chat link");
	return `${appUrl.split("#")[0]}#chat=${l.id}.${b64url.encode(l.secret)}`;
}

export function parseChatLink(link: string): ChatLink {
	const hash = link.includes("#") ? link.slice(link.indexOf("#") + 1) : link;
	const m = /^chat=([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(hash.trim());
	if (!m) throw new Error("this is not a Conclave chat link");
	const secret = b64url.decode(m[2]!);
	if (secret.length !== 32) throw new Error("this is not a Conclave chat link");
	return { id: m[1]!, secret };
}

export class DirectChat {
	private readonly known = new Map<number, Uint8Array>();
	private readonly names = new Map<number, string>();
	private cursor = 0;
	private readonly room: ChatRoom;

	private constructor(
		private readonly baseUrl: string,
		readonly saved: SavedChat,
		private readonly fetchFn: typeof fetch,
	) {
		this.room = new ChatRoom(baseUrl, saved.id, hexToBytes(saved.secret), { seat: saved.seat, signSecret: hexToBytes(saved.signSecret) }, (seat) => ({ current: this.known.get(seat), claim: this.known.get(seat) }), fetchFn);
	}

	private get client() {
		return new RelayClient(this.baseUrl, deriveWalletKeys(this.saved.id, hexToBytes(this.saved.secret)), this.fetchFn);
	}

	get link(): string {
		return formatChatLink(`${this.baseUrl}/`, { id: this.saved.id, secret: hexToBytes(this.saved.secret) });
	}
	get messages() {
		return this.room.messages;
	}

	nameOf(seat: number): string {
		return this.names.get(seat) ?? (seat === this.saved.seat ? this.saved.myName : "Them");
	}
	/** The other person's name, once they joined. */
	peerName(): string | undefined {
		return this.names.get(this.saved.seat === 1 ? 2 : 1);
	}

	/** Reads seat claims, then messages. */
	async refresh() {
		const keys = deriveWalletKeys(this.saved.id, hexToBytes(this.saved.secret));
		for (;;) {
			const { docs, next } = await this.client.list(this.cursor);
			if (!docs.length) break;
			const { opened, rejected } = openDocs(keys, docs, this.known);
			for (const r of rejected) console.error("chat document rejected", { chat: this.saved.id, path: r.path, reason: r.reason });
			for (const d of opened) {
				const m = /^seat\/([12])$/.exec(d.path);
				if (m && Number(m[1]) === d.by) this.names.set(d.by, String((d.body as { name?: unknown }).name ?? "").slice(0, MAX_NAME) || `Person ${d.by}`);
			}
			this.cursor = next;
		}
		await this.room.refresh();
	}

	async send(text: string) {
		await this.room.send(text);
	}

	private seatIsMine(): boolean {
		const k = this.known.get(this.saved.seat);
		return !!k && bytesToHex(k) === bytesToHex(seatPublicKey(hexToBytes(this.saved.signSecret)));
	}

	/**
	 * Makes sure this device holds its seat: claims it if nobody has, and is safe to repeat
	 * (a claim whose answer was lost is found on the relay). Throws if someone else holds it.
	 */
	async ensureSeat(): Promise<void> {
		await this.refresh();
		if (this.seatIsMine()) return;
		const seat = this.saved.seat;
		if (!this.known.has(seat)) {
			const keys = deriveWalletKeys(this.saved.id, hexToBytes(this.saved.secret));
			const signPub = bytesToHex(seatPublicKey(hexToBytes(this.saved.signSecret)));
			const path = `seat/${seat}`;
			await this.client.put(path, seal(keys, path, seat, hexToBytes(this.saved.signSecret), { name: this.saved.myName, sign: signPub }));
			await this.refresh();
			if (this.seatIsMine()) return;
		}
		throw new SeatTakenError(seat === 2 ? "someone else took this chat's second seat first" : "someone else took this chat's first seat");
	}

	static fromSaved(baseUrl: string, saved: SavedChat, fetchFn: typeof fetch = (i, init) => fetch(i, init)) {
		return new DirectChat(baseUrl, saved, fetchFn);
	}

	/**
	 * Makes a new chat and takes its first seat; share `link` with the other person.
	 * `save` keeps the chat's keys before the seat is claimed, so a claim whose answer is
	 * lost is never a seat held by a key nobody kept (`ensureSeat` finishes it later).
	 */
	static async start(baseUrl: string, myName: string, fetchFn: typeof fetch = (i, init) => fetch(i, init), save: (c: SavedChat) => void = () => {}) {
		const w = newWallet();
		const chat = new DirectChat(baseUrl, { id: w.walletId, secret: bytesToHex(w.secret), seat: 1, signSecret: bytesToHex(newSeatKey().secret), myName: cleanName(myName) }, fetchFn);
		save(chat.saved);
		await chat.ensureSeat();
		return chat;
	}

	/** Opens someone's link and takes the second seat (saved first, as in `start`). */
	static async join(baseUrl: string, link: string, myName: string, fetchFn: typeof fetch = (i, init) => fetch(i, init), save: (c: SavedChat) => void = () => {}) {
		const l = parseChatLink(link);
		const chat = new DirectChat(baseUrl, { id: l.id, secret: bytesToHex(l.secret), seat: 2, signSecret: bytesToHex(newSeatKey().secret), myName: cleanName(myName) }, fetchFn);
		await chat.refresh();
		if (!chat.known.has(1)) throw new Error("this chat link has not been started");
		if (chat.known.has(2)) throw new Error("this chat already has two people");
		save(chat.saved);
		await chat.ensureSeat();
		return chat;
	}
}

function cleanName(name: string): string {
	const n = name.trim().slice(0, MAX_NAME);
	if (!n) throw new Error("enter your name");
	return n;
}

