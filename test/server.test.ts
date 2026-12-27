// The hosted server: only the built app and allowlisted circuit files are
// served, headers lock the page down, and the relayer is rate limited.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryStore } from "../src/relay/memoryStore";
import type { PoolGateway, TransactResult } from "../src/relayer/transact";
import { checkBuildRecord, createApp, visitorOf } from "../src/server/app";
import { readCapped } from "../src/server/readBody";
import { USDC_POOL, USDC_TOKEN, relayerFixture } from "./relayRequest";
import { codeKey, readXlm } from "../src/server/lifetime";

const quiet = { info() {}, error() {} };

function setup(opts: { relayer?: boolean; perHour?: number; perDay?: number; depositXlmPerDay?: number; submit?: PoolGateway["submit"] } = {}) {
	const root = mkdtempSync(join(tmpdir(), "conclave-server-"));
	const dist = join(root, "dist");
	mkdirSync(join(dist, "_next", "static", "chunks"), { recursive: true });
	mkdirSync(join(dist, "artifacts"), { recursive: true });
	writeFileSync(join(dist, "index.html"), "<!doctype html><title>Conclave</title>");
	writeFileSync(join(dist, "404.html"), "<!doctype html><title>Page not found</title>");
	mkdirSync(join(dist, "licenses"), { recursive: true });
	writeFileSync(join(dist, "licenses", "NOTICES.txt"), "notices");
	writeFileSync(join(dist, "_next", "static", "chunks", "app-abc.js"), "console.log(1)");
	writeFileSync(join(dist, "_next", "static", "chunks", "wrk-abc.js"), "1");
	// Written by scripts/build-web.mjs: the page's inline script hashes, and the worker chunks.
	writeFileSync(join(dist, "csp-hashes.json"), JSON.stringify({ script: ["'sha256-AAAA'", "'sha256-BBBB'"], workers: ["/_next/static/chunks/wrk-abc.js"] }));
	writeFileSync(join(dist, "artifacts", "group_tx_2_2.wasm"), "wasm");
	writeFileSync(join(dist, "artifacts", "secret.ptau"), "nope");
	writeFileSync(join(root, "outside.txt"), "outside");
	let submitted = 0;
	const fx = relayerFixture();
	const gateway: PoolGateway = {
		isSpent: async () => false,
		submit: async (r) => {
			submitted++;
			return opts.submit ? opts.submit(r) : { status: "confirmed", tx: "t" };
		},
	};
	const handle = createApp({
		staticDir: dist,
		artifactsDir: join(dist, "artifacts"),
		store: memoryStore(),
		mirror: { read: (from: number) => ({ commitments: [], nullifiers: [], lastLedger: from }) },
		relayer: opts.relayer ? { cfg: fx.cfg, gateway } : undefined,
		rpcOrigin: "https://soroban-testnet.stellar.org",
		log: quiet,
		limits: { perHour: opts.perHour ?? 2, perDay: opts.perDay ?? 100, depositXlmPerDay: opts.depositXlmPerDay ?? 500 },
		health: async () => ({ soonestExpiryDays: 6.9 }),
	});
	const get = (path: string) => handle(new Request(`http://local${path}`));
	const post = (path: string, body: string, visitor = "v1", headers: Record<string, string> = {}) =>
		handle(new Request(`http://local${path}`, { method: "POST", body, headers }), visitor);
	const spend = (tweak?: Parameters<typeof fx.request>[0], visitor = "v1") => post("/relayer/transact", JSON.stringify(fx.request(tweak)), visitor);
	return { get, post, spend, fx, handle, submitted: () => submitted };
}

describe("build record", () => {
	it("refuses a built app with no inline-script hashes (it would load as a blank page)", () => {
		const dir = mkdtempSync(join(tmpdir(), "conclave-record-"));
		writeFileSync(join(dir, "index.html"), "<!doctype html>");
		expect(() => checkBuildRecord(dir)).toThrow(/csp-hashes/);
		writeFileSync(join(dir, "csp-hashes.json"), JSON.stringify({ script: [], workers: [] }));
		expect(() => checkBuildRecord(dir)).toThrow(/csp-hashes/);
		writeFileSync(join(dir, "csp-hashes.json"), JSON.stringify({ script: ["'sha256-AAAA'"], workers: ["/_next/static/chunks/turbopack-worker-a.js"] }));
		expect(() => checkBuildRecord(dir)).not.toThrow();
		// No app built at all (API-only runs, tests): nothing to check.
		expect(() => checkBuildRecord(mkdtempSync(join(tmpdir(), "conclave-empty-")))).not.toThrow();
	});
});

