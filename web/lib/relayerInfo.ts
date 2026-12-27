// The relayer's Stellar account (it receives deposits from the faucet, and a demo can cash out to it).

const ACCOUNT = /^G[A-Z2-7]{55}$/;

/**
 * A reader for the relayer's account: asked once and kept, but a failure is not kept, so the next call asks again
 * (a relayer that was down, or a dropped connection, must not break the page until a reload).
 */
export function relayerAddressFrom(fetcher: () => Promise<Response>): () => Promise<string> {
	let kept: Promise<string> | undefined;
	return () => {
		kept ??= fetcher()
			.then(async (r) => {
				if (!r.ok) throw new Error(`the relayer's account is unavailable (HTTP ${r.status})`);
				const address = ((await r.json()) as { address?: unknown }).address;
				if (typeof address !== "string" || !ACCOUNT.test(address)) throw new Error("the server's answer is not a Stellar account");
				return address;
			})
			.catch((e: unknown) => {
				kept = undefined;
				throw e;
			});
		return kept;
	};
}
