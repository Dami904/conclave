// Key shares at rest: one random data key seals every saved wallet; a passphrase
// (Argon2id) or a passkey (WebAuthn PRF output) wraps the data key.
import { describe, expect, it } from "vitest";
import { addPassphrase, addPasskey, newVault, openJson, sealJson, unlockWithPasskey, unlockWithPassphrase } from "../src/core/vault";

const FAST = { m: 256, t: 1 }; // tests only: real vaults use the stored, stronger settings

describe("vault", () => {
	it("a passphrase unlocks the same data key; a wrong one does not", async () => {
		const { header, dataKey } = await addPassphrase(newVault(), undefined, "correct horse battery staple", FAST);
		expect(await unlockWithPassphrase(header, "correct horse battery staple")).toEqual(dataKey);
		await expect(unlockWithPassphrase(header, "correct horse battery stapler")).rejects.toThrow(/wrong passphrase/);
	});

	it("refuses a short passphrase", async () => {
		await expect(addPassphrase(newVault(), undefined, "short", FAST)).rejects.toThrow(/at least 10/);
	});

	it("a passkey's PRF output unlocks it too, and only that passkey's", async () => {
		const prf = new Uint8Array(32).fill(7);
		const first = await addPassphrase(newVault(), undefined, "correct horse battery staple", FAST);
		const { header } = addPasskey(first.header, first.dataKey, "cred-1", new Uint8Array(32).fill(1), prf);
		expect(unlockWithPasskey(header, "cred-1", prf)).toEqual(first.dataKey);
		expect(() => unlockWithPasskey(header, "cred-1", new Uint8Array(32).fill(8))).toThrow(/did not unlock/);
		expect(() => unlockWithPasskey(header, "cred-2", prf)).toThrow(/not set up/);
	});

	it("seals JSON bound to where it is stored", () => {
		const dk = new Uint8Array(32).fill(3);
		const sealed = sealJson(dk, { share: "secret" }, "conclave:wallet:abc");
		expect(sealed).not.toContain("secret");
		expect(openJson(dk, sealed, "conclave:wallet:abc")).toEqual({ share: "secret" });
		// Moved to another wallet's slot, or opened with another key: refused.
		expect(() => openJson(dk, sealed, "conclave:wallet:def")).toThrow();
		expect(() => openJson(new Uint8Array(32).fill(4), sealed, "conclave:wallet:abc")).toThrow();
	});

	it("keeps the data key when a method is added, so nothing needs re-sealing", async () => {
		const a = await addPassphrase(newVault(), undefined, "correct horse battery staple", FAST);
		const b = addPasskey(a.header, a.dataKey, "cred-1", new Uint8Array(32), new Uint8Array(32).fill(9));
		expect(b.dataKey).toEqual(a.dataKey);
		expect(await unlockWithPassphrase(b.header, "correct horse battery staple")).toEqual(a.dataKey);
		expect(b.header.methods).toHaveLength(2);
	});
});
