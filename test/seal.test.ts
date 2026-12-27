// Sealed documents: unreadable without the wallet secret, bound to their slot,
// and unforgeable by another member.
import { describe, expect, it } from "vitest";
import { SIG_PUB_BYTES } from "../src/core/pq";
import { newBoxKey } from "../src/core/box";
import { LIMITS } from "../src/relay/handler";
import { MAX_BATCH } from "../src/core/batch";
import { MAX_MEMO } from "../src/core/proposal";
import { MAX_MESSAGE } from "../src/core/chat";
import { receiveAddress } from "./support";
import { SEAT_PUB_HEX, deriveWalletKeys, newSeatKey, newWallet, open, seal, seatPublicKey } from "../src/core/seal";

const w = newWallet();
const keys = deriveWalletKeys(w.walletId, w.secret);
const alice = newSeatKey();
const bob = newSeatKey();
const seats = (s: number) => (s === 1 ? alice.publicKey : s === 2 ? bob.publicKey : undefined);

describe("sealed documents", () => {
	it("round-trips and reports the signing seat", () => {
		const sealed = seal(keys, "spend/1/proposal", 1, alice.secret, { pay: "4 XLM" });
		expect(open(keys, "spend/1/proposal", sealed, seats)).toMatchObject({ by: 1, body: { pay: "4 XLM" } });
	});

	it("hides the exact size: small documents share one padded size", () => {
		const a = seal(keys, "x/1", 1, alice.secret, "a");
		const b = seal(keys, "x/1", 1, alice.secret, "a".repeat(600));
		expect(a.length).toBe(b.length);
	});

	it("cannot be moved to another slot or wallet", () => {
		const sealed = seal(keys, "spend/1/approve/1", 1, alice.secret, { ok: true });
		expect(() => open(keys, "spend/2/approve/1", sealed, seats)).toThrow();
		const other = newWallet();
		expect(() => open(deriveWalletKeys(other.walletId, other.secret), "spend/1/approve/1", sealed, seats)).toThrow();
	});

	it("detects edited bytes", () => {
		const sealed = seal(keys, "a/1", 1, alice.secret, { n: 1 });
		sealed[sealed.length - 1]! ^= 1;
		expect(() => open(keys, "a/1", sealed, seats)).toThrow();
	});

	it("a member cannot write as another seat", () => {
		// Bob knows the wallet secret but signs as seat 1 (Alice).
		const forged = seal(keys, "spend/1/approve/1", 1, bob.secret, { ok: true });
		expect(() => open(keys, "spend/1/approve/1", forged, seats)).toThrow("bad signature");
	});

	it("the relay's access key reveals nothing about the document key", () => {
		expect(keys.access).toMatch(/^[0-9a-f]{64}$/);
		expect(Buffer.from(keys.docKey).toString("hex")).not.toBe(keys.access);
	});

	it("signatures are post-quantum: a seat key whose ML-DSA half is someone else's does not verify", () => {
		expect(alice.secret).toHaveLength(32);
		expect(alice.publicKey).toHaveLength(SIG_PUB_BYTES);
		expect(seatPublicKey(alice.secret)).toEqual(alice.publicKey);
		expect(Buffer.from(alice.publicKey).toString("hex")).toMatch(SEAT_PUB_HEX);
		const sealed = seal(keys, "a/1", 1, alice.secret, { n: 1 });
		const mixed = new Uint8Array([...alice.publicKey.subarray(0, 32), ...bob.publicKey.subarray(32)]);
		expect(() => open(keys, "a/1", sealed, () => mixed)).toThrow("bad signature");
	});

	it("the largest documents Conclave writes fit the relay's limit, with room to spare", () => {
		const worst = "\"😀\\".repeat(Math.ceil(MAX_MEMO / 3)).slice(0, MAX_MEMO); // characters that escape twice
		const plan = { items: Array.from({ length: MAX_BATCH }, (_, k) => ({ kind: "pay", to: receiveAddress(k), amount: "99999999999999", memo: worst })), expiry: 4294967295 };
		const claim = { name: "x".repeat(40), sign: Buffer.from(alice.publicKey).toString("hex"), box: Buffer.from(newBoxKey().publicKey).toString("hex") };
		const chat = { text: worst.repeat(4).slice(0, MAX_MESSAGE) };
		for (const [path, body] of [["batch/aaaaaaaaaaaa/plan", plan], ["seat/9", claim], ["chat/0/x", chat]] as const) {
			const sealed = seal(keys, path, 9, alice.secret, body);
			expect(sealed.length, path).toBeLessThanOrEqual(32 * 1024 + 40); // the 32 KB tier, half the relay's limit
			expect(sealed.length).toBeLessThan(LIMITS.maxDocBytes);
		}
		// A small document stays small: the signature is stored as base64, not hex.
		expect(seal(keys, "a/1", 1, alice.secret, { ok: true }).length).toBe(8192 + 40);
	});

	it("refuses to seal a document the relay would refuse, with a clear reason", () => {
		expect(() => seal(keys, "a/1", 1, alice.secret, { text: "x".repeat(70_000) })).toThrow(/too large for the relay/);
	});
});
