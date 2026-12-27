// Hybrid post-quantum cryptography: every key exchange and signature Conclave makes off-chain uses a
// classical algorithm AND a NIST post-quantum one, and needs both. Breaking X25519 or Ed25519 (for example
// with a quantum computer) is not enough, and neither is a flaw found later in ML-KEM or ML-DSA.
//
//   key exchange: X25519 + ML-KEM-1024 (FIPS 203), combined like X-Wing:
//     key = SHA3-256(label-tag || ssKem || ssX || ephPub || xPub || SHA3(kemCt) || SHA3(kemPub))
//   signature:    Ed25519 + ML-DSA-87 (FIPS 204), both over the same message; both must verify.
//
// ML-KEM-1024 and ML-DSA-87 are the levels NSA's CNSA 2.0 sets. All keys are derived from one 32-byte
// secret (a "root" or "seed") with HKDF, so what is stored does not change size. The classical secret is a
// hash of the root, so recovering it from its public key (what a quantum attacker could do) does not reveal
// the root, and so not the post-quantum half either.
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { sha3_256 } from "@noble/hashes/sha3.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";

const derive = (secret: Uint8Array, label: string, len: number) => hkdf(sha256, secret, undefined, utf8ToBytes(`conclave/v2/${label}`), len);

export const KEM_PUB_BYTES = 32 + 1568;
export const KEM_CT_BYTES = 32 + 1568;
export const SIG_PUB_BYTES = 32 + 2592;
export const SIG_BYTES = 64 + 4627;

export interface KemKeys {
	root: Uint8Array;
	x: Uint8Array;
	kem: Uint8Array;
	publicKey: Uint8Array;
}

const kemCache = new Map<string, KemKeys>();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
/** Cache keys: a hash of the secret, never the secret itself (strings cannot be wiped). */
const cacheId = (label: string, secret: Uint8Array) => hex(sha3_256(concatBytes(utf8ToBytes(`conclave/v2/cache/${label}`), secret)));

/** The key-exchange keys a 32-byte root stands for. */
export function kemKeys(root: Uint8Array): KemKeys {
	if (root.length !== 32) throw new Error("a key root is 32 bytes");
	const id = cacheId("kem", root);
	const hit = kemCache.get(id);
	if (hit) return hit;
	const x = derive(root, "kem/x25519", 32);
	const k = ml_kem1024.keygen(derive(root, "kem/ml-kem-1024", 64));
	const out = { root: root.slice(), x, kem: k.secretKey, publicKey: concatBytes(x25519.getPublicKey(x), k.publicKey) };
	if (kemCache.size > 256) kemCache.clear();
	kemCache.set(id, out);
	return out;
}

function combine(label: string, ssKem: Uint8Array, ssX: Uint8Array, ephPub: Uint8Array, xPub: Uint8Array, kemCt: Uint8Array, kemPub: Uint8Array) {
	return sha3_256(concatBytes(sha3_256(utf8ToBytes(`conclave/v2/kem/${label}`)), ssKem, ssX, ephPub, xPub, sha3_256(kemCt), sha3_256(kemPub)));
}

const split = (pub: Uint8Array) => {
	if (pub.length !== KEM_PUB_BYTES) throw new Error("not a hybrid key-exchange public key");
	return { xPub: pub.subarray(0, 32), kemPub: pub.subarray(32) };
};

/** The randomness of one exchange; given explicitly, the result can be rebuilt by someone else. */
export interface KemSeed {
	eph: Uint8Array;
	kem: Uint8Array;
}
export const newKemSeed = (): KemSeed => ({ eph: randomBytes(32), kem: randomBytes(32) });

/** A key only `to` can recover, and the bytes that carry it (ephemeral X25519 key || ML-KEM ciphertext). */
export function kemEncap(to: Uint8Array, label: string, seed: KemSeed = newKemSeed()): { ct: Uint8Array; key: Uint8Array } {
	if (seed.eph.length !== 32 || seed.kem.length !== 32) throw new Error("bad key-exchange seed");
	const { xPub, kemPub } = split(to);
	const ephPub = x25519.getPublicKey(seed.eph);
	const { cipherText, sharedSecret } = ml_kem1024.encapsulate(kemPub, seed.kem);
	const key = combine(label, sharedSecret, x25519.getSharedSecret(seed.eph, xPub), ephPub, xPub, cipherText, kemPub);
	return { ct: concatBytes(ephPub, cipherText), key };
}

/** The key in `ct` (ML-KEM never fails loudly: a wrong ciphertext gives a wrong key, caught by the AEAD). */
export function kemDecap(me: KemKeys, ct: Uint8Array, label: string): Uint8Array {
	if (ct.length !== KEM_CT_BYTES) throw new Error("not a hybrid key-exchange ciphertext");
	const { xPub, kemPub } = split(me.publicKey);
	const ephPub = ct.subarray(0, 32);
	const kemCt = ct.subarray(32);
	return combine(label, ml_kem1024.decapsulate(kemCt, me.kem), x25519.getSharedSecret(me.x, ephPub), ephPub, xPub, kemCt, kemPub);
}

export interface SigKeys {
	seed: Uint8Array;
	publicKey: Uint8Array;
}
const sigCache = new Map<string, { ed: Uint8Array; dsa: Uint8Array; publicKey: Uint8Array }>();

function sigParts(seed: Uint8Array) {
	if (seed.length !== 32) throw new Error("a signing seed is 32 bytes");
	const id = cacheId("sig", seed);
	const hit = sigCache.get(id);
	if (hit) return hit;
	const ed = derive(seed, "sig/ed25519", 32);
	const d = ml_dsa87.keygen(derive(seed, "sig/ml-dsa-87", 32));
	const out = { ed, dsa: d.secretKey, publicKey: concatBytes(ed25519.getPublicKey(ed), d.publicKey) };
	if (sigCache.size > 64) sigCache.clear();
	sigCache.set(id, out);
	return out;
}

/** The signing keys a 32-byte seed stands for. */
export function sigKeys(seed: Uint8Array): SigKeys {
	return { seed: seed.slice(), publicKey: sigParts(seed).publicKey };
}

const tagged = (msg: Uint8Array) => concatBytes(utf8ToBytes("conclave/v2/sig\n"), msg);

/** Ed25519 signature (64 bytes) || ML-DSA-87 signature, both over the same message. */
export function sigSign(seed: Uint8Array, msg: Uint8Array): Uint8Array {
	const p = sigParts(seed);
	const m = tagged(msg);
	return concatBytes(ed25519.sign(m, p.ed), ml_dsa87.sign(m, p.dsa));
}

// Signatures that verified, by SHA3-256(key || message || signature). Checking is deterministic, so a repeat
// of the exact same triple needs no second check (ML-DSA-87 is slow in JavaScript); only successes are kept.
const verified = new Set<string>();

export function sigVerify(publicKey: Uint8Array, msg: Uint8Array, sig: Uint8Array): boolean {
	if (publicKey.length !== SIG_PUB_BYTES || sig.length !== SIG_BYTES) return false;
	const m = tagged(msg);
	const id = hex(sha3_256(concatBytes(publicKey, sha3_256(m), sig)));
	if (verified.has(id)) return true;
	let ok = false;
	try {
		ok = ed25519.verify(sig.subarray(0, 64), m, publicKey.subarray(0, 32)) && ml_dsa87.verify(sig.subarray(64), m, publicKey.subarray(32));
	} catch {
		ok = false;
	}
	if (ok) {
		if (verified.size > 20_000) verified.clear();
		verified.add(id);
	}
	return ok;
}
