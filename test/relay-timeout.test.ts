import { describe, expect, it } from "vitest";
import { RelayClient } from "../src/core/relayClient";
import { deriveWalletKeys, newWallet } from "../src/core/seal";

/** A relay that never answers (but stops waiting when asked to). */
const silent: typeof fetch = (_input, init) =>
	new Promise((_, reject) => {
		init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
	});

describe("a relay that never answers", () => {
	const w = newWallet();
	const keys = deriveWalletKeys(w.walletId, w.secret);

	it("fails a read in time with a plain reason, so setup can say so and go on", async () => {
		const client = new RelayClient("http://relay", keys, silent, 50);
		await expect(client.list(0)).rejects.toThrow(/relay did not answer/);
	});

	it("fails a write in time too", async () => {
		const client = new RelayClient("http://relay", keys, silent, 50);
		await expect(client.put("seat/2", new Uint8Array([1]))).rejects.toThrow(/relay did not answer/);
	});

	it("still fails in time when the fetch ignores the abort", async () => {
		const deaf: typeof fetch = () => new Promise(() => {});
		const client = new RelayClient("http://relay", keys, deaf, 50);
		await expect(client.list(0)).rejects.toThrow(/relay did not answer/);
	});

	it("still fails in time when the headers come but the body stalls", async () => {
		const stalled: typeof fetch = async () => new Response(new ReadableStream({ start() {} }), { status: 200 });
		const client = new RelayClient("http://relay", keys, stalled, 50);
		await expect(client.list(0)).rejects.toThrow(/relay did not answer/);
	});

	it("says a timed-out write may or may not have been saved", async () => {
		const client = new RelayClient("http://relay", keys, silent, 50);
		await expect(client.put("seat/2", new Uint8Array([1]))).rejects.toThrow(/may or may not have been saved/);
	});
});

