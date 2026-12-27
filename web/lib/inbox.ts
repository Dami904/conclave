// Open payments across every wallet on this device, read from the relay only.
import { hexToBytes } from "@noble/hashes/utils.js";
import { type InboxItem, openPayments } from "../../src/core/inbox";
import { RelayClient } from "../../src/core/relayClient";
import { deriveWalletKeys } from "../../src/core/seal";
import { SetupSession } from "../../src/core/setupSession";
import { latestLedger } from "./engine";
import { memberNames } from "./names";
import { relayUrl, savedWallets } from "./wallets";
import { type AssetCode, assetOf } from "../../src/core/assets";

// One read-only session per wallet, kept between passes so each pass fetches only new documents
// (documents carry 4.7 KB post-quantum signatures; re-reading a whole mailbox every 20 s was wasteful).
const sessions = new Map<string, { secret: string; relay: string; session: SetupSession }>();

/** `asset`: the wallet's pool, so amounts show in it. */
export interface WalletInbox { walletId: string; name: string; asset: AssetCode; items: (InboxItem & { byName: string })[]; error?: string }

/** One pass over every ready wallet. A wallet that fails to load shows its error, the rest still load. */
export async function readInbox(): Promise<WalletInbox[]> {
	const ledger = await latestLedger();
	const ready = savedWallets().filter(({ saved }) => saved.state.key && saved.state.params);
	for (const id of sessions.keys()) if (!ready.some((w) => w.id === id)) sessions.delete(id); // forgotten wallets
	return Promise.all(
		ready.map(async ({ id, saved }): Promise<WalletInbox> => {
			const name = saved.state.params!.name || "Wallet";
			try {
				let kept = sessions.get(id);
				if (!kept || kept.secret !== saved.secret || kept.relay !== relayUrl()) {
					const keys = deriveWalletKeys(id, hexToBytes(saved.secret));
					// Read only: no persist callback, so nothing here changes the saved wallet.
					kept = { secret: saved.secret, relay: relayUrl(), session: new SetupSession(new RelayClient(relayUrl(), keys), keys, saved.state) };
					sessions.set(id, kept);
				}
				const session = kept.session;
				try {
					await session.refresh();
				} catch (e) {
					sessions.delete(id); // start afresh next time
					throw e;
				}
				const mine = [saved.state.seat!, ...(saved.alone ?? []).map((o) => o.state.seat!)];
				const names = memberNames(session.docs);
				const items = openPayments(session.docs, saved.state.params!.threshold, mine, ledger).map((x) => ({ ...x, byName: names.get(x.by) ?? `Seat ${x.by}` }));
				return { walletId: id, name, asset: assetOf(saved.state.params), items };
			} catch (e) {
				console.error("reading a wallet's open payments failed", { id, error: (e as Error).message });
				return { walletId: id, name, asset: assetOf(saved.state.params), items: [], error: (e as Error).message };
			}
		}),
	);
}
