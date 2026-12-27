// The blind relay: a mailbox per wallet holding sealed documents that the
// members' devices write and read. It never sees keys or plaintext.
//
//   PUT  /v1/w/<walletId>/d/<path>     body = sealed document (opaque bytes)
//   GET  /v1/w/<walletId>?after=<n>    -> { docs: [{ seq, path, body(base64) }], next }
//
// Access: every request carries `x-conclave-access`, a key the devices derive
// from the wallet secret (which never leaves the invite link's fragment). The
// first write to a new wallet records the key's SHA-256; later requests must
// match it. Unknown wallets and wrong keys both answer 404 (default deny,
// and no hint whether a wallet exists).
//
// Slots are write-once: the same bytes again return 200 (a safe retry),
// different bytes 409. The relay can delay, drop or withhold documents, but
// it cannot read them or forge a member's (they are sealed and signed).
import { createHash, timingSafeEqual } from "node:crypto";
import type { Logger } from "./log";

export interface StoredDoc { seq: number; path: string; body: Uint8Array }
export interface WalletRecord { accessHash: string; docs: StoredDoc[] }

export interface RelayStore {
	get(walletId: string): Promise<WalletRecord | undefined>;
	/** Creates the wallet if absent (atomic per wallet). */
	create(walletId: string, accessHash: string): Promise<WalletRecord>;
	/** Appends if the path is free; returns the existing doc otherwise (atomic per wallet). */
	putIfAbsent(walletId: string, path: string, body: Uint8Array): Promise<{ created: boolean; doc: StoredDoc }>;
}

export const LIMITS = { maxDocBytes: 64 * 1024, maxDocsPerWallet: 1024, maxListed: 256 };
const WALLET_ID = /^[0-9a-f]{32}$/;
const ACCESS = /^[0-9a-f]{64}$/;
// Lower-case segments such as "dkg/1/round1" or "spend/3/approve/2".
const DOC_PATH = /^[a-z0-9]{1,16}(\/[a-z0-9]{1,16}){0,5}$/;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
function sameHash(a: string, b: string) {
	return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function json(status: number, body: unknown) {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
const notFound = () => json(404, { error: "not found" });

/** `limits` defaults to LIMITS; tests pass smaller ones. */
export function createRelay(store: RelayStore, log: Logger, limits: Partial<typeof LIMITS> = {}) {
	const L = { ...LIMITS, ...limits };
	return async function handle(req: Request): Promise<Response> {
		const url = new URL(req.url);
		const trace = crypto.randomUUID();
		const parts = url.pathname.split("/").filter(Boolean); // v1 w <id> [d <path...>]
		if (parts[0] !== "v1" || parts[1] !== "w" || !parts[2] || !WALLET_ID.test(parts[2])) return notFound();
		const walletId = parts[2];
		const access = req.headers.get("x-conclave-access") ?? "";
		if (!ACCESS.test(access)) return notFound();
		const accessHash = sha256(access);

		try {
			if (req.method === "GET" && parts.length === 3) {
				const wallet = await store.get(walletId);
				if (!wallet || !sameHash(wallet.accessHash, accessHash)) return notFound();
				const after = Number(url.searchParams.get("after") ?? "0");
				if (!Number.isSafeInteger(after) || after < 0) return json(400, { error: "bad cursor" });
				const docs = wallet.docs.filter((d) => d.seq > after).slice(0, L.maxListed);
				return json(200, {
					docs: docs.map((d) => ({ seq: d.seq, path: d.path, body: Buffer.from(d.body).toString("base64") })),
					next: docs.at(-1)?.seq ?? after,
				});
			}

			if (req.method === "PUT" && parts[3] === "d" && parts.length > 4) {
				const path = parts.slice(4).join("/");
				if (!DOC_PATH.test(path)) return json(400, { error: "bad path" });
				const body = new Uint8Array(await req.arrayBuffer());
				if (body.length === 0 || body.length > L.maxDocBytes) return json(413, { error: "bad size" });

				const wallet = (await store.get(walletId)) ?? (await store.create(walletId, accessHash));
				if (!sameHash(wallet.accessHash, accessHash)) return notFound();
				if (wallet.docs.length >= L.maxDocsPerWallet) return json(507, { error: "wallet full" });

				const { created, doc } = await store.putIfAbsent(walletId, path, body);
				if (created) return json(201, { seq: doc.seq });
				const same = doc.body.length === body.length && timingSafeEqual(doc.body, body);
				return same ? json(200, { seq: doc.seq }) : json(409, { error: "slot taken", seq: doc.seq });
			}

			return notFound();
		} catch (error) {
			log.error("relay request failed", { trace, method: req.method, walletId, error });
			return json(500, { error: "internal", trace });
		}
	};
}
