// The relayer's account, read once from /relayer/info: checked, and never a cached failure.
import { describe, expect, it, vi } from "vitest";
import { relayerAddressFrom } from "../web/lib/relayerInfo";

const G = `G${"A".repeat(55)}`;
const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("relayer address", () => {
	it("reads a well-formed account once and keeps it", async () => {
		const fetcher = vi.fn(() => answer(200, { address: G }));
		const get = relayerAddressFrom(fetcher);
		expect(await get()).toBe(G);
		expect(await get()).toBe(G);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it("refuses an error answer or a malformed account, and asks again next time", async () => {
		const fetcher = vi
			.fn<() => Promise<Response>>()
			.mockImplementationOnce(() => answer(503, { error: "no relayer here" }))
			.mockImplementationOnce(() => answer(200, { address: "not-an-account" }))
			.mockImplementationOnce(() => Promise.reject(new TypeError("offline")))
			.mockImplementationOnce(() => answer(200, { address: G }));
		const get = relayerAddressFrom(fetcher);
		await expect(get()).rejects.toThrow(/503/);
		await expect(get()).rejects.toThrow(/not a Stellar account/);
		await expect(get()).rejects.toThrow(/offline/);
		expect(await get()).toBe(G);
	});
});