describe("hosted server", () => {
	it("serves the app with locked-down headers", async () => {
		const { get } = setup();
		const r = await get("/");
		expect(r.status).toBe(200);
		const csp = r.headers.get("content-security-policy")!;
		// The app's own inline scripts by hash only, never 'unsafe-inline'.
		expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' 'sha256-AAAA' 'sha256-BBBB'");
		expect(csp).toContain("connect-src 'self' https://soroban-testnet.stellar.org");
		expect(csp).toContain("frame-ancestors 'none'");
		expect(csp).not.toContain("unsafe-inline");
		// The prover's threads are Blob-URL workers (found by a real proof timing out in Chrome).
		expect(csp).toContain("worker-src 'self' blob:");
		expect(csp).not.toMatch(/script-src[^;]*blob:/);
		expect(r.headers.get("x-content-type-options")).toBe("nosniff");
		expect((await get("/_next/static/chunks/app-abc.js")).headers.get("cache-control")).toContain("immutable");
		// A worker keeps the CSP of the response it was loaded from: always revalidate it.
		expect((await get("/_next/static/chunks/wrk-abc.js")).headers.get("cache-control")).toBe("no-cache");
		// The build record itself is not served.
		expect((await get("/csp-hashes.json")).status).toBe(404);
	});

	it("never serves files outside the app, or circuit files off the allowlist", async () => {
		const { get } = setup();
		for (const p of ["/../outside.txt", "/%2e%2e/outside.txt", "/..%2foutside.txt", "/artifacts/secret.ptau", "/artifacts/%2e%2e%2findex.html", "/nothing.js"]) {
			expect((await get(p)).status, p).toBe(404);
		}
		expect((await get("/artifacts/group_tx_2_2.wasm")).headers.get("content-type")).toBe("application/wasm");
	});

	it("answers a browser's request for a missing page with the app's own not-found page", async () => {
		const { handle } = setup();
		const page = await handle(new Request("http://local/no/such/page", { headers: { accept: "text/html,application/xhtml+xml" } }));
		expect(page.status).toBe(404);
		expect(page.headers.get("content-type")).toMatch(/text\/html/);
		expect(page.headers.get("content-security-policy")).toBeTruthy();
		expect(await page.text()).toContain("Page not found");
		expect(page.headers.get("vary")).toMatch(/accept/i);
		// Not for files, scripts or API-style calls, and never for paths that try to leave the app.
		for (const [path, accept] of [["/nothing.js", "*/*"], ["/no/such/page", "application/json"], ["/../outside.txt", "text/html"]] as const) {
			const r = await handle(new Request(`http://local${path}`, { headers: { accept } }));
			expect(r.status, path).toBe(404);
			expect(r.headers.get("content-type"), path).toMatch(/json/);
		}
	});

	it("passes relay calls through (default deny for unknown wallets)", async () => {
		const { get } = setup();
		const r = await get(`/v1/w/${"a".repeat(32)}?after=0`);
		expect(r.status).toBe(404);
		expect(r.headers.get("content-security-policy")).toBeTruthy();
	});

	it("serves the history copy", async () => {
		const { get } = setup();
		expect(await (await get("/pool/history?from=3")).json()).toEqual({ commitments: [], nullifiers: [], lastLedger: 3 });
		expect((await get("/pool/history?from=-1")).status).toBe(400);
	});

	it("reports health, including whether it can send", async () => {
		const { get } = setup();
		expect(await (await get("/health")).json()).toEqual({ ok: true, relayer: false, soonestExpiryDays: 6.9 });
	});

	it("without a relayer key: read-only, nothing can be sent", async () => {
		const { get, post } = setup();
		expect((await get("/relayer/info")).status).toBe(503);
		expect((await post("/relayer/transact", "{}")).status).toBe(503);
	});

	it("limits spends per visitor per hour and overall per day, as a retry-later answer", async () => {
		const { spend } = setup({ relayer: true, perHour: 2, perDay: 3 });
		expect((await spend(undefined, "a")).status).toBe(200);
		expect((await spend(undefined, "a")).status).toBe(200);
		const limited = await spend(undefined, "a");
		expect(limited.status).toBe(429);
		expect(await limited.json()).toMatchObject({ status: "unknown", retryAfterSec: 300 }); // not a definite no
		expect((await spend(undefined, "b")).status).toBe(200);
		expect((await spend(undefined, "c")).status).toBe(429); // the day's total is used up
	});

	it("stops paying into deposits once the day's faucet budget is used", async () => {
		const xlm = (n: number) => (e: { extAmount: string }) => {
			e.extAmount = String(BigInt(n) * 10_000_000n);
		};
		const { spend, submitted } = setup({ relayer: true, perHour: 50, depositXlmPerDay: 150 });
		expect(await (await spend(xlm(100))).json()).toMatchObject({ status: "confirmed" });
		const over = await spend(xlm(60));
		expect(over.status).toBe(429);
		expect(await over.json()).toMatchObject({ status: "unknown", reason: expect.stringContaining("budget") });
		expect(await (await spend(xlm(50))).json()).toMatchObject({ status: "confirmed" }); // still fits
		expect(submitted()).toBe(2);
	});

	it("counts a deposit once however often it is retried, and reserves before sending", async () => {
		const xlm = (n: number) => (e: { extAmount: string }) => {
			e.extAmount = String(BigInt(n) * 10_000_000n);
		};
		// A replay of one 100 XLM deposit, five times: one count, not five.
		const { post, fx } = setup({ relayer: true, perHour: 50, depositXlmPerDay: 150 });
		const same = JSON.stringify(fx.request(xlm(100)));
		for (let i = 0; i < 5; i++) expect(await (await post("/relayer/transact", same)).json()).toMatchObject({ status: "confirmed" });
		// Parallel deposits cannot all slip past the cap: 150 XLM allows one more 50, not three.
		const results = await Promise.all([1, 2, 3].map(() => post("/relayer/transact", JSON.stringify(fx.request(xlm(50))))));
		expect(results.map((r) => r.status).sort()).toEqual([200, 429, 429]);
	});

	it("gives the budget back when nothing reached the network", async () => {
		const xlm = (n: number) => (e: { extAmount: string }) => {
			e.extAmount = String(BigInt(n) * 10_000_000n);
		};
		let answer: TransactResult = { status: "unknown", reason: "could not prepare the transaction", notSent: true };
		const { post, fx } = setup({ relayer: true, perHour: 50, depositXlmPerDay: 100, submit: async () => answer });
		for (let i = 0; i < 3; i++) expect((await post("/relayer/transact", JSON.stringify(fx.request(xlm(100))))).status).toBe(200);
		answer = { status: "unknown", reason: "timed out" }; // may have been sent: the reservation stays
		expect((await post("/relayer/transact", JSON.stringify(fx.request(xlm(100))))).status).toBe(200);
		expect((await post("/relayer/transact", JSON.stringify(fx.request(xlm(100))))).status).toBe(429);
	});

	it("serves the licence notices as text", async () => {
		const { get } = setup({});
		const r = await get("/licenses/NOTICES.txt");
		expect(r.status).toBe(200);
		expect(r.headers.get("content-type")).toContain("text/plain");
	});

	it("an error after sending is 'unknown', never 'bad request'", async () => {
		const { spend } = setup({ relayer: true, submit: async () => {
			throw new Error("connection reset");
		} });
		expect(await (await spend()).json()).toMatchObject({ status: "unknown" });
	});

	it("refuses a body declared too large before reading it", async () => {
		const { post, submitted } = setup({ relayer: true });
		const r = await post("/relayer/transact", "{}", "v1", { "content-length": "40000" });
		expect(r.status).toBe(413);
		expect(submitted()).toBe(0);
	});

	it("refuses oversized relayer requests before reading them", async () => {
		const { post, submitted } = setup({ relayer: true });
		expect((await post("/relayer/transact", "x".repeat(40_000))).status).toBe(413);
		expect(submitted()).toBe(0);
	});
});

