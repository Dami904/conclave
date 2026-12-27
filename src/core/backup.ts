// A backup file of one wallet, for when no teammate can help repair a device.
// Sealed with its own passphrase (Argon2id, stronger than the device lock because a
// file can be attacked offline) and XChaCha20-Poly1305. One-time signing nonces are
// left out: restoring old ones could reuse them, which would reveal the share.
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { SetupState } from "./setup";
import { type KdfParams, MIN_PASSPHRASE } from "./vault";

export const BACKUP_KDF: KdfParams = { m: 65536, t: 3 };
/** A file cannot ask for more than this (a hostile file could otherwise exhaust memory). */
const KDF_LIMIT = { m: 262144, t: 10 };
const kdfOk = (k: KdfParams | undefined) =>
	!!k && Number.isInteger(k.m) && Number.isInteger(k.t) && k.m >= 8 && k.m <= KDF_LIMIT.m && k.t >= 1 && k.t <= KDF_LIMIT.t;

interface BackupFile {
	conclaveBackup: 1;
	walletId: string;
	kdf: KdfParams;
	salt: string;
	nonce: string;
	sealed: string;
}
export interface BackedUp {
	secret: string;
	state: SetupState;
	signer?: undefined;
	alone?: undefined;
}

const kek = (pass: string, salt: Uint8Array, kdf: KdfParams) => argon2idAsync(utf8ToBytes(pass.normalize("NFKC")), salt, { m: kdf.m, t: kdf.t, p: 1, dkLen: 32 });
const aad = (walletId: string) => utf8ToBytes(`conclave/v1/backup|${walletId}`);

export async function sealBackup(saved: { secret: string; state: SetupState }, pass: string, kdf: KdfParams = BACKUP_KDF): Promise<string> {
	if ([...pass].length < MIN_PASSPHRASE) throw new Error(`use a passphrase of at least ${MIN_PASSPHRASE} characters`);
	const walletId = saved.state.walletId;
	const salt = randomBytes(16);
	const nonce = randomBytes(24);
	const body: BackedUp = { secret: saved.secret, state: saved.state };
	const key = await kek(pass, salt, kdf);
	const plain = JSON.stringify(body);
	const sealed = xchacha20poly1305(key, nonce, aad(walletId)).encrypt(utf8ToBytes(plain));
	// Check the file opens before anyone relies on it.
	if (new TextDecoder().decode(xchacha20poly1305(key, nonce, aad(walletId)).decrypt(sealed)) !== plain) throw new Error("the backup did not check out; try again");
	const file: BackupFile = { conclaveBackup: 1, walletId, kdf, salt: bytesToHex(salt), nonce: bytesToHex(nonce), sealed: bytesToHex(sealed) };
	return JSON.stringify(file);
}

export async function openBackup(text: string, pass: string): Promise<{ walletId: string; saved: BackedUp }> {
	let f: BackupFile;
	try {
		f = JSON.parse(text) as BackupFile;
	} catch {
		throw new Error("this is not a Conclave backup file");
	}
	if (f?.conclaveBackup !== 1 || !/^[0-9a-f]{32}$/.test(String(f.walletId)) || typeof f.sealed !== "string" || !kdfOk(f.kdf)) {
		throw new Error("this is not a Conclave backup file");
	}
	let plain: Uint8Array;
	try {
		plain = xchacha20poly1305(await kek(pass, hexToBytes(f.salt), f.kdf), hexToBytes(f.nonce), aad(f.walletId)).decrypt(hexToBytes(f.sealed));
	} catch (e) {
		console.error("opening a backup failed", { walletId: f.walletId, error: e });
		throw new Error("wrong passphrase, or the file was changed");
	}
	const saved = JSON.parse(new TextDecoder().decode(plain)) as BackedUp;
	if (saved.state?.walletId !== f.walletId) throw new Error("the file was changed");
	return { walletId: f.walletId, saved: { secret: saved.secret, state: saved.state } };
}
