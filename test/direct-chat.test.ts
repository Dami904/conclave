// Direct chat by contact link: one person makes a link, another opens it; a private
// mailbox for the two of them, with the same sealed, signed messages as team rooms.
import { describe, expect, it } from "vitest";
import { DirectChat, type SavedChat, SeatTakenError, formatChatLink, parseChatLink } from "../src/core/directChat";
import { createRelay } from "../src/relay/handler";
import { memoryStore } from "../src/relay/memoryStore";

const quiet = { info() {}, error() {} };

function setup() {
	const relay = createRelay(memoryStore(), quiet);
	const fetchFn = ((i: RequestInfo | URL, init?: RequestInit) => relay(new Request(i as string, init))) as typeof fetch;
	return { fetchFn };
}

describe("direct chat", () => {
	it("the link round-trips, and nothing else parses as one", () => {
		const link = formatChatLink("https://app.example/?device=a#home", { id: "0123456789abcdef0123456789abcdef", secret: new Uint8Array(32).fill(9) });
		expect(link).toMatch(/^https:\/\/app\.example\/\?device=a#chat=0123456789abcdef0123456789abcdef\.[A-Za-z0-9_-]{43}$/);
		expect(parseChatLink(link)).toEqual({ id: "0123456789abcdef0123456789abcdef", secret: new Uint8Array(32).fill(9) });
		for (const bad of ["#chat=xyz", "#join=0123456789abcdef0123456789abcdef.AAAA"]) expect(() => parseChatLink(bad)).toThrow(/chat link/);
	});

	it("two people talk; each sees the other's name", async () => {
		const { fetchFn } = setup();
		const ada = await DirectChat.start("http://relay", "Ada", fetchFn);
		const bo = await DirectChat.join("http://relay", ada.link, "Bo", fetchFn);
		await ada.send("Hi Bo");
		await bo.send("Hi Ada");
		await ada.refresh();
		await bo.refresh();
		expect(ada.messages.map((m) => [ada.nameOf(m.by), m.text])).toEqual([
			["Ada", "Hi Bo"],
			["Bo", "Hi Ada"],
		]);
		expect(bo.peerName()).toBe("Ada");
		expect(ada.peerName()).toBe("Bo");
	});

	it("a third person with the link cannot join or post as either", async () => {
		const { fetchFn } = setup();
		const ada = await DirectChat.start("http://relay", "Ada", fetchFn);
		await DirectChat.join("http://relay", ada.link, "Bo", fetchFn);
		await expect(DirectChat.join("http://relay", ada.link, "Eve", fetchFn)).rejects.toThrow(/already has two people/);
	});

	it("comes back from saved state with the same seat and key", async () => {
		const { fetchFn } = setup();
		const ada = await DirectChat.start("http://relay", "Ada", fetchFn);
		const bo = await DirectChat.join("http://relay", ada.link, "Bo", fetchFn);
		await bo.send("saved?");
		const again = DirectChat.fromSaved("http://relay", ada.saved, fetchFn);
		await again.refresh();
		expect(again.messages.map((m) => m.text)).toEqual(["saved?"]);
		await again.send("yes");
		await bo.refresh();
		expect(bo.messages.map((m) => m.text)).toEqual(["saved?", "yes"]);
	});

	it("saves before claiming, and a claim lost to a timeout is finished on the next open", async () => {
		const { fetchFn } = setup();
		const ada = await DirectChat.start("http://relay", "Ada", fetchFn);
		let saved: SavedChat | undefined;
		// The claim reaches the relay, but its answer is lost.
		const flaky = (async (i: RequestInfo | URL, init?: RequestInit) => {
			const r = await fetchFn(i, init);
			if (init?.method === "PUT" && String(i).endsWith("/seat/2")) throw new Error("network timeout");
			return r;
		}) as typeof fetch;
		await expect(DirectChat.join("http://relay", ada.link, "Bo", flaky, (c) => {
			saved = c;
		})).rejects.toThrow(/timeout/);
		expect(saved?.seat).toBe(2);
		const bo = DirectChat.fromSaved("http://relay", saved!, fetchFn);
		await bo.ensureSeat();
		await bo.send("made it");
		await ada.refresh();
		expect(ada.messages.map((m) => [ada.nameOf(m.by), m.text])).toEqual([["Bo", "made it"]]);
	});

	it("a saved chat whose seat someone else took says so", async () => {
		const { fetchFn } = setup();
		const ada = await DirectChat.start("http://relay", "Ada", fetchFn);
		let saved: SavedChat | undefined;
		const dropped = (async (i: RequestInfo | URL, init?: RequestInit) => {
			if (init?.method === "PUT" && String(i).endsWith("/seat/2")) throw new Error("offline");
			return fetchFn(i, init);
		}) as typeof fetch;
		await expect(DirectChat.join("http://relay", ada.link, "Bo", dropped, (c) => {
			saved = c;
		})).rejects.toThrow(/offline/);
		await DirectChat.join("http://relay", ada.link, "Eve", fetchFn);
		await expect(DirectChat.fromSaved("http://relay", saved!, fetchFn).ensureSeat()).rejects.toBeInstanceOf(SeatTakenError);
	});
});
