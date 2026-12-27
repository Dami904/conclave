// Removing a demo wallet from this device: only a Play alone wallet, and everything kept for it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const fakeStorage = {
	getItem: (k: string) => store.get(k) ?? null,
	setItem: (k: string, v: string) => void store.set(k, String(v)),
	removeItem: (k: string) => void store.delete(k),
	clear: () => store.clear(),
	key: (i: number) => [...store.keys()][i] ?? null,
	get length() {
		return store.size;
	},
};
vi.stubGlobal("localStorage", new Proxy(fakeStorage, { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: (_t, k) => (store.has(String(k)) ? { enumerable: true, configurable: true, value: store.get(String(k)) } : undefined) }));
vi.stubGlobal("location", { search: "", origin: "http://localhost" });

const { forgetDemoWallet, save, savedWallets, updateWallet } = await import("../web/lib/wallets");

const id = "a".repeat(32);
const other = "b".repeat(32);
const state = { params: { name: "Demo wallet", threshold: 2, total: 3 } } as never;

describe("forgetting a demo wallet", () => {
	beforeEach(() => store.clear());

	it("removes the demo wallet, its draft and its guide flag, and nothing else", () => {
		save(id, { secret: "00", state, alone: [{ state }, { state }] });
		save(other, { secret: "00", state });
		store.set(`conclave:draft:${id}`, "{}");
		store.set(`conclave:guide-hidden:${id}`, "1");
		store.set(`conclave:draft:${other}`, "{}");
		store.set(`conclave:repair:${id}`, "{}");
		forgetDemoWallet(id);
		expect(store.has(`conclave:repair:${id}`)).toBe(false);
		expect(savedWallets().map((w) => w.id)).toEqual([other]);
		expect(store.has(`conclave:draft:${id}`)).toBe(false);
		expect(store.has(`conclave:guide-hidden:${id}`)).toBe(false);
		expect(store.has(`conclave:draft:${other}`)).toBe(true);
	});

	it("refuses a real wallet: its key share cannot be got back", () => {
		save(other, { secret: "00", state });
		expect(() => forgetDemoWallet(other)).toThrow(/demo/);
		expect(savedWallets().map((w) => w.id)).toEqual([other]);
	});

	it("never writes a removed wallet back: a check still running when it was removed finds it gone", () => {
		save(id, { secret: "00", state, alone: [{ state }] });
		forgetDemoWallet(id);
		expect(updateWallet(id, (cur) => ({ ...cur, signer: { nonces: {} } }) as never)).toBe(false);
		expect(store.has(`conclave:wallet:${id}`)).toBe(false);
		expect(savedWallets()).toEqual([]);
	});

	it("updates a wallet that is still here", () => {
		save(other, { secret: "00", state });
		expect(updateWallet(other, (cur) => ({ ...cur, signer: { nonces: { a: 1 } } }) as never)).toBe(true);
		expect(savedWallets()[0]?.saved.signer).toEqual({ nonces: { a: 1 } });
	});

	it("skips a damaged entry, so one bad entry cannot break the list of wallets", () => {
		save(other, { secret: "00", state });
		store.set(`conclave:wallet:${id}`, JSON.stringify({ signer: { nonces: {} } }));
		expect(savedWallets().map((w) => w.id)).toEqual([other]);
	});
});
