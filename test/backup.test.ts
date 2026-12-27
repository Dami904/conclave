// A backup file of one wallet: sealed with its own passphrase, and never carrying
// one-time signing nonces (restoring old nonces could reuse them).
import { describe, expect, it } from "vitest";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { openBackup, sealBackup } from "../src/core/backup";

const FAST = { m: 256, t: 1 };
const saved = {
	secret: "aa".repeat(32),
	state: { walletId: "0123456789abcdef0123456789abcdef", myName: "Ada", seat: 2, key: { secret: { signingShare: "5ecre7deadbeefcafe5ecre7" } } },
	signer: { nonces: { abc: { hiding: "1", binding: "2" } }, commits: {}, pendingShares: { abc: {} } },
	alone: [{ state: {} }],
};

describe("wallet backup file", () => {
	it("round-trips the wallet without its nonces, and refuses a wrong passphrase", async () => {
		const file = await sealBackup(saved as never, "a long backup passphrase", FAST);
		expect(file).not.toContain("Ada");
		expect(file).not.toContain("deadbeefcafe");
		const back = await openBackup(file, "a long backup passphrase");
		expect(back.walletId).toBe("0123456789abcdef0123456789abcdef");
		expect(back.saved.state).toEqual(saved.state);
		expect(back.saved.secret).toBe(saved.secret);
		expect(back.saved.signer).toBeUndefined();
		expect(back.saved.alone).toBeUndefined();
		await expect(openBackup(file, "another long passphrase")).rejects.toThrow(/wrong passphrase/);
	});

	it("refuses a file that is not a Conclave backup, or one whose wallet id was edited", async () => {
		await expect(openBackup("{}", "a long backup passphrase")).rejects.toThrow(/not a Conclave backup/);
		const file = JSON.parse(await sealBackup(saved as never, "a long backup passphrase", FAST));
		file.walletId = "f".repeat(32);
		await expect(openBackup(JSON.stringify(file), "a long backup passphrase")).rejects.toThrow(/wrong passphrase|changed/);
	});

	it("refuses a short passphrase", async () => {
		await expect(sealBackup(saved as never, "short", FAST)).rejects.toThrow(/at least/);
	});

	it("never puts signing nonces or demo members' shares in the file (checked by decrypting it here)", async () => {
		const file = JSON.parse(await sealBackup(saved as never, "a long backup passphrase", FAST));
		const kek = await argon2idAsync(utf8ToBytes("a long backup passphrase"), hexToBytes(file.salt), { m: FAST.m, t: FAST.t, p: 1, dkLen: 32 });
		const plain = new TextDecoder().decode(
			xchacha20poly1305(kek, hexToBytes(file.nonce), utf8ToBytes(`conclave/v1/backup|${file.walletId}`)).decrypt(hexToBytes(file.sealed)),
		);
		expect(Object.keys(JSON.parse(plain)).sort()).toEqual(["secret", "state"]);
		expect(plain).not.toMatch(/nonces|hiding|binding|pendingShares|alone/);
	});

	it("refuses a file that asks for an oversized key derivation", async () => {
		const file = JSON.parse(await sealBackup(saved as never, "a long backup passphrase", FAST));
		for (const kdf of [{ m: 4_000_000, t: 3 }, { m: 65536, t: 100 }, { m: 1, t: 0 }]) {
			await expect(openBackup(JSON.stringify({ ...file, kdf }), "a long backup passphrase")).rejects.toThrow(/not a Conclave backup/);
		}
	});
});
