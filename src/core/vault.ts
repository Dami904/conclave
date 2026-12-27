// Key shares at rest. One random data key seals everything a device keeps for its
// wallets; the data key itself is stored only wrapped, by a passphrase (Argon2id)
// and/or a passkey (the WebAuthn PRF extension's output). Unlocked, the data key
// lives in the tab's memory only.
//   sealed = "v1." + hex(nonce(24) || XChaCha20-Poly1305(json)), AAD = where it is stored
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export interface KdfParams {
	/** Memory in KiB and passes. */
	m: number;
	t: number;
}
/** OWASP's minimum for Argon2id (about 2 s in a browser). */
export const DEFAULT_KDF: KdfParams = { m: 19456, t: 2 };
export const MIN_PASSPHRASE = 10;

export type UnlockMethod =
	| { kind: "passphrase"; salt: string; kdf: KdfParams; wrapped: string }
	| { kind: "passkey"; credentialId: string; prfSalt: string; wrapped: string };

export interface VaultHeader {
	v: 1;
	methods: UnlockMethod[];
}

export const newVault = (): VaultHeader => ({ v: 1, methods: [] });

const WRAP = "conclave/v1/vault-wrap";
function seal(key: Uint8Array, plain: Uint8Array, label: string): string {
	const nonce = randomBytes(24);
	return bytesToHex(concatBytes(nonce, xchacha20poly1305(key, nonce, utf8ToBytes(label)).encrypt(plain)));
}
function open(key: Uint8Array, hex: string, label: string): Uint8Array {
	const b = hexToBytes(hex);
	if (b.length < 24 + 16) throw new Error("sealed data too short");
	return xchacha20poly1305(key, b.subarray(0, 24), utf8ToBytes(label)).decrypt(b.subarray(24));
}

const passphraseKek = (pass: string, salt: Uint8Array, kdf: KdfParams) =>
	argon2idAsync(utf8ToBytes(pass.normalize("NFKC")), salt, { m: kdf.m, t: kdf.t, p: 1, dkLen: 32 });
const passkeyKek = (prf: Uint8Array, credentialId: string) => hkdf(sha256, prf, utf8ToBytes(credentialId), utf8ToBytes("conclave/v1/passkey-kek"), 32);

/** Adds (or replaces) the passphrase. With no data key yet, makes one. */
export async function addPassphrase(header: VaultHeader, dataKey: Uint8Array | undefined, pass: string, kdf: KdfParams = DEFAULT_KDF) {
	if ([...pass].length < MIN_PASSPHRASE) throw new Error(`use a passphrase of at least ${MIN_PASSPHRASE} characters`);
	const dk = dataKey ?? randomBytes(32);
	const salt = randomBytes(16);
	const wrapped = seal(await passphraseKek(pass, salt, kdf), dk, `${WRAP}/passphrase`);
	const methods = [...header.methods.filter((m) => m.kind !== "passphrase"), { kind: "passphrase" as const, salt: bytesToHex(salt), kdf, wrapped }];
	return { header: { v: 1 as const, methods }, dataKey: dk };
}

/** Adds a passkey, given its PRF output for `prfSalt`. With no data key yet, makes one. */
export function addPasskey(header: VaultHeader, dataKey: Uint8Array | undefined, credentialId: string, prfSalt: Uint8Array, prf: Uint8Array) {
	if (prf.length < 32) throw new Error("the passkey gave too short a secret");
	const dk = dataKey ?? randomBytes(32);
	const wrapped = seal(passkeyKek(prf, credentialId), dk, `${WRAP}/passkey`);
	const methods = [...header.methods.filter((m) => !(m.kind === "passkey" && m.credentialId === credentialId)), { kind: "passkey" as const, credentialId, prfSalt: bytesToHex(prfSalt), wrapped }];
	return { header: { v: 1 as const, methods }, dataKey: dk };
}

export async function unlockWithPassphrase(header: VaultHeader, pass: string): Promise<Uint8Array> {
	const m = header.methods.find((x): x is Extract<UnlockMethod, { kind: "passphrase" }> => x.kind === "passphrase");
	if (!m) throw new Error("no passphrase is set up on this device");
	try {
		return open(await passphraseKek(pass, hexToBytes(m.salt), m.kdf), m.wrapped, `${WRAP}/passphrase`);
	} catch (e) {
		// Usually a wrong passphrase (the seal does not open); log in case it was something else.
		console.error("unlock with passphrase failed", e);
		throw new Error("wrong passphrase");
	}
}

export function unlockWithPasskey(header: VaultHeader, credentialId: string, prf: Uint8Array): Uint8Array {
	const m = header.methods.find((x): x is Extract<UnlockMethod, { kind: "passkey" }> => x.kind === "passkey" && x.credentialId === credentialId);
	if (!m) throw new Error("this passkey is not set up on this device");
	try {
		return open(passkeyKek(prf, credentialId), m.wrapped, `${WRAP}/passkey`);
	} catch (e) {
		console.error("unlock with passkey failed", e);
		throw new Error("the passkey did not unlock this device");
	}
}

/** Seals a JSON value; `where` (its storage key) is bound in, so it cannot be moved to another slot. */
export const sealJson = (dataKey: Uint8Array, value: unknown, where: string): string => `v1.${seal(dataKey, utf8ToBytes(JSON.stringify(value)), where)}`;

export function openJson<T>(dataKey: Uint8Array, sealed: string, where: string): T {
	if (!sealed.startsWith("v1.")) throw new Error("not sealed data");
	return JSON.parse(new TextDecoder().decode(open(dataKey, sealed.slice(3), where))) as T;
}

/** Reads a stored header defensively. */
export function parseVault(raw: string | null): VaultHeader | undefined {
	if (!raw) return undefined;
	try {
		const h = JSON.parse(raw) as VaultHeader;
		return h?.v === 1 && Array.isArray(h.methods) && h.methods.length ? h : undefined;
	} catch {
		return undefined;
	}
}
