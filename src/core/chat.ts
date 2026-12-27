// Team messages. Each wallet has a chain of chat mailboxes ("rooms") on the blind relay,
// derived from the wallet secret: room 0, 1, 2… A room the relay reports full is
// left for the next, so messages never use up the wallet's own document limit.
//
//   m/<seat>/<n>   one message by that seat: { text, thread?, at }   (sealed + signed like
//                  every wallet document; `thread` is a payment id for its discussion)
//
// The relay sees neither text nor sender. `at` is the sender's clock, shown only as a
// hint; order is the relay's. A message signed by a seat's key from before a device
// repair is still shown, marked as from that member's earlier device.
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { RelayClient } from "./relayClient";
import { type WalletKeys, deriveWalletKeys, open, seal } from "./seal";

export const MAX_MESSAGE = 1000;
/** Rooms tried past the last one that had messages, and send attempts per message. */
const MAX_TRIES = 8;

export interface ChatMessage {
	room: number;
	path: string;
	by: number;
	at: number;
	text: string;
	thread?: string;
	/** Signed with the key this seat had before its device was repaired. */
	earlierDevice?: boolean;
}

export function checkMessage(text: unknown, thread?: unknown): { text: string; thread?: string } {
	const t = String(text ?? "").trim();
	if (!t) throw new Error("the message is empty");
	if ([...t].length > MAX_MESSAGE) throw new Error(`a message is at most ${MAX_MESSAGE} characters`);
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects
	if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(t)) throw new Error("the message has control characters");
	if (thread !== undefined && !/^[0-9a-f]{12}$/.test(String(thread))) throw new Error("bad thread id");
	return thread === undefined ? { text: t } : { text: t, thread: String(thread) };
}

/** Room `k` of a wallet: its own mailbox id and keys, derived from the wallet secret. */
export function roomKeys(walletId: string, walletSecret: Uint8Array, k: number): WalletKeys {
	const info = utf8ToBytes(`conclave/v1/chat-room/${walletId}/${k}`);
	const id = bytesToHex(sha256(utf8ToBytes(`conclave/v1/chat-room-id/${walletId}/${k}`))).slice(0, 32);
	return deriveWalletKeys(id, hkdf(sha256, walletSecret, undefined, info, 32));
}

type KeysOf = (seat: number) => { current?: Uint8Array; claim?: Uint8Array };

/** Messages kept to re-check when keys change (oldest dropped beyond this). */
const MAX_UNCHECKED = 200;

export class ChatRoom {
	readonly messages: ChatMessage[] = [];
	readonly rejected: { room: number; path: string; reason: string }[] = [];
	private readonly cursors: number[] = [];
	private readonly seen = new Set<string>();
	/**
	 * Messages that did not check out, kept to try again: the wallet session may simply not
	 * have read a member's key change yet. Logged once each.
	 */
	private readonly unchecked = new Map<string, { room: number; keys: WalletKeys; path: string; body: Uint8Array; seenKeys: string }>();
	/** Highest room that holds anything (or 0). */
	private last = 0;
	/** Documents seen in each room (messages and junk alike: all count toward the relay's limit). */
	private readonly counts: number[] = [];

	constructor(
		private readonly baseUrl: string,
		private readonly walletId: string,
		private readonly walletSecret: Uint8Array,
		private readonly me: { seat: number; signSecret: Uint8Array },
		private readonly keysOf: KeysOf,
		private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
		/** The relay's documents per mailbox (LIMITS.maxDocsPerWallet): a room is looked past only when nearly full. */
		private readonly roomSize = 1024,
	) {}

	private client(k: number) {
		return new RelayClient(this.baseUrl, roomKeys(this.walletId, this.walletSecret, k), this.fetchFn);
	}

