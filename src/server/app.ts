// The hosted server: the built app plus the relay, the pool history mirror,
// the circuit files and the relayer, in one process. Fetch-style handler so it
// can be tested without a network; src/server/main.ts adapts it to node:http.
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { createRelay } from "../relay/handler";
import type { Logger } from "../relay/log";
import type { RelayStore } from "../relay/handler";
import type { HistoryMirror } from "../relayer/historyMirror";
import { type PoolGateway, type RelayerConfig, type TransactRequest, type TransactResult, transact } from "../relayer/transact";

export interface AppOptions {
	staticDir: string;
	artifactsDir: string;
	store: RelayStore;
	mirror: Pick<HistoryMirror, "read"> & Partial<Pick<HistoryMirror, "readText">>;
	relayer?: { cfg: RelayerConfig; gateway: PoolGateway };
	/** The XLM pool's id (named or not in requests, the same pool), so it is known even with no relayer. */
	pool?: string;
	/** Further pools (USDC), by pool id: their history copy and relayer. `mirror` and `relayer` above are the XLM pool. */
	pools?: Record<string, { mirror: AppOptions["mirror"]; relayer?: { cfg: RelayerConfig; gateway: PoolGateway } }>;
	rpcOrigin: string;
	log: Logger;
	/**
	 * Spends a visitor may send per hour, all visitors per day, and test funds the
	 * relayer may pay into deposits per day, per pool (in whole units of that pool's
	 * asset: deposits come out of its own funds). The name is kept from when only XLM existed.
	 */
	limits?: { perHour: number; perDay: number; depositXlmPerDay: number };
	/** Facts for /health (contract lifetimes, mirror position); cached by the caller. */
	health?: () => Promise<unknown>;
	now?: () => number;
}

const TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".zkey": "application/octet-stream", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json",
};
const ARTIFACTS = new Set(["group_tx_2_2.wasm", "group_tx_2_2.zkey", "note_helpers_20.wasm", "hash_helpers.wasm"]);
const MAX_BODY = 32 * 1024;
/** Largest request body the server reads at all (relay documents are up to 64 KB). */
export const MAX_REQUEST_BYTES = 96 * 1024;
const STROOPS = 10_000_000n;

/** Loopback addresses: the container's own health check. */
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Whether a request may be served. With secrets set (PROXY_SECRET, and PROXY_SECRET_PREVIOUS while it
 * changes), only requests carrying one in x-conclave-proxy (Vercel adds it to every request it
 * forwards) and the container's own loopback health check get through, so the backend's own address
 * cannot be used to dodge the per-visitor rate limit. Compared in constant time. No secrets (local
 * runs): everything gets through. Loopback is trusted, so no proxy may run on the same host.
 */
export function fromSite(header: string | undefined, remote: string | undefined, secrets: readonly string[]): boolean {
	if (secrets.length === 0) return true;
	if (remote && LOOPBACK.has(remote)) return true;
	if (!header) return false;
	const digest = (v: string) => createHash("sha256").update(v).digest();
	const got = digest(header);
	let ok = false;
	for (const s of secrets) ok = timingSafeEqual(got, digest(s)) || ok;
	return ok;
}

/**
 * The visitor's address for rate limits. Behind `trustedProxies` proxies, each
 * appends the address it received from, so the client is that many entries from
 * the right of X-Forwarded-For; entries further left are whatever the client sent.
 */
export function visitorOf(forwardedFor: string | undefined, remote: string | undefined, trustedProxies: number): string {
	if (trustedProxies > 0 && forwardedFor) {
		const hops = forwardedFor.split(",").map((s) => s.trim()).filter(Boolean);
		const client = hops[hops.length - trustedProxies];
		if (client) return client;
	}
	return remote || "anon";
}

/**
 * What scripts/build-web.mjs records about the built app: the sha256 of each inline
 * script Next.js put in the pages (allowed by hash, never 'unsafe-inline'), and the
 * worker chunks (never cached for good). Absent before a build: no hashes, no workers.
 */
export function readBuildRecord(staticDir: string): { script: string[]; workers: string[] } {
	const file = join(staticDir, "csp-hashes.json");
	if (!existsSync(file)) return { script: [], workers: [] };
	const r = JSON.parse(readFileSync(file, "utf8")) as { script?: unknown; workers?: unknown };
	const list = (v: unknown, ok: RegExp) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && ok.test(x)) : []);
	return { script: list(r.script, /^'sha256-[A-Za-z0-9+/=]+'$/), workers: list(r.workers, /^\/_next\/static\/[A-Za-z0-9_./-]+\.js$/) };
}

/**
 * Fails when the app is built but its build record is missing or holds no inline-script
 * hashes: the CSP would then block Next.js's bootstrap scripts and the page would load
 * blank with nothing logged. A directory with no app at all is fine (API-only runs).
 */
export function checkBuildRecord(staticDir: string): void {
	if (!existsSync(join(staticDir, "index.html"))) return;
	const r = readBuildRecord(staticDir);
	if (!r.script.length || !r.workers.length) {
		throw new Error(`${staticDir}/csp-hashes.json is missing or empty: rebuild the app with pnpm build`);
	}
}

