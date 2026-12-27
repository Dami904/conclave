// Hybrid post-quantum building blocks: a key exchange (X25519 + ML-KEM-1024) and a signature
// (Ed25519 + ML-DSA-87). Each must fail if either half is wrong, so breaking one algorithm is not enough.
import { randomBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { KEM_CT_BYTES, KEM_PUB_BYTES, SIG_BYTES, SIG_PUB_BYTES, kemDecap, kemEncap, kemKeys, sigKeys, sigSign, sigVerify } from "../src/core/pq";

describe("hybrid key exchange", () => {
	it("agrees on one key, the same every time for the same seed", () => {
		const me = kemKeys(randomBytes(32));
		expect(me.publicKey).toHaveLength(KEM_PUB_BYTES);
		const seed = { eph: randomBytes(32), kem: randomBytes(32) };
		const a = kemEncap(me.publicKey, "label", seed);
		expect(a.ct).toHaveLength(KEM_CT_BYTES);
		expect(kemEncap(me.publicKey, "label", seed)).toEqual(a);
		expect(kemDecap(me, a.ct, "label")).toEqual(a.key);
		expect(kemKeys(me.root).publicKey).toEqual(me.publicKey); // keys come from the 32-byte root alone
	});

	it("needs both halves: a wrong X25519 or a wrong ML-KEM part gives another key", () => {
		const me = kemKeys(randomBytes(32));
		const other = kemKeys(randomBytes(32));
		const { ct, key } = kemEncap(me.publicKey, "label");
		const flip = (i: number) => {
			const c = ct.slice();
			c[i]! ^= 1;
			return c;
		};
		expect(kemDecap(me, flip(5), "label")).not.toEqual(key); // the X25519 part
		expect(kemDecap(me, flip(40), "label")).not.toEqual(key); // the ML-KEM part
		expect(kemDecap(me, ct, "other label")).not.toEqual(key);
		// Someone who knows my public key and my X25519 secret (as a quantum attacker might), but not my
		// ML-KEM secret, does not get the key.
		const half = { ...me, kem: other.kem };
		expect(kemDecap(half, ct, "label")).not.toEqual(key);
	});
});

describe("hybrid signature", () => {
	it("signs and verifies; keys come from the 32-byte seed alone", () => {
		const k = sigKeys(randomBytes(32));
		expect(k.publicKey).toHaveLength(SIG_PUB_BYTES);
		const sig = sigSign(k.seed, new Uint8Array([1, 2, 3]));
		expect(sig).toHaveLength(SIG_BYTES);
		expect(sigVerify(k.publicKey, new Uint8Array([1, 2, 3]), sig)).toBe(true);
		expect(sigKeys(k.seed).publicKey).toEqual(k.publicKey);
	});

	it("refuses a signature if either half is wrong, or halves from two messages", () => {
		const k = sigKeys(randomBytes(32));
		const m1 = new Uint8Array([1]);
		const m2 = new Uint8Array([2]);
		const s1 = sigSign(k.seed, m1);
		const s2 = sigSign(k.seed, m2);
		const flip = (s: Uint8Array, i: number) => {
			const c = s.slice();
			c[i]! ^= 1;
			return c;
		};
		expect(sigVerify(k.publicKey, m1, flip(s1, 3))).toBe(false); // Ed25519 part
		expect(sigVerify(k.publicKey, m1, flip(s1, 100))).toBe(false); // ML-DSA part
		const spliced = new Uint8Array([...s1.subarray(0, 64), ...s2.subarray(64)]);
		expect(sigVerify(k.publicKey, m1, spliced)).toBe(false);
		expect(sigVerify(k.publicKey, m2, s1)).toBe(false);
		expect(sigVerify(k.publicKey, m1, s1.subarray(0, 64))).toBe(false);
		// A public key whose ML-DSA half is someone else's does not verify my signatures.
		const other = sigKeys(randomBytes(32));
		const mixed = new Uint8Array([...k.publicKey.subarray(0, 32), ...other.publicKey.subarray(32)]);
		expect(sigVerify(mixed, m1, s1)).toBe(false);
	});

	it("remembers a checked signature only for that exact key, message and signature", () => {
		const k = sigKeys(randomBytes(32));
		const other = sigKeys(randomBytes(32));
		const m = new Uint8Array([9]);
		const s = sigSign(k.seed, m);
		expect(sigVerify(k.publicKey, m, s)).toBe(true);
		expect(sigVerify(k.publicKey, m, s)).toBe(true); // from memory
		expect(sigVerify(other.publicKey, m, s)).toBe(false);
		expect(sigVerify(k.publicKey, new Uint8Array([8]), s)).toBe(false);
		const bad = s.slice();
		bad[200]! ^= 1;
		expect(sigVerify(k.publicKey, m, bad)).toBe(false);
		expect(sigVerify(k.publicKey, m, bad)).toBe(false); // a failure is not remembered as a success
	});
});