describe("contract lifetime reading", () => {
	it("builds the code ledger key as XDR (type 7 + hash)", () => {
		const b = Buffer.from(codeKey(new Uint8Array(32).fill(0xab)), "base64");
		expect(b.length).toBe(36);
		expect(b.readInt32BE(0)).toBe(7);
		expect(b.subarray(4).every((x) => x === 0xab)).toBe(true);
		expect(() => codeKey(new Uint8Array(31))).toThrow();
	});
});

describe("relayer balance", () => {
	it("reads stroops in either SDK shape as XLM", async () => {
		expect(await readXlm({ getAccountEntry: async () => ({ balance: 49_094_730_609n }) } as never, "G")).toBeCloseTo(4909.4730609);
		expect(await readXlm({ getAccountEntry: async () => ({ balance: () => ({ toString: () => "10000000" }) }) } as never, "G")).toBe(1);
	});
});

describe("visitor address behind proxies", () => {
	it("trusts only what the trusted proxies added (from the right)", () => {
		// The client sent "1.1.1.1"; the host's proxy appended the real address.
		expect(visitorOf("1.1.1.1, 203.0.113.7", "10.0.0.1", 1)).toBe("203.0.113.7");
		expect(visitorOf("1.1.1.1, 203.0.113.7, 10.0.0.2", "10.0.0.1", 2)).toBe("203.0.113.7");
		expect(visitorOf("1.1.1.1", "10.0.0.1", 0)).toBe("10.0.0.1"); // no proxy trusted: the header is ignored
		expect(visitorOf(undefined, undefined, 1)).toBe("anon");
	});
});

