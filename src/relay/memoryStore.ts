// In-memory store for tests and local development. Single process, so each
// operation is atomic by construction.
import type { RelayStore, StoredDoc, WalletRecord } from "./handler";

export function memoryStore(): RelayStore {
	const wallets = new Map<string, WalletRecord>();
	return {
		async get(id) {
			return wallets.get(id);
		},
		async create(id, accessHash) {
			const existing = wallets.get(id);
			if (existing) return existing;
			const record: WalletRecord = { accessHash, docs: [] };
			wallets.set(id, record);
			return record;
		},
		async putIfAbsent(id, path, body) {
			const w = wallets.get(id);
			if (!w) throw new Error("wallet missing");
			const existing = w.docs.find((d) => d.path === path);
			if (existing) return { created: false, doc: existing };
			const doc: StoredDoc = { seq: w.docs.length + 1, path, body: new Uint8Array(body) };
			w.docs.push(doc);
			return { created: true, doc };
		},
	};
}
