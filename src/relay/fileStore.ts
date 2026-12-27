// Local development store: one JSON file per wallet, so restarting the dev
// server keeps every wallet's documents. Single process; each change is
// written to a temporary file and renamed into place, so a crash mid-write
// leaves the previous version intact. Not for production.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RelayStore, StoredDoc, WalletRecord } from "./handler";

interface OnDisk { accessHash: string; docs: { seq: number; path: string; body: string }[] }

export function fileStore(dir: string): RelayStore {
	mkdirSync(dir, { recursive: true });
	const cache = new Map<string, WalletRecord>();
	const file = (id: string) => {
		if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("bad wallet id");
		return join(dir, `${id}.json`);
	};
	const read = (id: string): WalletRecord | undefined => {
		const hit = cache.get(id);
		if (hit) return hit;
		const f = file(id);
		if (!existsSync(f)) return undefined;
		const d = JSON.parse(readFileSync(f, "utf8")) as OnDisk;
		const record: WalletRecord = {
			accessHash: d.accessHash,
			docs: d.docs.map((x) => ({ seq: x.seq, path: x.path, body: new Uint8Array(Buffer.from(x.body, "base64")) })),
		};
		cache.set(id, record);
		return record;
	};
	const write = (id: string, w: WalletRecord) => {
		const d: OnDisk = { accessHash: w.accessHash, docs: w.docs.map((x) => ({ seq: x.seq, path: x.path, body: Buffer.from(x.body).toString("base64") })) };
		const f = file(id);
		writeFileSync(`${f}.tmp`, JSON.stringify(d));
		renameSync(`${f}.tmp`, f);
	};
	return {
		async get(id) {
			return read(id);
		},
		async create(id, accessHash) {
			const existing = read(id);
			if (existing) return existing;
			const record: WalletRecord = { accessHash, docs: [] };
			write(id, record);
			cache.set(id, record);
			return record;
		},
		async putIfAbsent(id, path, body) {
			const w = read(id);
			if (!w) throw new Error("wallet missing");
			const existing = w.docs.find((d) => d.path === path);
			if (existing) return { created: false, doc: existing };
			const doc: StoredDoc = { seq: w.docs.length + 1, path, body: new Uint8Array(body) };
			write(id, { ...w, docs: [...w.docs, doc] });
			w.docs.push(doc);
			return { created: true, doc };
		},
	};
}
