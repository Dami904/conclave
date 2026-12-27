// Team messages: sealed like every wallet document, signed by the member's seat key,
// in their own mailboxes ("rooms") so they never use up the wallet's document limit.
import { hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { ChatRoom, MAX_MESSAGE, checkMessage, roomKeys } from "../src/core/chat";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { makeWallet } from "./teams";

const quiet = { info() {}, error() {} };

async function teamWithChat(limits?: { maxDocsPerWallet: number }) {
	const relay = createRelay(memoryStore(), quiet);
	const team = await makeWallet(relay, 3, 2);
	// Chat rooms are their own mailboxes; a separate relay lets a test make them small.
	const chatRelay = createRelay(memoryStore(), quiet, limits);
	const fetchFn = (i: RequestInfo | URL, init?: RequestInit) => chatRelay(new Request(i as string, init));
	const room = (k: number) =>
		new ChatRoom("http://relay", team.keys.walletId, team.secret, { seat: team[k]!.state.seat!, signSecret: hexToBytes(team[k]!.state.signSecret) }, (s) => team[k]!.seatKeysOf(s), fetchFn as typeof fetch, limits?.maxDocsPerWallet);
	return { team, room };
}

describe("team messages", () => {
	it("members read each other's messages in order, with a thread for a payment", async () => {
		const { room } = await teamWithChat();
		const a = room(0);
		const b = room(1);
		await a.send("Hello team");
		await b.send("Paying the rent now", "abcdefabcdef");
		await a.send("Thanks");
		await a.refresh();
		expect(a.messages.map((m) => [m.by, m.text, m.thread])).toEqual([
			[1, "Hello team", undefined],
			[2, "Paying the rent now", "abcdefabcdef"],
			[1, "Thanks", undefined],
		]);
		await b.refresh();
		expect(b.messages).toHaveLength(3);
	});

	it("refuses empty, oversized or control-character messages and bad thread ids", () => {
		expect(() => checkMessage("   ")).toThrow(/empty/);
		expect(() => checkMessage("x".repeat(MAX_MESSAGE + 1))).toThrow(/at most/);
		expect(() => checkMessage("bell\u0007")).toThrow(/control/);
		expect(() => checkMessage("ok", "nothex")).toThrow(/thread/);
		expect(checkMessage(" two\nlines ")).toEqual({ text: "two\nlines" });
	});

	it("drops a message signed by a key that is not its seat's, and one in another seat's slot", async () => {
		const { team, room } = await teamWithChat();
		const a = room(0);
		await a.send("real");
		// Seat 2 writes into seat 1's slot.
		const { seal } = await import("../src/core/seal");
		const { RelayClient } = await import("../src/core/relayClient");
		const keys = roomKeys(team.keys.walletId, team.secret, 0);
		const relayFetch = (a as unknown as { fetchFn: typeof fetch }).fetchFn;
		const client = new RelayClient("http://relay", keys, relayFetch);
		await client.put("m/1/5", seal(keys, "m/1/5", 2, hexToBytes(team[1]!.state.signSecret), { text: "forged", at: 1 }));
		await client.put("m/2/5", seal(keys, "m/2/5", 2, hexToBytes(team[0]!.state.signSecret), { text: "wrong key", at: 1 }));
		const b = room(1);
		await b.refresh();
		expect(b.messages.map((m) => m.text)).toEqual(["real"]);
		expect(b.rejected.map((r) => r.path).sort()).toEqual(["m/1/5", "m/2/5"]);
	});

	it("moves to the next room when one is full, and reads across rooms", async () => {
		const { room } = await teamWithChat({ maxDocsPerWallet: 3 });
		const a = room(0);
		for (let i = 0; i < 7; i++) await a.send(`message ${i}`);
		const b = room(2);
		await b.refresh();
		expect(b.messages.map((m) => m.text)).toEqual(Array.from({ length: 7 }, (_, i) => `message ${i}`));
		expect(new Set(b.messages.map((m) => m.room))).toEqual(new Set([0, 1, 2]));
	});

	it("a slot someone else squatted is skipped, not lost", async () => {
		const { team, room } = await teamWithChat();
		const { seal } = await import("../src/core/seal");
		const { RelayClient } = await import("../src/core/relayClient");
		const keys = roomKeys(team.keys.walletId, team.secret, 0);
		const a = room(0);
		const client = new RelayClient("http://relay", keys, (a as unknown as { fetchFn: typeof fetch }).fetchFn);
		await client.put("m/1/0", seal(keys, "m/1/0", 2, hexToBytes(team[1]!.state.signSecret), { text: "squat", at: 1 }));
		await a.send("still delivered");
		const b = room(1);
		await b.refresh();
		expect(b.messages.map((m) => m.text)).toEqual(["still delivered"]);
	});

	it("retries a message it could not check yet (a key change it had not read), instead of dropping it", async () => {
		const { team, room } = await teamWithChat();
		await room(1).send("from seat 2");
		let known = false;
		const fetchFn = (room(0) as unknown as { fetchFn: typeof fetch }).fetchFn;
		const reader = new ChatRoom(
			"http://relay",
			team.keys.walletId,
			team.secret,
			{ seat: 1, signSecret: hexToBytes(team[0]!.state.signSecret) },
			(s) => (s === 2 && !known ? {} : team[0]!.seatKeysOf(s)),
			fetchFn,
		);
		await reader.refresh();
		expect(reader.messages).toEqual([]);
		known = true;
		await reader.refresh();
		expect(reader.messages.map((m) => m.text)).toEqual(["from seat 2"]);
	});
});
