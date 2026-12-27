// Encrypted notes: only the receiving team opens them, and every box looks alike.
import { describe, expect, it } from "vitest";
import { BOX_BYTES, dummyBox, formatReceiveAddress, newBoxSeed, openNote, parseReceiveAddress, sealNote, viewEncryptionKey } from "../src/core/noteBox";
import { KEM_CT_BYTES, KEM_PUB_BYTES } from "../src/core/pq";
import { field } from "./support";

const team = { owner: field(), view: viewEncryptionKey(field()) };
const other = { owner: field(), view: viewEncryptionKey(field()) };
const address = { owner: team.owner, encKey: team.view.publicKey };

describe("encrypted notes", () => {
	it("the receiving team opens its note", () => {
		const note = { amount: 40_000_000n, blinding: field() };
		expect(openNote(team.view, team.owner, sealNote(address, note))).toEqual(note);
	});

	it("another team cannot open it", () => {
		const box = sealNote(address, { amount: 1n, blinding: field() });
		expect(openNote(other.view, other.owner, box)).toBeUndefined();
		expect(openNote(other.view, team.owner, box)).toBeUndefined();
	});

	it("is bound to the owner value: a box re-labelled for another owner fails", () => {
		const box = sealNote(address, { amount: 1n, blinding: field() });
		expect(openNote(team.view, field(), box)).toBeUndefined();
	});

	it("every box, including placeholders, has the same size", () => {
		expect(sealNote(address, { amount: 0n, blinding: 0n })).toHaveLength(BOX_BYTES);
		expect(sealNote(address, { amount: 2n ** 64n - 1n, blinding: field() })).toHaveLength(BOX_BYTES);
		expect(dummyBox()).toHaveLength(BOX_BYTES);
		expect(openNote(team.view, team.owner, dummyBox())).toBeUndefined();
	});

	it("is post-quantum: the team's key is hybrid X25519 + ML-KEM-1024, and the box carries both parts", () => {
		expect(team.view.publicKey).toHaveLength(KEM_PUB_BYTES);
		expect(BOX_BYTES).toBe(KEM_CT_BYTES + 24 + 40 + 16);
		const box = sealNote(address, { amount: 5n, blinding: field() });
		box[200]! ^= 1; // inside the ML-KEM ciphertext
		expect(openNote(team.view, team.owner, box)).toBeUndefined();
	});

	it("rebuilds the very same box from the same seed (approvers check boxes they cannot open)", () => {
		const note = { amount: 7n, blinding: field() };
		const seed = newBoxSeed();
		expect(sealNote(address, note, seed)).toEqual(sealNote(address, note, seed));
		expect(sealNote(address, note, newBoxSeed())).not.toEqual(sealNote(address, note, seed));
	});

	it("writes a receive address in one canonical form, and refuses anything else", () => {
		const text = formatReceiveAddress(address);
		expect(text.startsWith("conclave2.")).toBe(true);
		expect(text.length).toBeLessThan(2300);
		expect(parseReceiveAddress(` ${text}\n`)).toEqual(address);
		expect(() => parseReceiveAddress(`conclave1.${"a".repeat(64)}.${"b".repeat(64)}`)).toThrow(/older Conclave address/);
		expect(() => parseReceiveAddress(text.slice(0, -4))).toThrow(/not a Conclave receive address/);
		expect(() => parseReceiveAddress(`${text.slice(0, -1)}${text.endsWith("A") ? "B" : "A"}x`)).toThrow();
		expect(() => parseReceiveAddress(text.replace("conclave2.", "conclave2.0"))).toThrow();
	});
});
