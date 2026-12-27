// Sealing documents for the blind relay.
//
// From the 32-byte wallet secret (carried in the invite link after `#`, so it
// never reaches a server) each device derives:
//   - the relay access key (proves to the relay that a writer belongs here);
//   - the document key (XChaCha20-Poly1305).
// Every document is padded to a power of two (hiding its exact size), bound to
// its wallet and slot path as associated data (so the relay cannot move it to
// another slot), and signed by the writing seat's key (so another member
// holding the same wallet secret cannot forge it). Signatures are post-quantum:
// hybrid Ed25519 + ML-DSA-87, both must verify (see pq.ts).
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { fromB64url, toB64url } from "./b64";
import { SIG_PUB_BYTES, sigKeys, sigSign, sigVerify } from "./pq";

export interface WalletKeys { walletId: string; access: string; docKey: Uint8Array }

export function deriveWalletKeys(walletId: string, secret: Uint8Array): WalletKeys {
	if (!/^[0-9a-f]{32}$/.test(walletId)) throw new Error("bad wallet id");
	if (secret.length !== 32) throw new Error("wallet secret must be 32 bytes");
	const info = (label: string) => utf8ToBytes(`conclave/v1/${label}/${walletId}`);
	return {
		walletId,
		access: bytesToHex(hkdf(sha256, secret, undefined, info("relay-access"), 32)),
		docKey: hkdf(sha256, secret, undefined, info("documents"), 32),
	};
}

const MIN_PADDED = 1024;
/** The relay refuses documents above 64 KiB (LIMITS.maxDocBytes), so in practice a document is at most 32 KB padded. */
export const MAX_SEALED = 64 * 1024;
function pad(data: Uint8Array): Uint8Array {
	let size = MIN_PADDED;
	while (size < data.length + 4) size *= 2;
	const out = new Uint8Array(size);
	new DataView(out.buffer).setUint32(0, data.length);
	out.set(data, 4);
	return out;
}
function unpad(data: Uint8Array): Uint8Array {
	const len = new DataView(data.buffer, data.byteOffset).getUint32(0);
	if (len > data.length - 4) throw new Error("bad padding");
	return data.slice(4, 4 + len);
}

interface Envelope { by: number; body: unknown; sig: string }

const aad = (walletId: string, path: string) => utf8ToBytes(`conclave/v1/doc/${walletId}/${path}`);
const signed = (walletId: string, path: string, by: number, body: string) =>
	utf8ToBytes(JSON.stringify(["conclave/v1/sig", walletId, path, by, body]));

/** Seals `body` for slot `path`, signed by seat `by`. */
export function seal(keys: WalletKeys, path: string, by: number, seatSecret: Uint8Array, body: unknown): Uint8Array {
	const bodyJson = JSON.stringify(body);
	const sig = toB64url(sigSign(seatSecret, signed(keys.walletId, path, by, bodyJson))); // base64: the hybrid signature is 4.7 KB
	const plain = pad(utf8ToBytes(JSON.stringify({ by, body: bodyJson, sig })));
	if (plain.length + 24 + 16 > MAX_SEALED) throw new Error(`document too large for the relay (${plain.length} bytes padded; the limit is ${MAX_SEALED})`);
	const nonce = randomBytes(24);
	return concatBytes(nonce, xchacha20poly1305(keys.docKey, nonce, aad(keys.walletId, path)).encrypt(plain));
}

/**
 * Opens a document and checks its signature against the seat's public key.
 * Throws on any tampering: wrong slot, wrong wallet, edited bytes or signature.
 */
export function open(
	keys: WalletKeys,
	path: string,
	sealed: Uint8Array,
	/** The seat's signing key. Gets the document body too, for a seat claim that carries its own key. */
	seatPublicKey: (seat: number, body: unknown) => Uint8Array | undefined,
): Envelope {
	if (sealed.length < 24 + 16) throw new Error("too short");
	const plain = xchacha20poly1305(keys.docKey, sealed.subarray(0, 24), aad(keys.walletId, path)).decrypt(sealed.subarray(24));
	const env = JSON.parse(new TextDecoder().decode(unpad(plain))) as { by: number; body: string; sig: string };
	const pub = seatPublicKey(env.by, JSON.parse(env.body));
	if (!pub) throw new Error(`unknown seat ${env.by}`);
	let sig: Uint8Array;
	try {
		sig = fromB64url(String(env.sig));
	} catch {
		throw new Error("bad signature");
	}
	if (toB64url(sig) !== env.sig || !sigVerify(pub, signed(keys.walletId, path, env.by, env.body), sig)) throw new Error("bad signature");
	return { by: env.by, body: JSON.parse(env.body), sig: env.sig };
}

export function newWallet(): { walletId: string; secret: Uint8Array } {
	return { walletId: bytesToHex(randomBytes(16)), secret: randomBytes(32) };
}

/** A seat's signing key: a random 32-byte seed; its public key is the hybrid one. */
export function newSeatKey() {
	const secret = randomBytes(32);
	return { secret, publicKey: seatPublicKey(secret) };
}
export const seatPublicKey = (secret: Uint8Array) => sigKeys(secret).publicKey;
/** A seat's public signing key as hex. */
export const SEAT_PUB_HEX = new RegExp(`^[0-9a-f]{${SIG_PUB_BYTES * 2}}$`);