describe("reading request bodies", () => {
	it("stops reading as soon as a body passes the limit", async () => {
		let pulled = 0;
		async function* endless() {
			for (;;) {
				pulled++;
				yield new Uint8Array(1024);
			}
		}
		expect(await readCapped(endless(), undefined, 10 * 1024)).toBeUndefined();
		expect(pulled).toBe(11); // never more than one chunk past the limit
	});

	it("refuses a declared size over the limit without reading at all", async () => {
		let pulled = 0;
		async function* one() {
			pulled++;
			yield new Uint8Array(1);
		}
		expect(await readCapped(one(), "999999", 1024)).toBeUndefined();
		expect(pulled).toBe(0);
	});

	it("returns a body within the limit", async () => {
		async function* two() {
			yield new Uint8Array([1, 2]);
			yield new Uint8Array([3]);
		}
		expect([...(await readCapped(two(), "3", 1024))!]).toEqual([1, 2, 3]);
	});
});

describe("a second pool (USDC)", () => {
	function twoPools(depositXlmPerDay = 150) {
		const xlm = relayerFixture();
		const usdc = relayerFixture(USDC_POOL, USDC_TOKEN, "USDC", xlm.relayer);
		const sent = { xlm: 0, usdc: 0 };
		const gw = (k: "xlm" | "usdc"): PoolGateway => ({ isSpent: async () => false, submit: async () => { sent[k]++; return { status: "confirmed", tx: k }; } });
		const handle = createApp({
			staticDir: mkdtempSync(join(tmpdir(), "conclave-2p-")),
			artifactsDir: mkdtempSync(join(tmpdir(), "conclave-2a-")),
			store: memoryStore(),
			mirror: { read: () => ({ commitments: [], nullifiers: [], lastLedger: 1 }) },
			relayer: { cfg: xlm.cfg, gateway: gw("xlm") },
			pools: { [USDC_POOL]: { mirror: { read: () => ({ commitments: [], nullifiers: [], lastLedger: 2 }) }, relayer: { cfg: usdc.cfg, gateway: gw("usdc") } } },
			rpcOrigin: "https://soroban-testnet.stellar.org",
			log: quiet,
			limits: { perHour: 50, perDay: 100, depositXlmPerDay },
		});
		const post = (body: unknown) => handle(new Request("http://local/relayer/transact", { method: "POST", body: JSON.stringify(body) }), "v");
		return { handle, post, xlm, usdc, sent };
	}

	it("serves each pool's history by its id, and refuses an unknown pool", async () => {
		const { handle } = twoPools();
		const at = async (q: string) => ((await (await handle(new Request(`http://local/pool/history${q}`))).json()) as { lastLedger: number }).lastLedger;
		expect([await at("?from=0"), await at(`?from=0&pool=${USDC_POOL}`)]).toEqual([1, 2]);
		expect((await handle(new Request("http://local/pool/history?from=0&pool=CNOPE"))).status).toBe(404);
	});

	it("knows the XLM pool by its id even when it has no relayer (read-only)", async () => {
		const handle = createApp({
			staticDir: mkdtempSync(join(tmpdir(), "conclave-ro-")), artifactsDir: mkdtempSync(join(tmpdir(), "conclave-roa-")), store: memoryStore(),
			mirror: { read: () => ({ commitments: [], nullifiers: [], lastLedger: 1 }) }, pool: "CXLMPOOLID",
			rpcOrigin: "https://soroban-testnet.stellar.org", log: quiet,
		});
		expect((await handle(new Request("http://local/pool/history?from=0&pool=CXLMPOOLID"))).status).toBe(200);
	});

	it("sends a request to the pool it names, and refuses a pool it does not know", async () => {
		const { post, xlm, usdc, sent } = twoPools();
		expect(((await (await post(usdc.request())).json()) as { tx: string }).tx).toBe("usdc");
		expect(((await (await post(xlm.request())).json()) as { tx: string }).tx).toBe("xlm");
		expect(sent).toEqual({ xlm: 1, usdc: 1 });
		expect((await post({ ...xlm.request(), pool: "CNOPE" })).status).toBe(400);
		// A request built for the USDC pool but sent without naming it goes to XLM, whose check refuses it.
		const { pool: _, ...unnamed } = usdc.request();
		expect(((await (await post(unnamed)).json()) as { status: string }).status).toBe("failed");
	});

	it("keeps a faucet budget per pool: a spent XLM budget does not stop USDC deposits", async () => {
		const { post, xlm, usdc, sent } = twoPools(1);
		expect(((await (await post(xlm.request())).json()) as { status: string }).status).toBe("confirmed");
		expect((await post(xlm.request())).status).toBe(429);
		expect(((await (await post(usdc.request())).json()) as { status: string }).status).toBe("confirmed");
		expect(sent).toEqual({ xlm: 1, usdc: 1 });
	});
});
