import { describe, expect, it } from "vitest";
import { newBoxKey, openBox, sealTo } from "../src/core/box";
import { KEM_CT_BYTES, KEM_PUB_BYTES } from "../src/core/pq";

const bob = newBoxKey();
const carol = newBoxKey();
const msg = new TextEncoder().encode("signing share for bob");

describe("sealed boxes", () => {
	it("only the addressed seat opens it", () => {
		const box = sealTo(bob.publicKey, msg, "dkg/1/r2/2");
		expect(openBox(bob, box, "dkg/1/r2/2")).toEqual(msg);
		expect(() => openBox(carol, box, "dkg/1/r2/2")).toThrow();
	});
	it("is bound to its label", () => {
		const box = sealTo(bob.publicKey, msg, "dkg/1/r2/2");
		expect(() => openBox(bob, box, "dkg/3/r2/2")).toThrow();
	});
	it("is post-quantum: a hybrid X25519 + ML-KEM-1024 key, from a 32-byte secret", () => {
		expect(bob.secret).toHaveLength(32);
		expect(bob.publicKey).toHaveLength(KEM_PUB_BYTES);
		const box = sealTo(bob.publicKey, msg, "x");
		expect(box.length).toBe(KEM_CT_BYTES + 24 + msg.length + 16);
		// A box changed in its ML-KEM part does not open.
		box[100]! ^= 1;
		expect(() => openBox(bob, box, "x")).toThrow();
	});
	it("refuses a box key whose public half does not belong to its secret", () => {
		const box = sealTo(bob.publicKey, msg, "x");
		expect(() => openBox({ secret: bob.secret, publicKey: carol.publicKey }, box, "x")).toThrow(/does not match/);
	});
});
