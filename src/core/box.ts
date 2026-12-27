// Sealed boxes: encrypt to one seat's key, so other members (who all hold the wallet secret) cannot read
// what is meant for that seat. Post-quantum: the key exchange is hybrid X25519 + ML-KEM-1024 (see pq.ts).
//   box = kemCiphertext(32 + 1568) || nonce(24) || XChaCha20-Poly1305(plaintext), AAD = caller's label
//   a seat's box key: a random 32-byte secret; its public key is the hybrid one (1600 bytes)
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { KEM_CT_BYTES, kemDecap, kemEncap, kemKeys } from "./pq";

export function newBoxKey() {
	const secret = randomBytes(32);
	return { secret, publicKey: kemKeys(secret).publicKey };
}

export function sealTo(to: Uint8Array, plaintext: Uint8Array, label: string): Uint8Array {
	const { ct, key } = kemEncap(to, "box");
	const nonce = randomBytes(24);
	return concatBytes(ct, nonce, xchacha20poly1305(key, nonce, utf8ToBytes(label)).encrypt(plaintext));
}

/** Throws if the box is not for this key or was changed or relabelled. */
export function openBox(me: { secret: Uint8Array; publicKey: Uint8Array }, box: Uint8Array, label: string): Uint8Array {
	if (box.length < KEM_CT_BYTES + 24 + 16) throw new Error("box too short");
	const keys = kemKeys(me.secret);
	if (keys.publicKey.length !== me.publicKey.length || keys.publicKey.some((b, i) => b !== me.publicKey[i])) throw new Error("box key does not match its secret");
	const key = kemDecap(keys, box.subarray(0, KEM_CT_BYTES), "box");
	return xchacha20poly1305(key, box.subarray(KEM_CT_BYTES, KEM_CT_BYTES + 24), utf8ToBytes(label)).decrypt(box.subarray(KEM_CT_BYTES + 24));
}
