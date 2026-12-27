// The device lock in the browser: setting it up seals what is already saved,
// a locked tab reads nothing, and unlocking opens it again.
import { beforeEach, describe, expect, it, vi } from "vitest";

function fakeStorage() {
	const m = new Map<string, string>();
	return {
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, String(v)),
		removeItem: (k: string) => void m.delete(k),
		key: (i: number) => [...m.keys()][i] ?? null,
		get length() {
			return m.size;
		},
		keys: () => [...m.keys()],
	};
}

let store: ReturnType<typeof fakeStorage>;
beforeEach(() => {
	vi.resetModules();
	store = fakeStorage();
	// Object.keys(localStorage) lists stored keys in a browser; mimic that.
	const proxy = new Proxy(store, { ownKeys: () => store.keys(), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
	vi.stubGlobal("localStorage", proxy);
	vi.stubGlobal("location", { search: "", origin: "http://localhost" });
});

const WALLET = "conclave:wallet:0123456789abcdef0123456789abcdef";

describe("device lock", () => {
	it("seals existing wallets and contacts, hides them while locked, and opens them again", async () => {
		const vault = await import("../web/lib/vault");
		const wallets = await import("../web/lib/wallets");
		store.setItem(WALLET, JSON.stringify({ secret: "s3cret", state: { walletId: "x" } }));
		store.setItem("conclave:contacts", JSON.stringify([]));

		await vault.setPassphrase("a long test passphrase");
		expect(store.getItem(WALLET)!.startsWith("v1.")).toBe(true);
		expect(store.getItem(WALLET)).not.toContain("s3cret");
		expect(store.getItem("conclave:contacts")!.startsWith("v1.")).toBe(true);
		expect(wallets.load("0123456789abcdef0123456789abcdef")?.secret).toBe("s3cret");

		vault.lockNow();
		expect(vault.isLocked()).toBe(true);
		expect(wallets.savedWallets()).toEqual([]);
		expect(wallets.walletCount()).toBe(1);
		expect(() => wallets.load("0123456789abcdef0123456789abcdef")).toThrow(/locked/);
		expect(() => wallets.save("0123456789abcdef0123456789abcdef", { secret: "x", state: {} as never })).toThrow(/locked/);

		await expect(vault.unlockPassphrase("not the passphrase")).rejects.toThrow(/wrong passphrase/);
		await vault.unlockPassphrase("a long test passphrase");
		expect(wallets.savedWallets().map((w) => w.saved.secret)).toEqual(["s3cret"]);
	});

	it("without a lock, entries stay plain (Play alone on testnet)", async () => {
		const wallets = await import("../web/lib/wallets");
		wallets.save("0123456789abcdef0123456789abcdef", { secret: "demo", state: {} as never });
		expect(JSON.parse(store.getItem(WALLET)!).secret).toBe("demo");
	});

	it("a locked tab cannot replace the lock (which would make every sealed wallet unreadable)", async () => {
		const vault = await import("../web/lib/vault");
		store.setItem(WALLET, JSON.stringify({ secret: "s3cret", state: { walletId: "x" } }));
		await vault.setPassphrase("a long test passphrase");
		const header = store.getItem("conclave:vault");
		vault.lockNow();
		await expect(vault.setPassphrase("another long passphrase")).rejects.toThrow(/locked/);
		await expect(vault.addDevicePasskey()).rejects.toThrow(/locked/);
		expect(store.getItem("conclave:vault")).toBe(header);
		await vault.unlockPassphrase("a long test passphrase");
		expect(vault.readSecure<{ secret: string }>(WALLET)!.secret).toBe("s3cret");
	});

	it("refuses to start a new lock over a damaged one or over sealed entries", async () => {
		const vault = await import("../web/lib/vault");
		store.setItem(WALLET, "v1.00112233");
		await expect(vault.setPassphrase("a long test passphrase")).rejects.toThrow(/damaged/);
		store.removeItem(WALLET);
		store.setItem("conclave:vault", "{not json");
		await expect(vault.setPassphrase("a long test passphrase")).rejects.toThrow(/damaged/);
		expect(store.getItem("conclave:vault")).toBe("{not json");
	});

	it("restoring a backup refuses a wallet already on this device", async () => {
		const vault = await import("../web/lib/vault");
		const wallets = await import("../web/lib/wallets");
		await vault.setPassphrase("a long test passphrase");
		const saved = { secret: "aa", state: { walletId: "0123456789abcdef0123456789abcdef" } } as never;
		wallets.restoreWallet("0123456789abcdef0123456789abcdef", saved);
		expect(() => wallets.restoreWallet("0123456789abcdef0123456789abcdef", saved)).toThrow(/already on this device/);
	});
});
