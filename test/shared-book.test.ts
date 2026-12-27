// The team's shared address book: optional entries any member adds or removes, in the
// wallet's sealed documents; later changes win, and every device checks each entry.
import { Keypair } from "@stellar/stellar-sdk";
import { receiveAddress } from "./support";
import { describe, expect, it } from "vitest";
import { MAX_BOOK_DOCS, MAX_SHARED, removeShared, shareContact, sharedBook } from "../src/core/sharedBook";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";
import { makeWallet } from "./teams";

const quiet = { info() {}, error() {} };
const addr = receiveAddress(3);

describe("shared address book", () => {
	it("members add, rename and remove entries; every device sees the same book", async () => {
		const team = await makeWallet(createRelay(memoryStore(), quiet), 3, 2);
		const g = Keypair.random().publicKey();
		await shareContact(team[0]!, { name: "Landlord", address: g });
		await shareContact(team[1]!, { name: "Partner team", address: addr });
		await shareContact(team[2]!, { name: "Landlord Ltd", address: g }); // a later change wins
		await team[0]!.refresh();
		expect(sharedBook(team[0]!.docs).map((e) => [e.name, e.address, e.by])).toEqual([
			["Landlord Ltd", g, 3],
			["Partner team", addr, 2],
		]);
		await removeShared(team[1]!, g);
		await team[2]!.refresh();
		expect(sharedBook(team[2]!.docs).map((e) => e.name)).toEqual(["Partner team"]);
	});

	it("ignores bad entries and entries in another seat's slot", async () => {
		const team = await makeWallet(createRelay(memoryStore(), quiet), 3, 2);
		await team[0]!.write("book/1/0", { op: "add", name: "", address: "nope" });
		await team[1]!.write("book/1/1", { op: "add", name: "Squat", address: addr });
		await team[0]!.refresh();
		expect(sharedBook(team[0]!.docs)).toEqual([]);
		await shareContact(team[0]!, { name: "Still works", address: addr });
		await team[0]!.refresh();
		expect(sharedBook(team[0]!.docs).map((e) => e.name)).toEqual(["Still works"]);
	});

	it("refuses to grow past its limit", async () => {
		const team = await makeWallet(createRelay(memoryStore(), quiet), 3, 2);
		const docs = Array.from({ length: MAX_SHARED }, (_, i) => ({ path: `book/1/${i}`, by: 1, body: { op: "add", name: `n${i}`, address: Keypair.random().publicKey() } }));
		expect(sharedBook(docs)).toHaveLength(MAX_SHARED);
		await expect(shareContact({ ...team[0]!, docs, refresh: async () => {}, writeChecked: team[0]!.writeChecked.bind(team[0]!), state: team[0]!.state } as never, { name: "one more", address: addr })).rejects.toThrow(/at most/);
	});

	it("a second device of the same seat never loses its change to a slot the first one took", async () => {
		const team = await makeWallet(createRelay(memoryStore(), quiet), 3, 2);
		const g = Keypair.random().publicKey();
		await team[1]!.write("book/2/0", { op: "add", name: "A", address: g });
		// A stale device of seat 2 that has not read book/2/0 yet:
		const stale = { docs: [] as never[], state: team[1]!.state, refresh: async () => {}, writeChecked: team[1]!.writeChecked.bind(team[1]!) };
		await removeShared(stale, g);
		await team[0]!.refresh();
		expect(team[0]!.docs.some((d) => d.path === "book/2/1")).toBe(true);
		expect(sharedBook(team[0]!.docs)).toEqual([]);
	});

	it("skips a slot squatted by someone else, and stops at its change limit", async () => {
		const team = await makeWallet(createRelay(memoryStore(), quiet), 3, 2);
		await team[1]!.write("book/1/0", { op: "add", name: "Squat", address: addr });
		await shareContact(team[0]!, { name: "Mine", address: addr });
		await team[0]!.refresh();
		expect(sharedBook(team[0]!.docs).map((e) => [e.name, e.by])).toEqual([["Mine", 1]]);
		const full = Array.from({ length: MAX_BOOK_DOCS }, (_, i) => ({ path: `book/2/${i}`, by: 2, body: { op: "remove", address: "x" } }));
		const s = { docs: full, state: team[0]!.state, refresh: async () => {}, writeChecked: team[0]!.writeChecked.bind(team[0]!) };
		await expect(shareContact(s, { name: "one more", address: addr })).rejects.toThrow(/used all its space/);
	});
});