export function securityHeaders(rpcOrigin: string, scriptHashes: readonly string[] = []): Record<string, string> {
	return {
		"content-security-policy": [
			"default-src 'self'",
			// WebAssembly (circuits, proofs) needs wasm-unsafe-eval; no other eval, no outside
			// scripts. Next.js's inline bootstrap scripts are allowed by their exact hash only.
			["script-src 'self' 'wasm-unsafe-eval'", ...scriptHashes].join(" "),
			// blob: for workers only: snarkjs (ffjavascript) starts its proving threads from a
			// Blob URL it builds itself. Only our own scripts can create one (script-src 'self').
			"worker-src 'self' blob:",
			`connect-src 'self' ${rpcOrigin}`,
			"style-src 'self'",
			"img-src 'self' data:",
			"object-src 'none'",
			"base-uri 'none'",
			"frame-ancestors 'none'",
			"form-action 'none'",
		].join("; "),
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"cross-origin-opener-policy": "same-origin",
		"permissions-policy": "camera=(), microphone=(), geolocation=()",
	};
}

/** A file inside `dir` only (no `..`, no absolute paths), or undefined. */
function inside(dir: string, rel: string): string | undefined {
	const root = resolve(dir);
	const file = resolve(root, normalize(rel).replace(/^([/\\])+/, ""));
	if (file !== root && !file.startsWith(root + sep)) return undefined;
	return existsSync(file) && statSync(file).isFile() ? file : undefined;
}

