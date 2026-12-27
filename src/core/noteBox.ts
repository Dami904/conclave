// Encrypted notes: the `encrypted_output` bytes the pool stores with each new
// commitment. Only the receiving team (anyone holding its view key) can open
// one; everyone else sees fixed-size random bytes. Post-quantum: the key
// exchange is hybrid X25519 + ML-KEM-1024 (see pq.ts), so notes stored on the
// chain today stay private even if X25519 is broken later.
//
//   receive address = { owner, encKey }   owner  = the circuit's note owner value
//                                          encKey = hybrid public key (1600 bytes) derived from the view key
//   box = kemCiphertext(32 + 1568) || nonce(24) || XChaCha20-Poly1305(amount u64 || blinding 32), AAD = owner
//
// Teams scan new commitments, try to open each box, and accept a note only if
// the commitment recomputed from its contents matches the one on chain.
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { fromB64url, toB64url } from "./b64";
import { KEM_CT_BYTES, KEM_PUB_BYTES, type KemSeed, kemDecap, kemEncap, kemKeys, newKemSeed } from "./pq";
import type { AssetCode } from "./assets";

export const BOX_BYTES = KEM_CT_BYTES + 24 + 40 + 16; // 1680
/** `asset`: the pool it receives in (absent: XLM). */
export interface ReceiveAddress { owner: bigint; encKey: Uint8Array; asset?: AssetCode }

const be = (n: bigint, len: number) => {
	const out = new Uint8Array(len);
	for (let i = len - 1, v = n; i >= 0; i--, v >>= 8n) out[i] = Number(v & 0xffn);
	return out;
};
const toBig = (b: Uint8Array) => b.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);

/** The team's note-encryption key, from its view key: a 32-byte root and the hybrid public key. */
export function viewEncryptionKey(viewKey: bigint): { secret: Uint8Array; publicKey: Uint8Array } {
	const secret = hkdf(sha256, be(viewKey, 32), undefined, utf8ToBytes("conclave/v2/note-encryption"), 32);
	return { secret, publicKey: kemKeys(secret).publicKey };
}

/** The random values a box is made from. Sharing them lets approvers rebuild a box they cannot open. */
export interface BoxSeed { kem: KemSeed; nonce: Uint8Array }
export const newBoxSeed = (): BoxSeed => ({ kem: newKemSeed(), nonce: randomBytes(24) });

export function sealNote(to: ReceiveAddress, note: { amount: bigint; blinding: bigint }, seed: BoxSeed = newBoxSeed()): Uint8Array {
	if (note.amount < 0n || note.amount >= 2n ** 64n) throw new Error("amount out of range");
	if (seed.nonce.length !== 24) throw new Error("bad box seed");
	const { ct, key } = kemEncap(to.encKey, "note", seed.kem);
	const box = xchacha20poly1305(key, seed.nonce, be(to.owner, 32)).encrypt(concatBytes(be(note.amount, 8), be(note.blinding, 32)));
	return concatBytes(ct, seed.nonce, box);
}

/** Returns the note if this box is for us, otherwise undefined. */
export function openNote(view: { secret: Uint8Array; publicKey: Uint8Array }, owner: bigint, box: Uint8Array) {
	if (box.length !== BOX_BYTES) return undefined;
	try {
		const key = kemDecap(kemKeys(view.secret), box.subarray(0, KEM_CT_BYTES), "note");
		const pt = xchacha20poly1305(key, box.subarray(KEM_CT_BYTES, KEM_CT_BYTES + 24), be(owner, 32)).decrypt(box.subarray(KEM_CT_BYTES + 24));
		return { amount: toBig(pt.subarray(0, 8)), blinding: toBig(pt.subarray(8, 40)) };
	} catch {
		return undefined;
	}
}

/** A box of random bytes with the same size, for a placeholder output nobody receives. */
export const dummyBox = () => randomBytes(BOX_BYTES);

/** A receive address as text: what a team shares so others can pay it privately. One canonical form. */
export function formatReceiveAddress(a: ReceiveAddress): string {
	if (a.encKey.length !== KEM_PUB_BYTES) throw new Error("not a post-quantum receive key");
	// The asset is in the text: a note can only be received in the pool the address is for. XLM keeps the earlier form.
	const asset = a.asset && a.asset !== "XLM" ? `${a.asset.toLowerCase()}.` : "";
	return `conclave2.${asset}${a.owner.toString(16).padStart(64, "0")}.${toB64url(a.encKey)}`;
}
export function parseReceiveAddress(text: string): ReceiveAddress {
	const t = text.trim();
	if (/^conclave1\./.test(t)) throw new Error("this is an older Conclave address (before post-quantum keys); ask for a new one");
	const m = /^conclave2\.(?:(usdc)\.)?([0-9a-f]{64})\.([A-Za-z0-9_-]+)$/.exec(t);
	if (!m) throw new Error("not a Conclave receive address");
	let encKey: Uint8Array;
	try {
		encKey = fromB64url(m[3]!);
	} catch {
		throw new Error("not a Conclave receive address");
	}
	if (encKey.length !== KEM_PUB_BYTES) throw new Error("not a Conclave receive address");
	const a: ReceiveAddress = { owner: BigInt(`0x${m[2]}`), encKey, ...(m[1] ? { asset: m[1].toUpperCase() as AssetCode } : {}) };
	if (formatReceiveAddress(a) !== t) throw new Error("not a Conclave receive address (not in its canonical form)");
	return a;
}

/** The pattern of an address inside other text (payment links). */
export const RECEIVE_ADDRESS_TEXT = "conclave2\\.(?:usdc\\.)?[0-9a-f]{64}\\.[A-Za-z0-9_-]+";