	/** Reads new messages from every room, up to the first empty one after the last. */
	async refresh() {
		// Retried only once the sender's keys look different: junk is not re-checked forever.
		for (const [id, u] of [...this.unchecked]) {
			if (this.keysSeen(u.path) === u.seenKeys) continue;
			this.unchecked.delete(id);
			this.seen.delete(id);
			this.take(u.room, u.keys, u.path, u.body, true);
		}
		// The next room exists only once a sender found this one full (507), so it is looked
		// for only then: an empty mailbox answers 404, which browsers log as an error.
		const nearlyFull = (k: number) => (this.counts[k] ?? 0) >= this.roomSize - Math.min(32, Math.floor(this.roomSize / 4));
		for (let k = 0; k <= this.last + (nearlyFull(this.last) ? 1 : 0); k++) {
			const keys = roomKeys(this.walletId, this.walletSecret, k);
			const client = new RelayClient(this.baseUrl, keys, this.fetchFn);
			for (;;) {
				const { docs, next } = await client.list(this.cursors[k] ?? 0);
				if (!docs.length) break;
				this.last = Math.max(this.last, k);
				this.counts[k] = (this.counts[k] ?? 0) + docs.length;
				for (const d of docs) this.take(k, keys, d.path, d.body);
				this.cursors[k] = next;
			}
		}
	}

	/** What this device knows of a message slot's seat keys, to tell when they change. */
	private keysSeen(path: string): string {
		const seat = Number(/^m\/([1-9]\d?)\//.exec(path)?.[1]);
		if (!seat) return "none";
		const { current, claim } = this.keysOf(seat);
		return `${current ? bytesToHex(current) : ""}/${claim ? bytesToHex(claim) : ""}`;
	}

	private take(room: number, keys: WalletKeys, path: string, body: Uint8Array, retry = false) {
		const id = `${room}/${path}`;
		if (this.seen.has(id)) return;
		this.seen.add(id);
		try {
			const m = /^m\/([1-9]\d?)\/(\d{1,6})$/.exec(path);
			if (!m) throw new Error("not a message");
			const seat = Number(m[1]);
			const { current, claim } = this.keysOf(seat);
			let earlier = false;
			let env: ReturnType<typeof open>;
			try {
				env = open(keys, path, body, (by) => (by === seat ? current : undefined));
			} catch (e) {
				if (!claim || (current && bytesToHex(current) === bytesToHex(claim))) throw e;
				env = open(keys, path, body, (by) => (by === seat ? claim : undefined));
				earlier = true;
			}
			const b = env.body as { text?: unknown; thread?: unknown; at?: unknown };
			const ok = checkMessage(b.text, b.thread);
			this.messages.push({ room, path, by: seat, at: Number(b.at) || 0, ...ok, ...(earlier ? { earlierDevice: true } : {}) });
		} catch (e) {
			if (this.unchecked.size >= MAX_UNCHECKED) this.unchecked.delete(this.unchecked.keys().next().value!);
			this.unchecked.set(id, { room, keys, path, body, seenKeys: this.keysSeen(path) });
			if (!retry) {
				this.rejected.push({ room, path, reason: (e as Error).message });
				console.error("chat message rejected", { walletId: this.walletId, room, path, reason: (e as Error).message });
			}
		}
	}

	/** Sends a message: into the last room, the next free slot of this seat; on to the next room when full. */
	async send(text: string, thread?: string): Promise<ChatMessage> {
		const body = { ...checkMessage(text, thread), at: Date.now() };
		await this.refresh();
		let room = this.last;
		let n = this.messages.filter((m) => m.room === room && m.by === this.me.seat).length;
		for (let tries = 0; tries < MAX_TRIES * 2; tries++) {
			const keys = roomKeys(this.walletId, this.walletSecret, room);
			const path = `m/${this.me.seat}/${n}`;
			let r: Awaited<ReturnType<RelayClient["put"]>>;
			try {
				r = await this.client(room).put(path, seal(keys, path, this.me.seat, this.me.signSecret, body));
			} catch (e) {
				if (/: 507\b/.test((e as Error).message)) {
					room++;
					n = 0;
					continue;
				}
				throw e;
			}
			await this.refresh();
			const mine = this.messages.find((m) => m.room === room && m.path === path && m.by === this.me.seat && m.text === body.text);
			if (r === "created" && mine) return mine;
			if (mine) return mine; // an earlier attempt of ours landed
			n++; // someone else's document holds that slot: take the next
		}
		throw new Error("could not find a free place for the message on the relay");
	}
}