export function createApp(o: AppOptions) {
	const relay = createRelay(o.store, o.log);
	const build = readBuildRecord(o.staticDir);
	const headers = securityHeaders(o.rpcOrigin, build.script);
	const workerChunks = new Set(build.workers);
	const limits = o.limits ?? { perHour: 12, perDay: 400, depositXlmPerDay: 500 };
	const now = o.now ?? Date.now;
	const perVisitor = new Map<string, number[]>();
	// deposited: test funds reserved or spent on deposits today, per pool; counted: deposits already counted (by first nullifier).
	let today = { day: Math.floor(now() / 86_400_000), count: 0, deposited: new Map<string, bigint>(), counted: new Set<string>() };

	const respond = (status: number, body: BodyInit | null, extra: Record<string, string> = {}) =>
		new Response(body, { status, headers: { ...headers, ...extra } });
	const json = (status: number, body: unknown) => respond(status, JSON.stringify(body), { "content-type": "application/json", "cache-control": "no-store" });

	/** True if this visitor may send another spend now; counts it. */
	const allow = (visitor: string) => {
		const t = now();
		const day = Math.floor(t / 86_400_000);
		if (day !== today.day) today = { day, count: 0, deposited: new Map<string, bigint>(), counted: new Set<string>() };
		const recent = (perVisitor.get(visitor) ?? []).filter((x) => t - x < 3_600_000);
		if (recent.length >= limits.perHour || today.count >= limits.perDay) return false;
		recent.push(t);
		perVisitor.set(visitor, recent);
		today.count++;
		return true;
	};

	const xlmPool = o.pool ?? o.relayer?.cfg.pool;
	return async function handle(req: Request, visitor = "anon"): Promise<Response> {
		const url = new URL(req.url);
		const path = url.pathname;

		if (path.startsWith("/v1/")) {
			const r = await relay(req);
			return respond(r.status, await r.arrayBuffer(), Object.fromEntries(r.headers));
		}
		if (path === "/pool/history" && req.method === "GET") {
			const from = Number(url.searchParams.get("from") ?? "0");
			if (!Number.isInteger(from) || from < 0) return json(400, { error: "bad from" });
			const which = url.searchParams.get("pool");
			const mirror = which && which !== xlmPool ? o.pools?.[which]?.mirror : o.mirror;
			if (!mirror) return json(404, { error: "no such pool here" });
			const text = mirror.readText ? mirror.readText(from) : JSON.stringify(mirror.read(from));
			return respond(200, text, { "content-type": "application/json", "cache-control": "no-store" });
		}
		if (path === "/health" && req.method === "GET") {
			try {
				return json(200, { ok: true, relayer: Boolean(o.relayer), ...((await o.health?.()) ?? {}) });
			} catch (error) {
				o.log.error("health check failed", { error: (error as Error).message });
				return json(503, { ok: false, error: "could not read chain state" });
			}
		}
		if (path === "/relayer/info" && req.method === "GET") {
			return o.relayer ? json(200, { address: o.relayer.cfg.relayerAddress }) : json(503, { error: "relayer not configured" });
		}
		if (path === "/relayer/transact" && req.method === "POST") {
			if (!o.relayer && !Object.values(o.pools ?? {}).some((p) => p.relayer)) return json(503, { status: "failed", reason: "relayer not configured" });
			const declared = Number(req.headers.get("content-length") ?? "0");
			if (declared > MAX_BODY) return json(413, { status: "failed", reason: "request too large" });
			const body = await req.arrayBuffer();
			if (body.byteLength > MAX_BODY) return json(413, { status: "failed", reason: "request too large" });
			let parsed: TransactRequest;
			let deposit = 0n;
			try {
				parsed = JSON.parse(Buffer.from(body).toString("utf8")) as TransactRequest;
				if (parsed.pool !== undefined && typeof parsed.pool !== "string") throw new Error("bad pool");
				const amount = BigInt(parsed.ext.extAmount);
				if (amount > 0n) deposit = amount;
			} catch (error) {
				o.log.error("relayer request unreadable", { visitor, error: (error as Error).message });
				return json(400, { status: "failed", reason: "bad request" });
			}
			// The pool it names (or the first, XLM): an unknown pool is a definite no.
			const named = parsed.pool && parsed.pool !== xlmPool ? o.pools?.[parsed.pool] : undefined;
			if (parsed.pool && parsed.pool !== xlmPool && !named) return json(400, { status: "failed", reason: "no such pool here" });
			const relayer = named ? named.relayer : o.relayer;
			if (!relayer) return json(503, { status: "failed", reason: "relayer not configured" });
			const poolId = relayer.cfg.pool;
			// Limits answer "unknown": nothing was sent, and trying later may work.
			if (!allow(visitor)) return json(429, { status: "unknown", reason: "too many payments from here for now", retryAfterSec: 300 });
			const nullifier = parsed.pub?.inputNullifier?.[0];
			// Reserve before sending (so parallel requests cannot all pass), count each deposit once
			// (retries of the same spend are free), and give the reservation back if nothing was spent.
			// The faucet budget is per pool: units of different assets are never added together.
			const reserve = deposit > 0n && !(nullifier && today.counted.has(nullifier)) ? deposit : 0n;
			const spentHere = today.deposited.get(poolId) ?? 0n;
			if (reserve > 0n && spentHere + reserve > BigInt(limits.depositXlmPerDay) * STROOPS) {
				return json(429, { status: "unknown", reason: "today's faucet budget is used up", retryAfterSec: 3600 });
			}
			today.deposited.set(poolId, spentHere + reserve);
			if (reserve > 0n && nullifier) today.counted.add(nullifier);
			const day = today; // release against the day it was reserved in, even across midnight
			const release = () => {
				day.deposited.set(poolId, (day.deposited.get(poolId) ?? 0n) - reserve);
				if (reserve > 0n && nullifier) day.counted.delete(nullifier);
			};
			const started = now();
			let result: TransactResult;
			try {
				result = await transact(relayer.cfg, parsed, relayer.gateway);
			} catch (error) {
				// It may have been sent before the error: never call this a definite no (the reservation stays).
				o.log.error("relayer failed mid-request", { visitor, nullifier, error: (error as Error).message });
				return json(200, { status: "unknown", reason: "the relayer hit an error; the payment may or may not have gone through" });
			}
			// Nothing spent: a definite no, nothing sent at all, or an earlier attempt already counted.
			if (result.status === "failed" || (result.status === "unknown" && result.notSent) || (result.status === "confirmed" && result.note === "already applied")) release();
			const log = result.status === "unknown" ? o.log.error : o.log.info;
			log("relayer outcome", { visitor, nullifier, deposit: deposit.toString(), ms: now() - started, ...result });
			return json(200, result);
		}
		if (req.method !== "GET" && req.method !== "HEAD") return json(405, { error: "method not allowed" });

		const artifact = /^\/artifacts\/([a-z0-9_.]+)$/.exec(path)?.[1];
		if (artifact) {
			const file = ARTIFACTS.has(artifact) ? inside(o.artifactsDir, artifact) : undefined;
			if (!file) return json(404, { error: "not found" });
			return respond(200, readFileSync(file), { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "public, max-age=3600" });
		}

		// The app: built files, and index.html for the root.
		let rel: string;
		try {
			rel = path === "/" ? "index.html" : decodeURIComponent(path);
		} catch {
			return json(400, { error: "bad path" });
		}
		if (rel.split(/[/\\]/).includes("..") || rel.replace(/^\/+/, "") === "csp-hashes.json") return json(404, { error: "not found" });
		const file = inside(o.staticDir, rel);
		if (!file) {
			// A person who mistyped or followed an old link sees the app's own not-found page; files and API calls get JSON.
			const notFound = !extname(rel) && /\btext\/html\b/.test(req.headers.get("accept") ?? "") ? inside(o.staticDir, "404.html") : undefined;
			// The same address answers HTML or JSON by what was asked for, so caches must keep them apart.
			if (notFound) return respond(404, readFileSync(notFound), { "content-type": TYPES[".html"]!, "cache-control": "no-cache", vary: "accept" });
			return respond(404, JSON.stringify({ error: "not found" }), { "content-type": "application/json", "cache-control": "no-store", vary: "accept" });
		}
		// Hashed files never change, so cache them for good; except workers: a worker's
		// CSP comes from its own (cached) response, so a header change would never reach it.
		const hashed = path.startsWith("/_next/static/") && !workerChunks.has(path);
		return respond(200, readFileSync(file), {
			"content-type": TYPES[extname(file)] ?? "application/octet-stream",
			"cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
		});
	};
}

